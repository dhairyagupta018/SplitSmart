-- SplitSmart: safe settlement creation and two-sided payment confirmation
-- Run this once in Supabase SQL Editor.

ALTER TABLE public.settlements
    ADD COLUMN IF NOT EXISTS confirmed_by uuid REFERENCES public.profiles(id),
    ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;

ALTER TABLE public.settlements ENABLE ROW LEVEL SECURITY;

-- Group members can read settlements for groups they belong to.
DROP POLICY IF EXISTS "Members can view group settlements" ON public.settlements;
CREATE POLICY "Members can view group settlements"
ON public.settlements
FOR SELECT
TO authenticated
USING (public.is_group_member(group_id));

GRANT SELECT ON TABLE public.settlements TO authenticated;

-- Create a settlement: the signed-in user is always the payer.
CREATE OR REPLACE FUNCTION public.create_settlement(
    p_group_id uuid,
    p_payee_id uuid,
    p_amount_paise bigint,
    p_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    new_id uuid;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;
    IF p_amount_paise IS NULL OR p_amount_paise <= 0 THEN
        RAISE EXCEPTION 'Settlement amount must be greater than zero';
    END IF;
    IF p_payee_id IS NULL OR p_payee_id = auth.uid() THEN
        RAISE EXCEPTION 'Choose another group member as the receiver';
    END IF;
    IF NOT public.is_group_member(p_group_id) THEN
        RAISE EXCEPTION 'You are not a member of this group';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = p_group_id AND gm.user_id = p_payee_id
    ) THEN
        RAISE EXCEPTION 'Receiver is not a member of this group';
    END IF;

    INSERT INTO public.settlements
        (group_id, payer_id, payee_id, amount_paise, status, note)
    VALUES
        (p_group_id, auth.uid(), p_payee_id, p_amount_paise, 'pending', p_note)
    RETURNING id INTO new_id;

    RETURN new_id;
END;
$$;

-- Payer marks that they have sent the money. This is not yet confirmed.
CREATE OR REPLACE FUNCTION public.mark_settlement_paid(p_settlement_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    changed integer;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    UPDATE public.settlements
    SET status = 'marked_paid', paid_at = now()
    WHERE id = p_settlement_id
      AND payer_id = auth.uid()
      AND status = 'pending';

    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed = 0 THEN
        RAISE EXCEPTION 'Settlement not found, not yours, or no longer pending';
    END IF;
    RETURN true;
END;
$$;

-- Only the receiver can confirm the payment.
CREATE OR REPLACE FUNCTION public.confirm_settlement(p_settlement_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    changed integer;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    UPDATE public.settlements
    SET status = 'confirmed', confirmed_by = auth.uid(), confirmed_at = now()
    WHERE id = p_settlement_id
      AND payee_id = auth.uid()
      AND status = 'marked_paid';

    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed = 0 THEN
        RAISE EXCEPTION 'Settlement not awaiting your confirmation';
    END IF;
    RETURN true;
END;
$$;

-- Receiver can reject a payment claim if the money was not received.
CREATE OR REPLACE FUNCTION public.reject_settlement(p_settlement_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    changed integer;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    UPDATE public.settlements
    SET status = 'rejected'
    WHERE id = p_settlement_id
      AND payee_id = auth.uid()
      AND status = 'marked_paid';

    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed = 0 THEN
        RAISE EXCEPTION 'Settlement not awaiting your response';
    END IF;
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.create_settlement(uuid, uuid, bigint, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_settlement_paid(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.confirm_settlement(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reject_settlement(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_settlement(uuid, uuid, bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_settlement_paid(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_settlement(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_settlement(uuid) TO authenticated;
