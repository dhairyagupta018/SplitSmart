
-- SPLITSMART: INITIAL DATABASE SCHEMA
-- Run this in Supabase SQL Editor.

create extension if not exists pgcrypto;

-- 1. User profiles (linked to Supabase Auth)
create table if not exists public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    full_name text not null default '',
    username text unique,
    upi_id text,
    avatar_url text,
    created_at timestamptz not null default now()
);

-- 2. Groups
create table if not exists public.groups (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    description text,
    group_type text not null default 'personal'
        check (group_type in ('personal', 'hostel')),
    currency text not null default 'INR',
    created_by uuid not null references public.profiles(id),
    created_at timestamptz not null default now()
);

-- 3. Group members
create table if not exists public.group_members (
    id uuid primary key default gen_random_uuid(),
    group_id uuid not null references public.groups(id) on delete cascade,
    user_id uuid not null references public.profiles(id) on delete cascade,
    role text not null default 'member'
        check (role in ('admin', 'member')),
    joined_at timestamptz not null default now(),
    unique (group_id, user_id)
);

-- 4. Expenses (amount stored in paise)
create table if not exists public.expenses (
    id uuid primary key default gen_random_uuid(),
    group_id uuid not null references public.groups(id) on delete cascade,
    created_by uuid not null references public.profiles(id),
    paid_by uuid not null references public.profiles(id),
    title text not null,
    category text not null default 'other',
    amount_paise bigint not null check (amount_paise > 0),
    expense_date date not null default current_date,
    notes text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- 5. Expense splits
create table if not exists public.expense_splits (
    id uuid primary key default gen_random_uuid(),
    expense_id uuid not null references public.expenses(id) on delete cascade,
    user_id uuid not null references public.profiles(id),
    amount_paise bigint not null check (amount_paise >= 0),
    created_at timestamptz not null default now(),
    unique (expense_id, user_id)
);

-- 6. Settlements
create table if not exists public.settlements (
    id uuid primary key default gen_random_uuid(),
    group_id uuid not null references public.groups(id) on delete cascade,
    payer_id uuid not null references public.profiles(id),
    payee_id uuid not null references public.profiles(id),
    amount_paise bigint not null check (amount_paise > 0),
    status text not null default 'pending'
        check (status in ('pending', 'paid', 'cancelled')),
    note text,
    created_at timestamptz not null default now(),
    paid_at timestamptz,
    check (payer_id <> payee_id)
);

-- 7. Notifications
create table if not exists public.notifications (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles(id) on delete cascade,
    title text not null,
    message text not null,
    notification_type text not null default 'general',
    is_read boolean not null default false,
    created_at timestamptz not null default now()
);

-- 8. Activity / audit history
create table if not exists public.activity_logs (
    id uuid primary key default gen_random_uuid(),
    group_id uuid references public.groups(id) on delete cascade,
    actor_id uuid references public.profiles(id),
    action text not null,
    entity_type text,
    entity_id uuid,
    details jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);

-- Automatically create a profile when someone signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.profiles (id, full_name, username)
    values (
        new.id,
        coalesce(new.raw_user_meta_data ->> 'full_name', ''),
        nullif(new.raw_user_meta_data ->> 'username', '')
    );
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;

create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Automatically make the creator an admin/member of a new group.
create or replace function public.add_group_creator()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.group_members (group_id, user_id, role)
    values (new.id, new.created_by, 'admin');
    return new;
end;
$$;

drop trigger if exists on_group_created on public.groups;

create trigger on_group_created
after insert on public.groups
for each row execute procedure public.add_group_creator();

-- Helper functions for safe group membership checks.
create or replace function public.is_group_member(target_group uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.group_members
        where group_id = target_group
          and user_id = (select auth.uid())
    );
$$;

create or replace function public.is_group_admin(target_group uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.group_members
        where group_id = target_group
          and user_id = (select auth.uid())
          and role = 'admin'
    );
$$;

-- Enable Row Level Security.
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.expenses enable row level security;
alter table public.expense_splits enable row level security;
alter table public.settlements enable row level security;
alter table public.notifications enable row level security;
alter table public.activity_logs enable row level security;

-- Profiles: users can manage their own profile.
drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
on public.profiles for select
to authenticated
using (id = (select auth.uid()));

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
on public.profiles for update
to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

-- Groups: only members can view; creator creates; admins update/delete.
drop policy if exists "Members can view groups" on public.groups;
create policy "Members can view groups"
on public.groups for select
to authenticated
using (public.is_group_member(id));

drop policy if exists "Users can create groups" on public.groups;
create policy "Users can create groups"
on public.groups for insert
to authenticated
with check (created_by = (select auth.uid()));

drop policy if exists "Admins can update groups" on public.groups;
create policy "Admins can update groups"
on public.groups for update
to authenticated
using (public.is_group_admin(id))
with check (public.is_group_admin(id));

drop policy if exists "Admins can delete groups" on public.groups;
create policy "Admins can delete groups"
on public.groups for delete
to authenticated
using (public.is_group_admin(id));

-- Group members: members can view their group roster.
drop policy if exists "Members can view group roster" on public.group_members;
create policy "Members can view group roster"
on public.group_members for select
to authenticated
using (public.is_group_member(group_id));

drop policy if exists "Admins can add group members" on public.group_members;
create policy "Admins can add group members"
on public.group_members for insert
to authenticated
with check (public.is_group_admin(group_id));

drop policy if exists "Admins can remove group members" on public.group_members;
create policy "Admins can remove group members"
on public.group_members for delete
to authenticated
using (public.is_group_admin(group_id));

-- Expenses: group members can view and add expenses.
drop policy if exists "Members can view expenses" on public.expenses;
create policy "Members can view expenses"
on public.expenses for select
to authenticated
using (public.is_group_member(group_id));

drop policy if exists "Members can add expenses" on public.expenses;
create policy "Members can add expenses"
on public.expenses for insert
to authenticated
with check (
    created_by = (select auth.uid())
    and public.is_group_member(group_id)
    and public.is_group_member(group_id)
);

drop policy if exists "Creator or admin can update expenses" on public.expenses;
create policy "Creator or admin can update expenses"
on public.expenses for update
to authenticated
using (
    created_by = (select auth.uid())
    or public.is_group_admin(group_id)
)
with check (
    public.is_group_member(group_id)
);

drop policy if exists "Creator or admin can delete expenses" on public.expenses;
create policy "Creator or admin can delete expenses"
on public.expenses for delete
to authenticated
using (
    created_by = (select auth.uid())
    or public.is_group_admin(group_id)
);

-- Splits: only members of the related expense group can access them.
drop policy if exists "Members can view expense splits" on public.expense_splits;
create policy "Members can view expense splits"
on public.expense_splits for select
to authenticated
using (
    exists (
        select 1 from public.expenses e
        where e.id = expense_id
          and public.is_group_member(e.group_id)
    )
);

drop policy if exists "Members can add expense splits" on public.expense_splits;
create policy "Members can add expense splits"
on public.expense_splits for insert
to authenticated
with check (
    exists (
        select 1 from public.expenses e
        where e.id = expense_id
          and public.is_group_member(e.group_id)
    )
);

-- Settlements: group members can view and create settlement records.
drop policy if exists "Members can view settlements" on public.settlements;
create policy "Members can view settlements"
on public.settlements for select
to authenticated
using (public.is_group_member(group_id));

drop policy if exists "Members can create settlements" on public.settlements;
create policy "Members can create settlements"
on public.settlements for insert
to authenticated
with check (
    public.is_group_member(group_id)
    and payer_id = (select auth.uid())
);

drop policy if exists "Payer or admin can update settlements" on public.settlements;
create policy "Payer or admin can update settlements"
on public.settlements for update
to authenticated
using (
    payer_id = (select auth.uid())
    or public.is_group_admin(group_id)
)
with check (public.is_group_member(group_id));

-- Notifications: users can view and update their own notifications.
drop policy if exists "Users can view own notifications" on public.notifications;
create policy "Users can view own notifications"
on public.notifications for select
to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "Users can update own notifications" on public.notifications;
create policy "Users can update own notifications"
on public.notifications for update
to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

-- Activity: group members can view group activity.
drop policy if exists "Members can view activity" on public.activity_logs;
create policy "Members can view activity"
on public.activity_logs for select
to authenticated
using (
    group_id is not null
    and public.is_group_member(group_id)
);

-- Useful indexes.
create index if not exists idx_group_members_user
    on public.group_members(user_id);
create index if not exists idx_expenses_group_date
    on public.expenses(group_id, expense_date desc);
create index if not exists idx_splits_expense
    on public.expense_splits(expense_id);
create index if not exists idx_settlements_group
    on public.settlements(group_id);
create index if not exists idx_notifications_user
    on public.notifications(user_id, created_at desc);
