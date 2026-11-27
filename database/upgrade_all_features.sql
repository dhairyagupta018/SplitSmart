-- SplitSmart consolidated upgrade. Run AFTER the existing schema.sql and
-- the existing group/expense/settlement/notification function scripts.
-- Safe to re-run. Does not drop user data.

create extension if not exists pgcrypto;

-- Profiles: enforce case-insensitive username uniqueness.
create unique index if not exists profiles_username_lower_uidx
  on public.profiles (lower(username)) where username is not null and btrim(username) <> '';
grant select, insert, update on public.profiles to authenticated;

-- The app uses a two-sided settlement confirmation flow. Normalize the old
-- mutually-incompatible status CHECK constraints to one agreed vocabulary.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.settlements'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table public.settlements drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.settlements
  add column if not exists confirmed_by uuid references public.profiles(id),
  add column if not exists confirmed_at timestamptz;
update public.settlements set status = case
  when status in ('paid','completed','confirmed') then 'confirmed'
  when status in ('cancelled','canceled') then 'cancelled'
  when status in ('rejected') then 'rejected'
  else 'pending' end;
alter table public.settlements add constraint settlements_status_check
  check (status in ('pending','marked_paid','confirmed','rejected','cancelled'));
grant select, insert on public.settlements to authenticated;
alter table public.settlements enable row level security;
drop policy if exists "Members can view group settlements" on public.settlements;
create policy "Members can view group settlements" on public.settlements
  for select to authenticated using (public.is_group_member(group_id));
drop policy if exists "Group members can view settlements" on public.settlements;
drop policy if exists "Payers can create their own settlements" on public.settlements;
create policy "Payers can create their own settlements" on public.settlements
  for insert to authenticated with check (
    payer_id = auth.uid() and amount_paise > 0 and status = 'pending'
    and payer_id <> payee_id and public.is_group_member(group_id)
    and exists (select 1 from public.group_members gm
      where gm.group_id = settlements.group_id and gm.user_id = settlements.payee_id)
  );

drop function if exists public.create_settlement(uuid,uuid,bigint,text);
drop function if exists public.mark_settlement_paid(uuid);
drop function if exists public.confirm_settlement(uuid);
drop function if exists public.reject_settlement(uuid);

create or replace function public.create_settlement(
  p_group_id uuid, p_payee_id uuid, p_amount_paise bigint, p_note text default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_amount_paise is null or p_amount_paise <= 0 then raise exception 'Amount must be positive'; end if;
  if p_payee_id is null or p_payee_id = auth.uid() then raise exception 'Choose another member'; end if;
  if not public.is_group_member(p_group_id) or not exists (
    select 1 from public.group_members where group_id=p_group_id and user_id=p_payee_id
  ) then raise exception 'Both users must belong to this group'; end if;
  insert into public.settlements(group_id,payer_id,payee_id,amount_paise,status,note)
  values(p_group_id,auth.uid(),p_payee_id,p_amount_paise,'pending',p_note) returning id into v_id;
  return v_id;
end $$;

create or replace function public.mark_settlement_paid(p_settlement_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  update public.settlements set status='marked_paid', paid_at=now()
  where id=p_settlement_id and payer_id=auth.uid() and status='pending';
  if not found then raise exception 'Settlement not found or not payable by you'; end if;
  return true;
end $$;

create or replace function public.confirm_settlement(p_settlement_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  update public.settlements set status='confirmed', confirmed_by=auth.uid(), confirmed_at=now()
  where id=p_settlement_id and payee_id=auth.uid() and status='marked_paid';
  if not found then raise exception 'Settlement is not awaiting your confirmation'; end if;
  return true;
end $$;

create or replace function public.reject_settlement(p_settlement_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  update public.settlements set status='rejected'
  where id=p_settlement_id and payee_id=auth.uid() and status='marked_paid';
  if not found then raise exception 'Settlement is not awaiting your response'; end if;
  return true;
end $$;
revoke all on function public.create_settlement(uuid,uuid,bigint,text) from public, anon;
revoke all on function public.mark_settlement_paid(uuid) from public, anon;
revoke all on function public.confirm_settlement(uuid) from public, anon;
revoke all on function public.reject_settlement(uuid) from public, anon;
grant execute on function public.create_settlement(uuid,uuid,bigint,text) to authenticated;
grant execute on function public.mark_settlement_paid(uuid) to authenticated;
grant execute on function public.confirm_settlement(uuid) to authenticated;
grant execute on function public.reject_settlement(uuid) to authenticated;

-- Additional product features.
create table if not exists public.budgets (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  created_by uuid not null references public.profiles(id),
  name text not null,
  category text not null default 'all',
  amount_paise bigint not null check (amount_paise > 0),
  period text not null default 'monthly' check (period in ('weekly','monthly','yearly')),
  starts_on date not null default current_date,
  ends_on date,
  created_at timestamptz not null default now()
);
create table if not exists public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  created_by uuid not null references public.profiles(id),
  paid_by uuid not null references public.profiles(id),
  title text not null,
  category text not null default 'other',
  amount_paise bigint not null check (amount_paise > 0),
  frequency text not null check (frequency in ('weekly','monthly','quarterly','yearly')),
  next_due date not null,
  is_active boolean not null default true,
  notes text,
  created_at timestamptz not null default now()
);
create table if not exists public.offline_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  display_name text not null,
  claimed_by uuid references public.profiles(id),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create table if not exists public.hostel_group_details (
  group_id uuid primary key references public.groups(id) on delete cascade,
  hostel_name text,
  block_name text,
  floor_name text,
  room_name text,
  academic_year text,
  updated_at timestamptz not null default now()
);

-- RLS: only members can see group-owned records; only admins can manage budgets
-- and hostel metadata. Any member may create recurring templates.
DO $$ declare t text; begin
  foreach t in array array['budgets','recurring_expenses','offline_members','hostel_group_details'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

drop policy if exists budgets_member_read on public.budgets;
create policy budgets_member_read on public.budgets for select to authenticated using (public.is_group_member(group_id));
drop policy if exists budgets_admin_write on public.budgets;
create policy budgets_admin_write on public.budgets for all to authenticated using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));
drop policy if exists recurring_member_read on public.recurring_expenses;
create policy recurring_member_read on public.recurring_expenses for select to authenticated using (public.is_group_member(group_id));
drop policy if exists recurring_member_insert on public.recurring_expenses;
create policy recurring_member_insert on public.recurring_expenses for insert to authenticated with check (created_by=auth.uid() and public.is_group_member(group_id) and public.is_group_member(group_id));
drop policy if exists recurring_admin_update on public.recurring_expenses;
create policy recurring_admin_update on public.recurring_expenses for update to authenticated using (public.is_group_admin(group_id) or created_by=auth.uid()) with check (public.is_group_member(group_id));
drop policy if exists offline_member_read on public.offline_members;
create policy offline_member_read on public.offline_members for select to authenticated using (public.is_group_member(group_id));
drop policy if exists offline_member_insert on public.offline_members;
create policy offline_member_insert on public.offline_members for insert to authenticated with check (created_by=auth.uid() and public.is_group_admin(group_id));
drop policy if exists offline_member_update on public.offline_members;
create policy offline_member_update on public.offline_members for update to authenticated using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));
drop policy if exists hostel_details_member_read on public.hostel_group_details;
create policy hostel_details_member_read on public.hostel_group_details for select to authenticated using (public.is_group_member(group_id));
drop policy if exists hostel_details_admin_write on public.hostel_group_details;
create policy hostel_details_admin_write on public.hostel_group_details for all to authenticated using (public.is_group_admin(group_id)) with check (public.is_group_admin(group_id));

grant select, insert, update, delete on public.budgets to authenticated;
grant select, insert, update, delete on public.recurring_expenses to authenticated;
grant select, insert, update, delete on public.offline_members to authenticated;
grant select, insert, update, delete on public.hostel_group_details to authenticated;

create index if not exists budgets_group_idx on public.budgets(group_id, created_at desc);
create index if not exists recurring_group_due_idx on public.recurring_expenses(group_id, next_due) where is_active;
create index if not exists offline_members_group_idx on public.offline_members(group_id);

-- Fix base-table grants needed by the browser's authenticated Supabase client.
grant select, insert, update, delete on public.groups to authenticated;
grant select, insert, update, delete on public.group_members to authenticated;
grant select, insert, update, delete on public.expenses to authenticated;
grant select, insert, update, delete on public.expense_splits to authenticated;
grant select, update on public.notifications to authenticated;
grant select on public.activity_logs to authenticated;


-- Keep notification wording aligned with the standardized marked_paid state.
create or replace function public.notify_settlement_event()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare payer_name text; payee_name text; amount_text text;
begin
  select coalesce(full_name, username, 'A member') into payer_name from public.profiles where id = new.payer_id;
  select coalesce(full_name, username, 'A member') into payee_name from public.profiles where id = new.payee_id;
  amount_text := '₹' || to_char(new.amount_paise::numeric / 100, 'FM999999990.00');
  if tg_op = 'INSERT' then
    perform public.create_split_notification(new.payee_id, new.payer_id, new.group_id, 'settlement', new.id,
      'Settlement request', coalesce(payer_name,'A member') || ' recorded a payment of ' || amount_text || '.');
  elsif old.status is distinct from new.status then
    if new.status = 'marked_paid' then
      perform public.create_split_notification(new.payee_id, new.payer_id, new.group_id, 'settlement', new.id,
        'Payment marked as paid', coalesce(payer_name,'A member') || ' marked ' || amount_text || ' as paid. Please confirm receipt.');
    elsif new.status = 'confirmed' then
      perform public.create_split_notification(new.payer_id, new.payee_id, new.group_id, 'settlement', new.id,
        'Payment confirmed', coalesce(payee_name,'The receiver') || ' confirmed receipt of ' || amount_text || '.');
    elsif new.status = 'rejected' then
      perform public.create_split_notification(new.payer_id, new.payee_id, new.group_id, 'settlement', new.id,
        'Payment not confirmed', coalesce(payee_name,'The receiver') || ' did not confirm the payment of ' || amount_text || '.');
    end if;
  end if;
  return new;
end $$;
