-- SplitSmart: atomic expense + member split creation
-- Run once in Supabase Dashboard -> SQL Editor.
-- Uses the exact schema: expenses.amount_paise / expenses.expense_date
-- and expense_splits.amount_paise.

create or replace function public.create_expense_with_splits(
  p_group_id uuid,
  p_title text,
  p_category text,
  p_amount_paise bigint,
  p_expense_date date,
  p_notes text,
  p_paid_by uuid,
  p_splits jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_expense_id uuid;
  v_split_total bigint;
  v_split_count integer;
  v_distinct_count integer;
begin
  if v_user_id is null then
    raise exception 'You must be logged in to add an expense.';
  end if;

  if p_group_id is null or not exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group_id and gm.user_id = v_user_id
  ) then
    raise exception 'You are not a member of this group.';
  end if;

  if p_paid_by is null or not exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group_id and gm.user_id = p_paid_by
  ) then
    raise exception 'The selected payer is not a member of this group.';
  end if;

  if coalesce(trim(p_title), '') = '' then
    raise exception 'Expense title is required.';
  end if;

  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'Expense amount must be greater than zero.';
  end if;

  if p_expense_date is null then
    raise exception 'Expense date is required.';
  end if;

  if p_splits is null or jsonb_typeof(p_splits) <> 'array' or jsonb_array_length(p_splits) = 0 then
    raise exception 'At least one member share is required.';
  end if;

  select
    coalesce(sum((item->>'amount_paise')::bigint), 0),
    count(*),
    count(distinct (item->>'user_id')::uuid)
  into v_split_total, v_split_count, v_distinct_count
  from jsonb_array_elements(p_splits) as split_item(item);

  if v_split_count <> v_distinct_count then
    raise exception 'A member can appear only once in the split.';
  end if;

  if v_split_total <> p_amount_paise then
    raise exception 'Member shares must add up to the full expense amount.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_splits) as split_item(item)
    where coalesce((item->>'amount_paise')::bigint, 0) <= 0
       or not exists (
         select 1 from public.group_members gm
         where gm.group_id = p_group_id
           and gm.user_id = (item->>'user_id')::uuid
       )
  ) then
    raise exception 'Every selected member must belong to this group and have a positive share.';
  end if;

  insert into public.expenses (
    group_id, created_by, paid_by, title, category,
    amount_paise, expense_date, notes
  ) values (
    p_group_id, v_user_id, p_paid_by, trim(p_title),
    coalesce(nullif(trim(p_category), ''), 'other'),
    p_amount_paise, p_expense_date, nullif(trim(p_notes), '')
  ) returning id into v_expense_id;

  insert into public.expense_splits (expense_id, user_id, amount_paise)
  select v_expense_id, (item->>'user_id')::uuid, (item->>'amount_paise')::bigint
  from jsonb_array_elements(p_splits) as split_item(item);

  return v_expense_id;
end;
$$;

revoke all on function public.create_expense_with_splits(uuid, text, text, bigint, date, text, uuid, jsonb) from public;
grant execute on function public.create_expense_with_splits(uuid, text, text, bigint, date, text, uuid, jsonb) to authenticated;

-- Allow a signed-in user to see the basic profile details of people who share
-- at least one group with them. This enables readable member names in the split UI.
-- Run this policy statement only once; rename the policy if it already exists.
drop policy if exists "Group members can view fellow member profiles" on public.profiles;
create policy "Group members can view fellow member profiles"
on public.profiles
for select
to authenticated
using (
  id = auth.uid()
  or exists (
    select 1
    from public.group_members target_member
    join public.group_members my_member
      on my_member.group_id = target_member.group_id
    where target_member.user_id = profiles.id
      and my_member.user_id = auth.uid()
  )
);
