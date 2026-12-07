BEGIN;

-- A-416 Pilot Safety Prep (O-004 gated — DO NOT execute without explicit owner approval)
-- 1. Close self-assigned non-seeker role escalation on user_profiles.active_roles
CREATE OR REPLACE FUNCTION public.guard_user_profile_role_escalation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  added_restricted boolean;
begin
  if current_user in ('service_role', 'postgres', 'supabase_admin') then
    return new;
  end if;

  if new.active_roles is distinct from old.active_roles then
    select exists (
      select 1 from unnest(coalesce(new.active_roles, array[]::text[])) as r
      where lower(btrim(r)) in (
        'admin',
        'staff',
        'mc_enterprise',
        'enterprise',
        'operator',
        'broker',
        'salesperson'
      )
    ) and not exists (
      select 1 from unnest(coalesce(old.active_roles, array[]::text[])) as r
      where lower(btrim(r)) in (
        'admin',
        'staff',
        'mc_enterprise',
        'enterprise',
        'operator',
        'broker',
        'salesperson'
      )
    )
    into added_restricted;

    if added_restricted then
      raise exception 'active_roles cannot be self-assigned a privileged or professional role'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$function$;

-- 2. Provision private claim-documents bucket required by submit_property_claim & /api/property/claim/upload
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'claim-documents',
  'claim-documents',
  false,
  4194304,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

-- 3. Unblock Mission Control hold recovery for kind = 'claim' and unbound draft/off-market holds
CREATE OR REPLACE FUNCTION public.read_owner_publication_hold(p_attempt uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'attempt', to_jsonb(attempt),
    'listing', public.owner_publication_recovery_listing(attempt.property_id),
    'former', CASE WHEN attempt.swap_external_record_id IS NOT NULL
      THEN public.owner_publication_recovery_listing(attempt.swap_property_id) END
  )
  FROM public.owner_publication_attempts attempt
  WHERE attempt.attempt_id = p_attempt
    AND attempt.kind IN ('owner', 'claim')
    AND (
      attempt.state = 'reconciliation_required'
      OR (attempt.state = 'writing' AND attempt.deadline_at <= statement_timestamp())
    );
$$;

CREATE OR REPLACE FUNCTION public.release_owner_publication_hold(
  p_attempt uuid, p_actor uuid, p_expected jsonb, p_records jsonb, p_reason text
) RETURNS text LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  attempt public.owner_publication_attempts%ROWTYPE;
  review jsonb;
  listing jsonb;
  former jsonb;
  primary_record jsonb;
  former_record jsonb;
  reason text := nullif(btrim(p_reason), '');
  staff_tier integer;
  is_bound_primary boolean;
BEGIN
  IF coalesce(char_length(reason), 0) NOT BETWEEN 12 AND 500 THEN RETURN 'invalid'; END IF;
  SELECT tier INTO staff_tier FROM public.admin_users WHERE id = p_actor AND active IS TRUE AND tier >= 3 FOR SHARE;
  IF NOT FOUND THEN RETURN 'denied'; END IF;

  SELECT * INTO attempt FROM public.owner_publication_attempts WHERE attempt_id = p_attempt AND kind IN ('owner', 'claim');
  IF NOT FOUND THEN RETURN 'changed'; END IF;
  PERFORM id FROM public.properties
    WHERE id = attempt.property_id OR id = attempt.swap_property_id
    ORDER BY id FOR SHARE;
  SELECT * INTO attempt FROM public.owner_publication_attempts WHERE attempt_id = p_attempt AND kind IN ('owner', 'claim') FOR UPDATE;
  IF NOT FOUND THEN RETURN 'changed'; END IF;
  review := public.read_owner_publication_hold(p_attempt);
  IF review IS NULL OR review IS DISTINCT FROM p_expected THEN RETURN 'changed'; END IF;
  listing := review->'listing';
  former := review->'former';
  primary_record := p_records->'listing';
  former_record := p_records->'former';
  is_bound_primary := attempt.external_record_id IS NOT NULL OR attempt.external_slug IS NOT NULL;

  IF is_bound_primary THEN
    IF attempt.external_record_id IS NULL OR attempt.external_slug IS NULL
       OR listing->>'owner' IS DISTINCT FROM attempt.owner_id
       OR listing->>'recordId' IS DISTINCT FROM attempt.external_record_id
       OR listing->>'slug' IS DISTINCT FROM attempt.external_slug
       OR listing->>'updatedIdentity' IS NULL
       OR primary_record->>'recordId' IS DISTINCT FROM attempt.external_record_id
       OR primary_record->>'slug' IS DISTINCT FROM attempt.external_slug
       OR jsonb_typeof(listing->'public') IS DISTINCT FROM 'boolean'
       OR listing->'public' IS DISTINCT FROM primary_record->'approved' THEN
      RETURN 'unconfirmed';
    END IF;
  ELSE
    -- Unbound draft/off-market hold (e.g. failed private writeRelated before first Airtable publish)
    IF listing->>'owner' IS DISTINCT FROM attempt.owner_id
       OR listing->>'recordId' IS NOT NULL
       OR listing->'public' IS DISTINCT FROM 'false'::jsonb THEN
      RETURN 'unconfirmed';
    END IF;
  END IF;

  IF attempt.swap_external_record_id IS NOT NULL AND (
       former->>'owner' IS DISTINCT FROM attempt.owner_id
       OR former->>'recordId' IS DISTINCT FROM attempt.swap_external_record_id
       OR former->>'slug' IS NULL OR former->>'updatedIdentity' IS NULL
       OR former_record->>'recordId' IS DISTINCT FROM attempt.swap_external_record_id
       OR former_record->>'slug' IS DISTINCT FROM former->>'slug'
       OR jsonb_typeof(former->'public') IS DISTINCT FROM 'boolean'
       OR former->'public' IS DISTINCT FROM former_record->'approved'
       OR former->'public' IS NOT DISTINCT FROM listing->'public'
    ) THEN RETURN 'unconfirmed'; END IF;

  INSERT INTO public.mission_control_actions
    (actor_id, actor_tier, action, target_table, target_id, reason, metadata)
  VALUES (
    p_actor,
    staff_tier,
    'property.owner_publication_hold.released',
    'properties',
    attempt.property_id::text,
    reason,
    jsonb_build_object(
      'attempt_id', p_attempt,
      'kind', attempt.kind,
      'claim_id', attempt.claim_id,
      'stage', attempt.stage,
      'listing', primary_record,
      'former', former_record,
      'swap_property_id', attempt.swap_property_id
    )
  );
  DELETE FROM public.owner_publication_attempts WHERE attempt_id = p_attempt;
  RETURN 'released';
END;
$$;

REVOKE ALL ON FUNCTION public.owner_publication_recovery_listing(uuid), public.read_owner_publication_hold(uuid),
  public.release_owner_publication_hold(uuid, uuid, jsonb, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_publication_recovery_listing(uuid), public.read_owner_publication_hold(uuid),
  public.release_owner_publication_hold(uuid, uuid, jsonb, jsonb, text) TO service_role;

COMMIT;
