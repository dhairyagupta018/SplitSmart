-- SplitSmart notifications: isolated table to avoid changing the existing notifications table.
create extension if not exists pgcrypto;

create table if not exists public.app_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  group_id uuid references public.groups(id) on delete cascade,
  entity_type text not null default 'general',
  entity_id uuid,
  title text not null,
  body text not null default '',
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists app_notifications_recipient_created_idx
  on public.app_notifications(recipient_id, created_at desc);
create index if not exists app_notifications_group_idx
  on public.app_notifications(group_id, created_at desc);

alter table public.app_notifications enable row level security;

drop policy if exists "Users read own app notifications" on public.app_notifications;
create policy "Users read own app notifications"
  on public.app_notifications for select to authenticated
  using (recipient_id = auth.uid());

drop policy if exists "Users update own app notifications" on public.app_notifications;
create policy "Users update own app notifications"
  on public.app_notifications for update to authenticated
  using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());

grant select, update on public.app_notifications to authenticated;
revoke insert, delete on public.app_notifications from anon, authenticated;

create or replace function public.create_split_notification(
  p_recipient uuid, p_actor uuid, p_group uuid, p_type text,
  p_entity uuid, p_title text, p_body text
) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if p_recipient is null or p_recipient = p_actor then return; end if;
  insert into public.app_notifications(recipient_id, actor_id, group_id, entity_type, entity_id, title, body)
  values (p_recipient, p_actor, p_group, coalesce(p_type,'general'), p_entity, p_title, coalesce(p_body,''));
end;
$$;
revoke all on function public.create_split_notification(uuid,uuid,uuid,text,uuid,text,text) from public, anon, authenticated;

-- Notify all existing group members when a member is added, and welcome the new member.
create or replace function public.notify_group_member_added()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare group_label text;
begin
  select name into group_label from public.groups where id = new.group_id;
  perform public.create_split_notification(new.user_id, auth.uid(), new.group_id, 'group_member', new.group_id,
    'You were added to a group', 'You are now a member of ' || coalesce(group_label,'a SplitSmart group') || '.');
  insert into public.app_notifications(recipient_id, actor_id, group_id, entity_type, entity_id, title, body)
  select gm.user_id, auth.uid(), new.group_id, 'group_member', new.group_id,
    'A new member joined', coalesce((select p.full_name from public.profiles p where p.id = new.user_id), 'A member') || ' joined ' || coalesce(group_label,'your group') || '.'
  from public.group_members gm where gm.group_id = new.group_id and gm.user_id <> new.user_id;
  return new;
end; $$;
drop trigger if exists trg_notify_group_member_added on public.group_members;
create trigger trg_notify_group_member_added after insert on public.group_members
for each row execute function public.notify_group_member_added();

-- New expense notification to all other members of the group.
create or replace function public.notify_expense_created()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare actor_name text;
begin
  select coalesce(full_name, username, 'A member') into actor_name from public.profiles where id = new.created_by;
  insert into public.app_notifications(recipient_id, actor_id, group_id, entity_type, entity_id, title, body)
  select gm.user_id, new.created_by, new.group_id, 'expense', new.id, 'New group expense',
    coalesce(actor_name,'A member') || ' added ' || coalesce(new.title,'an expense') || ' (₹' || to_char(new.amount_paise::numeric / 100, 'FM999999990.00') || ').'
  from public.group_members gm where gm.group_id = new.group_id and gm.user_id <> new.created_by;
  return new;
end; $$;
drop trigger if exists trg_notify_expense_created on public.expenses;
create trigger trg_notify_expense_created after insert on public.expenses
for each row execute function public.notify_expense_created();

-- Expense edits notify other group members. updated_at is used to distinguish actual updates.
create or replace function public.notify_expense_updated()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare actor uuid; actor_name text;
begin
  actor := auth.uid();
  if actor is null then actor := new.created_by; end if;
  select coalesce(full_name, username, 'A member') into actor_name from public.profiles where id = actor;
  insert into public.app_notifications(recipient_id, actor_id, group_id, entity_type, entity_id, title, body)
  select gm.user_id, actor, new.group_id, 'expense', new.id, 'Group expense updated',
    coalesce(actor_name,'A member') || ' updated ' || coalesce(new.title,'an expense') || '.'
  from public.group_members gm where gm.group_id = new.group_id and gm.user_id <> actor;
  return new;
end; $$;
drop trigger if exists trg_notify_expense_updated on public.expenses;
create trigger trg_notify_expense_updated after update on public.expenses
for each row when (old.title is distinct from new.title or old.amount_paise is distinct from new.amount_paise or old.category is distinct from new.category or old.notes is distinct from new.notes or old.paid_by is distinct from new.paid_by or old.expense_date is distinct from new.expense_date)
execute function public.notify_expense_updated();

-- Notify payer/payee when a settlement is created or its status changes.
create or replace function public.notify_settlement_event()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare payer_name text; payee_name text; amount_text text; event_title text; event_body text;
begin
  select coalesce(full_name, username, 'A member') into payer_name from public.profiles where id = new.payer_id;
  select coalesce(full_name, username, 'A member') into payee_name from public.profiles where id = new.payee_id;
  amount_text := '₹' || to_char(new.amount_paise::numeric / 100, 'FM999999990.00');
  if tg_op = 'INSERT' then
    event_title := 'Settlement request';
    event_body := coalesce(payer_name,'A member') || ' recorded a payment of ' || amount_text || ' to ' || coalesce(payee_name,'a member') || '.';
    perform public.create_split_notification(new.payee_id, new.payer_id, new.group_id, 'settlement', new.id, event_title, event_body);
  elsif old.status is distinct from new.status then
    if new.status = 'paid' then
      perform public.create_split_notification(new.payee_id, new.payer_id, new.group_id, 'settlement', new.id, 'Payment marked as paid', coalesce(payer_name,'A member') || ' marked ' || amount_text || ' as paid. Please confirm receipt.');
    elsif new.status in ('confirmed','completed') then
      perform public.create_split_notification(new.payer_id, new.payee_id, new.group_id, 'settlement', new.id, 'Payment confirmed', coalesce(payee_name,'The receiver') || ' confirmed receipt of ' || amount_text || '.');
    elsif new.status = 'rejected' then
      perform public.create_split_notification(new.payer_id, new.payee_id, new.group_id, 'settlement', new.id, 'Payment not confirmed', coalesce(payee_name,'The receiver') || ' did not confirm the payment of ' || amount_text || '.');
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_notify_settlement_event on public.settlements;
create trigger trg_notify_settlement_event after insert or update of status on public.settlements
for each row execute function public.notify_settlement_event();

-- Enable Supabase Realtime for this table (safe to run repeatedly).
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'app_notifications') then
    alter publication supabase_realtime add table public.app_notifications;
  end if;
exception when undefined_object then null;
end $$;

comment on table public.app_notifications is 'SplitSmart in-app notifications; users can only read/update their own rows.';
