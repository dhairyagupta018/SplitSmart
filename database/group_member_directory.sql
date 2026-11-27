-- SplitSmart: safe group roster lookup for authenticated group members.
-- The function exposes only member ID, username, display name, avatar and role.
-- It does not expose email addresses or other private profile fields.

CREATE OR REPLACE FUNCTION public.get_group_member_profiles(p_group_id uuid)
RETURNS TABLE (
    id uuid,
    username text,
    full_name text,
    avatar_url text,
    role text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF NOT public.is_group_member(p_group_id) THEN
        RAISE EXCEPTION 'You are not a member of this group';
    END IF;

    RETURN QUERY
    SELECT
        p.id,
        p.username,
        p.full_name,
        p.avatar_url,
        gm.role
    FROM public.group_members gm
    JOIN public.profiles p ON p.id = gm.user_id
    WHERE gm.group_id = p_group_id
    ORDER BY
        CASE WHEN gm.role = 'admin' THEN 0 ELSE 1 END,
        lower(coalesce(p.username, ''));
END;
$$;

REVOKE ALL ON FUNCTION public.get_group_member_profiles(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_member_profiles(uuid) TO authenticated;
