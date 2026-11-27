-- SplitSmart settlements: group-safe reads/inserts and controlled status transitions.
-- Run this once in Supabase SQL Editor while signed in as project owner.

GRANT SELECT, INSERT ON TABLE public.settlements TO authenticated;
ALTER TABLE public.settlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Group members can view settlements" ON public.settlements;
CREATE POLICY "Group members can view settlements"
ON public.settlements FOR SELECT TO authenticated
USING (public.is_group_member(group_id));

DROP POLICY IF EXISTS "Payers can create their own settlements" ON public.settlements;
CREATE POLICY "Payers can create their own settlements"
ON public.settlements FOR INSERT TO authenticated
WITH CHECK (
  payer_id = auth.uid()
  AND amount_paise > 0
  AND status = 'pending'
  AND payer_id <> payee_id
  AND public.is_group_member(group_id)
  AND EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = settlements.group_id AND gm.user_id = settlements.payee_id
  )
);

CREATE OR REPLACE FUNCTION public.get_group_payment_profiles(p_group_id uuid)
RETURNS TABLE(id uuid, full_name text, username text, upi_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT public.is_group_member(p_group_id) THEN RAISE EXCEPTION 'You are not a member of this group'; END IF;
  RETURN QUERY
  SELECT p.id, p.full_name, p.username, p.upi_id
  FROM public.group_members gm
  JOIN public.profiles p ON p.id = gm.user_id
  WHERE gm.group_id = p_group_id;
END;
$$;
REVOKE ALL ON FUNCTION public.get_group_payment_profiles(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_payment_profiles(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_settlement_paid(p_settlement_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  UPDATE public.settlements
  SET status = 'paid', paid_at = now()
  WHERE id = p_settlement_id
    AND payer_id = auth.uid()
    AND status = 'pending'
    AND public.is_group_member(group_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Settlement not found or you cannot mark it as paid'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_settlement_paid(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_settlement_paid(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_settlement_received(p_settlement_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  UPDATE public.settlements
  SET status = 'confirmed'
  WHERE id = p_settlement_id
    AND payee_id = auth.uid()
    AND status = 'paid'
    AND public.is_group_member(group_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Settlement not found or you cannot confirm this payment'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_settlement_received(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_settlement_received(uuid) TO authenticated;
