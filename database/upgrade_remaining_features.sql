-- SplitSmart remaining-feature upgrade v2
-- Run AFTER schema.sql, notifications_upgrade.sql and upgrade_all_features.sql.
-- Re-runnable; adds room allocation, receipt de-duplication, notification
-- preferences/reminders, and idempotent recurring expense generation.

create extension if not exists pgcrypto;

-- Recurring generation idempotency: one expense per template + due date.
alter table public.expenses
  add column if not exists recurring_expense_id uuid references public.recurring_expenses(id) on delete set null,
  add column if not exists recurring_due_date date;
create unique index if not exists expenses_recurring_occurrence_uidx
  on public.expenses(recurring_expense_id, recurring_due_date)
  where recurring_expense_id is not null and recurring_due_date is not null;

-- Hostel room directory and member-to-room assignments.
create table if not exists public.hostel_rooms (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  room_code text not null,
  capacity integer not null default 4 check (capacity between 1 and 30),
  floor_name text,
  notes text,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(group_id, room_code)
);
create table if not exists public.hostel_room_members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.hostel_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  assigned_by uuid not null references public.profiles(id),
  assigned_at timestamptz not null default now(),
  unique(room_id, user_id)
);

alter table public.hostel_rooms enable row level security;
alter table public.hostel_room_members enable row level security;
drop policy if exists hostel_rooms_member_read on public.hostel_rooms;
create policy hostel_rooms_member_read on public.hostel_rooms for select to authenticated
  using (public.is_group_member(group_id));
drop policy if exists hostel_rooms_admin_write on public.hostel_rooms;
create policy hostel_rooms_admin_write on public.hostel_rooms for all to authenticated
  using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));
drop policy if exists hostel_room_members_read on public.hostel_room_members;
create policy hostel_room_members_read on public.hostel_room_members for select to authenticated
  using (exists (select 1 from public.hostel_rooms r where r.id=room_id and public.is_group_member(r.group_id)));
drop policy if exists hostel_room_members_admin_write on public.hostel_room_members;
create policy hostel_room_members_admin_write on public.hostel_room_members for all to authenticated
  using (exists (select 1 from public.hostel_rooms r where r.id=room_id and public.is_group_admin(r.group_id)))
  with check (
    exists (select 1 from public.hostel_rooms r where r.id=room_id and public.is_group_admin(r.group_id))
    and exists (select 1 from public.hostel_rooms r join public.group_members gm on gm.group_id=r.group_id
      where r.id=room_id and gm.user_id=hostel_room_members.user_id)
  );
grant select, insert, update, delete on public.hostel_rooms, public.hostel_room_members to authenticated;
create index if not exists hostel_rooms_group_idx on public.hostel_rooms(group_id, room_code);
create index if not exists hostel_room_members_user_idx on public.hostel_room_members(user_id);

-- Receipt metadata only; uploaded image bytes are not retained by this table.
create table if not exists public.bill_receipts (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  created_by uuid not null references public.profiles(id),
  file_sha256 text not null,
  merchant text,
  invoice_number text,
  receipt_date date,
  total_paise bigint check (total_paise is null or total_paise >= 0),
  extracted_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(group_id, file_sha256)
);
create unique index if not exists bill_receipts_invoice_uidx
  on public.bill_receipts(group_id, lower(invoice_number))
  where invoice_number is not null and btrim(invoice_number) <> '';
alter table public.bill_receipts enable row level security;
drop policy if exists bill_receipts_member_read on public.bill_receipts;
create policy bill_receipts_member_read on public.bill_receipts for select to authenticated
  using (public.is_group_member(group_id));
drop policy if exists bill_receipts_member_insert on public.bill_receipts;
create policy bill_receipts_member_insert on public.bill_receipts for insert to authenticated
  with check (created_by=auth.uid() and public.is_group_member(group_id));
grant select, insert on public.bill_receipts to authenticated;

-- Per-user notification preferences.
create table if not exists public.notification_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  group_updates boolean not null default true,
  expense_updates boolean not null default true,
  settlement_updates boolean not null default true,
  reminders boolean not null default true,
  email_notifications boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.notification_preferences enable row level security;
drop policy if exists notification_preferences_own on public.notification_preferences;
create policy notification_preferences_own on public.notification_preferences for all to authenticated
  using (user_id=auth.uid()) with check (user_id=auth.uid());
grant select, insert, update on public.notification_preferences to authenticated;

-- Group reminders. A reminder is delivered once when a member/admin invokes
-- the due-reminder endpoint; use Supabase Cron later for unattended delivery.
create table if not exists public.group_reminders (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  created_by uuid not null references public.profiles(id),
  title text not null,
  message text not null,
  remind_at timestamptz not null,
  delivered_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.group_reminders enable row level security;
drop policy if exists group_reminders_member_read on public.group_reminders;
create policy group_reminders_member_read on public.group_reminders for select to authenticated
  using (public.is_group_member(group_id));
drop policy if exists group_reminders_admin_write on public.group_reminders;
create policy group_reminders_admin_write on public.group_reminders for all to authenticated
  using (public.is_group_admin(group_id)) with check (created_by=auth.uid() and public.is_group_admin(group_id));
grant select, insert, update, delete on public.group_reminders to authenticated;
create index if not exists group_reminders_due_idx on public.group_reminders(remind_at) where delivered_at is null;

-- Generate all due occurrences (up to 24 missed cycles per template per call).
-- Only a group admin can trigger generation for that group. Equal splits use
-- integer paise and distribute remainder paise deterministically.
create or replace function public.generate_due_recurring_expenses(p_group_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare r record; v_due date; v_expense_id uuid; v_member_count integer;
        v_base bigint; v_remainder bigint; v_i integer; v_cycle integer; v_count integer := 0;
        v_next date; v_member record;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  for r in
    select re.* from public.recurring_expenses re
    where re.is_active and re.next_due <= current_date
      and (p_group_id is null or re.group_id=p_group_id)
      and public.is_group_admin(re.group_id)
    order by re.next_due, re.created_at
  loop
    v_due := r.next_due;
    v_cycle := 0;
    while v_due <= current_date and v_cycle < 24 loop
      v_cycle := v_cycle + 1;
      if exists (select 1 from public.expenses e where e.recurring_expense_id=r.id and e.recurring_due_date=v_due) then
        null;
      else
        if not exists (select 1 from public.group_members gm where gm.group_id=r.group_id and gm.user_id=r.paid_by) then
          raise exception 'The payer for recurring expense % is no longer a member of its group', r.title;
        end if;
        select count(*) into v_member_count from public.group_members gm where gm.group_id=r.group_id;
        if v_member_count < 1 then raise exception 'Recurring expense group has no members'; end if;
        insert into public.expenses(group_id,created_by,paid_by,title,category,amount_paise,expense_date,notes,recurring_expense_id,recurring_due_date)
        values(r.group_id,auth.uid(),r.paid_by,r.title,r.category,r.amount_paise,v_due,
          coalesce(r.notes,'') || ' [Generated from recurring schedule]',r.id,v_due)
        on conflict (recurring_expense_id,recurring_due_date) where recurring_expense_id is not null and recurring_due_date is not null do nothing
        returning id into v_expense_id;
        if v_expense_id is not null then
          v_base := r.amount_paise / v_member_count;
          v_remainder := r.amount_paise % v_member_count;
          v_i := 0;
          for v_member in select gm.user_id from public.group_members gm where gm.group_id=r.group_id order by gm.user_id loop
            v_i := v_i + 1;
            insert into public.expense_splits(expense_id,user_id,amount_paise)
            values(v_expense_id,v_member.user_id,v_base + case when v_i <= v_remainder then 1 else 0 end);
          end loop;
          insert into public.activity_logs(group_id,actor_id,action,entity_type,entity_id,details)
          values(r.group_id,auth.uid(),'recurring_expense_generated','expense',v_expense_id,
            jsonb_build_object('recurring_expense_id',r.id,'due_date',v_due,'amount_paise',r.amount_paise));
          v_count := v_count + 1;
        end if;
      end if;
      v_due := case r.frequency
        when 'weekly' then (v_due + interval '7 days')::date
        when 'monthly' then (v_due + interval '1 month')::date
        when 'quarterly' then (v_due + interval '3 months')::date
        when 'yearly' then (v_due + interval '1 year')::date
      end;
    end loop;
    update public.recurring_expenses set next_due=v_due where id=r.id;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.generate_due_recurring_expenses(uuid) from public, anon;
grant execute on function public.generate_due_recurring_expenses(uuid) to authenticated;

-- Deliver reminders due now for groups where the caller is an admin.
create or replace function public.deliver_due_group_reminders()
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; m record; v_count integer := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  for r in select * from public.group_reminders gr
    where gr.delivered_at is null and gr.remind_at <= now() and public.is_group_admin(gr.group_id)
    for update skip locked
  loop
    for m in select gm.user_id from public.group_members gm where gm.group_id=r.group_id loop
      insert into public.notifications(user_id,title,message,notification_type)
      select m.user_id,r.title,r.message,'reminder'
      where exists (select 1 from public.notification_preferences np where np.user_id=m.user_id and np.reminders=true)
         or not exists (select 1 from public.notification_preferences np where np.user_id=m.user_id);
    end loop;
    update public.group_reminders set delivered_at=now() where id=r.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;
revoke all on function public.deliver_due_group_reminders() from public, anon;
grant execute on function public.deliver_due_group_reminders() to authenticated;
