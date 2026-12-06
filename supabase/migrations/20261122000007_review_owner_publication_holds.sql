BEGIN;

CREATE FUNCTION public.owner_publication_recovery_listing(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', id, 'owner', owner_id, 'title', title, 'slug', canonical_slug,
    'recordId', publication_external_record_id, 'pipeline', pipeline_status,
    'lifecycle', lifecycle_state, 'updatedIdentity', canonical_slug_locked_at,
    'public', CASE
      WHEN publication_sync_state IS NOT NULL THEN NULL
      WHEN pipeline_status = 'approved' AND lifecycle_state = 'live' AND published_at IS NOT NULL
        AND archived_at IS NULL AND withdrawn_at IS NULL AND permanently_removed_at IS NULL
        AND coalesce(moderation_status, '') NOT IN ('suspended', 'staff_suspended') THEN true
      WHEN (pipeline_status, lifecycle_state) IN (('pending', 'draft'), ('submitted', 'draft'), ('off_market', 'off_market'),
        ('archived', 'archived'), ('archived', 'off_market'), ('rejected', 'draft'), ('staff_suspended', 'staff_suspended'),
        ('permanently_removed', 'permanently_removed')) THEN false
      ELSE NULL
    END)
  FROM public.properties WHERE id = p_id;
$$;

CREATE FUNCTION public.read_owner_publication_hold(p_attempt uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT jsonb_build_object('attempt', to_jsonb(attempt),
    'listing', public.owner_publication_recovery_listing(attempt.property_id),
    'former', CASE WHEN attempt.swap_external_record_id IS NOT NULL
      THEN public.owner_publication_recovery_listing(attempt.swap_property_id) END)
  FROM public.owner_publication_attempts attempt
  WHERE attempt.attempt_id = p_attempt AND attempt.kind = 'owner' AND (attempt.state = 'reconciliation_required'
    OR (attempt.state = 'writing' AND attempt.deadline_at <= statement_timestamp()));
$$;

CREATE FUNCTION public.release_owner_publication_hold(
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
BEGIN
  IF coalesce(char_length(reason), 0) NOT BETWEEN 12 AND 500 THEN RETURN 'invalid'; END IF;
  SELECT tier INTO staff_tier FROM public.admin_users WHERE id = p_actor AND active IS TRUE AND tier >= 3 FOR SHARE;
  IF NOT FOUND THEN RETURN 'denied'; END IF;

  SELECT * INTO attempt FROM public.owner_publication_attempts WHERE attempt_id = p_attempt AND kind = 'owner';
  IF NOT FOUND THEN RETURN 'changed'; END IF;
  PERFORM id FROM public.properties
    WHERE id = attempt.property_id OR id = attempt.swap_property_id
    ORDER BY id FOR SHARE;
  SELECT * INTO attempt FROM public.owner_publication_attempts WHERE attempt_id = p_attempt AND kind = 'owner' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'changed'; END IF;
  review := public.read_owner_publication_hold(p_attempt);
  IF review IS NULL OR review IS DISTINCT FROM p_expected THEN RETURN 'changed'; END IF;
  listing := review->'listing';
  former := review->'former';
  primary_record := p_records->'listing';
  former_record := p_records->'former';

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
  VALUES (p_actor, staff_tier, 'property.owner_publication_hold.released', 'properties',
    attempt.property_id::text, reason,
    jsonb_build_object('attempt_id', p_attempt, 'stage', attempt.stage, 'listing', primary_record,
      'former', former_record, 'swap_property_id', attempt.swap_property_id));
  DELETE FROM public.owner_publication_attempts WHERE attempt_id = p_attempt;
  RETURN 'released';
END;
$$;

REVOKE ALL ON FUNCTION public.owner_publication_recovery_listing(uuid), public.read_owner_publication_hold(uuid),
  public.release_owner_publication_hold(uuid, uuid, jsonb, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_publication_recovery_listing(uuid), public.read_owner_publication_hold(uuid),
  public.release_owner_publication_hold(uuid, uuid, jsonb, jsonb, text) TO service_role;

COMMIT;
