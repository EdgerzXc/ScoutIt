BEGIN;

-- A-423: Re-key owner_publication_attempts from per-account (owner_id) to
-- per-property (owner_id, property_id) so multi-listing owners and company
-- workspaces can edit and publish distinct properties concurrently without
-- cross-property lock contention, while preserving claim-level account holds
-- and swap overlap protection.

ALTER TABLE public.owner_publication_attempts
  DROP CONSTRAINT IF EXISTS owner_publication_attempts_pkey;

ALTER TABLE public.owner_publication_attempts
  ADD CONSTRAINT owner_publication_attempts_pkey PRIMARY KEY (owner_id, property_id);

CREATE INDEX IF NOT EXISTS idx_owner_pub_attempts_owner_swap
  ON public.owner_publication_attempts (owner_id, swap_property_id)
  WHERE swap_property_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_owner_pub_attempts_owner_kind
  ON public.owner_publication_attempts (owner_id, kind);

CREATE OR REPLACE FUNCTION public.begin_owner_publication(
  p_owner text, p_attempt uuid, p_property uuid, p_swap uuid
) RETURNS text
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  attempt public.owner_publication_attempts%ROWTYPE;
  conflict_row public.owner_publication_attempts%ROWTYPE;
  v_now timestamptz := clock_timestamp();
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('scoutit.publication:' || p_owner, 0));

  IF NOT EXISTS (SELECT 1 FROM public.properties WHERE id = p_property AND owner_id = p_owner) THEN
    RETURN 'not_found';
  END IF;

  -- Clean expired unstarted checking reservations for this account before
  -- evaluating claim/swap overlaps across sibling property locks.
  DELETE FROM public.owner_publication_attempts a
  WHERE a.owner_id = p_owner
    AND a.kind = 'owner'
    AND a.state = 'checking'
    AND a.deadline_at <= v_now;

  -- Ownership claim reviews lock the full account until cleared by staff.
  SELECT * INTO conflict_row
  FROM public.owner_publication_attempts a
  WHERE a.owner_id = p_owner
    AND a.kind = 'claim'
  ORDER BY (a.state = 'reconciliation_required') DESC, a.updated_at DESC
  LIMIT 1;
  IF FOUND THEN
    IF conflict_row.state = 'reconciliation_required' OR
       (conflict_row.state = 'writing' AND conflict_row.deadline_at <= v_now) THEN
      RETURN 'reconciliation_required';
    END IF;
    RETURN 'busy';
  END IF;

  -- Any active hold on a different property that targets p_property or p_swap
  -- still blocks conflicting concurrent swap transitions.
  SELECT * INTO conflict_row
  FROM public.owner_publication_attempts a
  WHERE a.owner_id = p_owner
    AND a.kind = 'owner'
    AND a.property_id <> p_property
    AND (
      a.swap_property_id = p_property
      OR (p_swap IS NOT NULL AND (a.property_id = p_swap OR a.swap_property_id = p_swap))
    )
  ORDER BY (a.state = 'reconciliation_required') DESC, a.updated_at DESC
  LIMIT 1;
  IF FOUND THEN
    IF conflict_row.state = 'reconciliation_required' OR
       (conflict_row.state = 'writing' AND conflict_row.deadline_at <= v_now) THEN
      RETURN 'reconciliation_required';
    END IF;
    RETURN 'busy';
  END IF;

  INSERT INTO public.owner_publication_attempts (owner_id, attempt_id, property_id, swap_property_id, state, deadline_at)
  VALUES (p_owner, p_attempt, p_property, p_swap, 'checking', v_now + interval '2 minutes')
  ON CONFLICT (owner_id, property_id) DO UPDATE SET
    attempt_id = EXCLUDED.attempt_id, property_id = EXCLUDED.property_id,
    swap_property_id = EXCLUDED.swap_property_id, state = 'checking',
    deadline_at = EXCLUDED.deadline_at, updated_at = clock_timestamp()
  WHERE owner_publication_attempts.kind = 'owner' AND owner_publication_attempts.state = 'checking'
    AND owner_publication_attempts.deadline_at <= v_now;
  IF FOUND THEN RETURN 'reserved'; END IF;

  SELECT * INTO attempt
  FROM public.owner_publication_attempts
  WHERE owner_id = p_owner AND property_id = p_property;
  IF attempt.state = 'reconciliation_required' OR
     (attempt.state = 'writing' AND attempt.deadline_at <= v_now) THEN
    RETURN 'reconciliation_required';
  END IF;
  RETURN 'busy';
END;
$$;

-- Update review_property_claim conflict clause for composite PK (owner_id, property_id).
CREATE OR REPLACE FUNCTION public.review_property_claim(
  p_claim_id uuid,
  p_actor_id uuid,
  p_transition text,
  p_expected_updated_at timestamptz,
  p_reason text,
  p_note text,
  p_phase text DEFAULT 'decide',
  p_lease timestamptz DEFAULT NULL,
  p_pilot_mode boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_staff public.admin_users%ROWTYPE;
  v_claim public.property_claims%ROWTYPE;
  v_property public.properties%ROWTYPE;
  v_profile public.user_profiles%ROWTYPE;
  v_now timestamptz;
  v_status text;
  v_approving boolean := p_transition = 'approve';
  v_own_hold boolean;
  v_roles text[];
  v_cap integer;
  v_pilot boolean;
  v_transfer jsonb;
  v_metadata jsonb;
  v_withdraw boolean := false;
  v_revoked integer := 0;
  v_cleared integer := 0;
  v_account text;
BEGIN
  IF p_transition IS NULL OR p_transition NOT IN ('take', 'request_information', 'reject', 'approve')
     OR p_phase IS NULL OR p_phase NOT IN ('decide', 'confirm', 'release')
     OR (p_phase <> 'decide' AND NOT v_approving) THEN
    RETURN jsonb_build_object('state', 'invalid');
  END IF;

  SELECT * INTO v_staff FROM public.admin_users WHERE id = p_actor_id AND active IS TRUE FOR SHARE;
  IF NOT FOUND OR COALESCE(v_staff.tier, 0) < (CASE WHEN v_approving THEN 3 ELSE 2 END) THEN
    RETURN jsonb_build_object('state', 'denied');
  END IF;

  SELECT * INTO v_claim FROM public.property_claims WHERE id = p_claim_id FOR UPDATE;
  IF NOT FOUND OR v_claim.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RETURN jsonb_build_object('state', 'changed');
  END IF;
  IF v_claim.status NOT IN ('submitted', 'technical_review', 'needs_information', 'human_review', 'disputed')
     OR (p_transition IN ('approve', 'reject') AND v_claim.status <> 'human_review')
     OR (p_transition = 'take' AND v_claim.status = 'human_review') THEN
    RETURN jsonb_build_object('state', 'changed');
  END IF;

  v_status := CASE p_transition WHEN 'take' THEN 'human_review'
    WHEN 'request_information' THEN 'needs_information' WHEN 'reject' THEN 'rejected' ELSE 'approved' END;
  p_note := NULLIF(btrim(p_note), '');
  IF p_transition = 'take' THEN
    p_reason := NULL;
  ELSIF p_note IS NULL OR char_length(p_note) < 20
    OR COALESCE(NOT CASE v_status
      WHEN 'needs_information' THEN p_reason IN ('documents_missing', 'documents_unreadable', 'identity_unconfirmed', 'relationship_unclear')
      WHEN 'rejected' THEN p_reason IN ('insufficient_evidence', 'documents_unreadable', 'contradicted_by_record', 'not_the_property_described', 'duplicate_of_existing_claim')
      WHEN 'approved' THEN p_reason IN ('documents_verified', 'lister_conceded', 'corroborated_by_record')
      ELSE false END, true) THEN
    RETURN jsonb_build_object('state', 'invalid');
  END IF;
  IF char_length(p_note) > 2000 THEN RETURN jsonb_build_object('state', 'invalid'); END IF;

  SELECT * INTO v_property FROM public.properties WHERE id = v_claim.property_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('state', 'property_missing'); END IF;
  v_own_hold := v_property.publication_sync_attempt_id IS NOT DISTINCT FROM v_claim.id
    AND COALESCE(v_property.publication_sync_state IN ('pending', 'reconciliation_required'), false);
  IF v_property.publication_sync_state IS NOT NULL AND (NOT v_own_hold OR NOT v_approving) THEN
    RETURN jsonb_build_object('state', 'publication_pending');
  END IF;
  v_now := clock_timestamp();

  IF v_approving THEN
    IF to_regclass('public.owner_publication_attempts') IS NULL THEN
      RETURN jsonb_build_object('state', 'coordination_required');
    END IF;
    FOR v_account IN SELECT DISTINCT account FROM unnest(ARRAY[v_property.owner_id, v_claim.claimant_user_id::text]) account
      WHERE account IS NOT NULL ORDER BY account LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended('scoutit.publication:' || v_account, 0));
    END LOOP;
    v_now := clock_timestamp();
    IF EXISTS (SELECT 1 FROM public.owner_publication_attempts attempt
      WHERE attempt.owner_id IN (v_property.owner_id, v_claim.claimant_user_id::text)
        AND NOT (attempt.kind = 'claim' AND attempt.claim_id = v_claim.id AND attempt.property_id = v_property.id)
        AND (attempt.state <> 'checking' OR attempt.deadline_at > v_now)) THEN
      RETURN jsonb_build_object('state', 'busy');
    END IF;
  END IF;

  IF p_phase <> 'decide' THEN
    IF NOT v_own_hold OR v_property.publication_sync_state <> 'pending' OR p_lease IS NULL
       OR v_property.publication_sync_started_at IS DISTINCT FROM p_lease THEN
      RETURN jsonb_build_object('state', 'changed');
    END IF;
    IF p_phase = 'release' THEN
      UPDATE public.properties SET publication_sync_state = 'reconciliation_required',
        publication_sync_started_at = NULL WHERE id = v_property.id;
      UPDATE public.owner_publication_attempts SET state = 'reconciliation_required', updated_at = v_now
        WHERE kind = 'claim' AND claim_id = v_claim.id AND property_id = v_property.id AND updated_at = p_lease;
      RETURN jsonb_build_object('state', 'retry');
    END IF;
    IF v_now >= p_lease + interval '90 seconds' THEN
      RETURN jsonb_build_object('state', 'retry');
    END IF;
    FOR v_account IN SELECT DISTINCT account FROM unnest(ARRAY[v_property.owner_id, v_claim.claimant_user_id::text]) account
      WHERE account IS NOT NULL LOOP
      IF NOT EXISTS (SELECT 1 FROM public.owner_publication_attempts
        WHERE owner_id = v_account AND kind = 'claim' AND claim_id = v_claim.id AND property_id = v_property.id
          AND state = 'writing' AND updated_at = p_lease AND deadline_at > v_now) THEN
        RETURN jsonb_build_object('state', 'retry');
      END IF;
    END LOOP;
    v_withdraw := true;
  END IF;

  IF v_approving THEN
    IF v_claim.claimant_user_id IS NULL OR v_property.owner_id IS NOT DISTINCT FROM v_claim.claimant_user_id::text
       OR v_property.verified IS TRUE OR v_property.lister_relationship = 'owner'
       OR v_property.permanently_removed_at IS NOT NULL OR v_property.archived_at IS NOT NULL
       OR v_property.pipeline_status IS NULL OR v_property.pipeline_status NOT IN ('approved', 'off_market')
       OR COALESCE(v_property.lifecycle_state IN ('staff_suspended', 'suspended', 'permanently_removed'), false)
       OR COALESCE(v_property.moderation_status IN ('staff_suspended', 'suspended', 'permanently_removed', 'archived'), false) THEN
      RETURN jsonb_build_object('state', 'property_changed');
    END IF;
    IF p_reason = 'documents_verified' AND NOT EXISTS (
      SELECT 1 FROM public.property_claim_documents document
      WHERE document.claim_id = v_claim.id
        AND document.malware_scan_status = 'clean' AND document.checksum ~* '^[0-9a-f]{64}$'
        AND to_jsonb(document)->>'malware_scan_engine' = 'clamd-local-v1'
        AND COALESCE(to_jsonb(document)->>'malware_scan_object_version','') <> ''
        AND split_part(document.private_storage_path, '/', 1) = v_claim.claimant_user_id::text
        AND split_part(document.private_storage_path, '/', 2) IN (v_property.id::text, v_property.slug, v_property.canonical_slug)
        AND split_part(document.private_storage_path, '/', 3) ~* '^([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9]{13})_[a-z0-9._-]{1,180}\.(pdf|jpe?g|png|webp)$'
        AND document.private_storage_path NOT LIKE '%..%'
        AND array_length(string_to_array(document.private_storage_path, '/'), 1) = 3
    ) THEN
      RETURN jsonb_build_object('state', 'scan_required');
    END IF;
    SELECT * INTO v_profile FROM public.user_profiles
      WHERE id = v_claim.claimant_user_id::text AND archived_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('state', 'profile_missing'); END IF;

    IF v_property.pipeline_status = 'approved' AND (
      COALESCE(v_property.canonical_slug, '') = '' OR
      COALESCE(v_property.publication_external_record_id, '') !~ '^rec[A-Za-z0-9]+$'
    ) THEN
      RETURN jsonb_build_object('state', 'binding_required');
    END IF;

    IF p_phase = 'decide' THEN
      IF v_own_hold AND v_property.publication_sync_state = 'pending' AND
          v_property.publication_sync_started_at > v_now - interval '90 seconds' THEN
        RETURN jsonb_build_object('state', 'busy');
      END IF;

      IF NOT v_own_hold AND v_property.pipeline_status = 'approved' THEN
        v_pilot := p_pilot_mode;
        IF v_pilot IS NULL THEN
          SELECT CASE
            WHEN bool_or(id IN ('monetization_enforced', 'production_enforced') AND is_enabled) THEN false
            WHEN bool_or(id IN ('pilot_zero_paywall', 'pre_200_premium_access') AND is_enabled) THEN true
            ELSE COALESCE(bool_or(id = 'pre_launch_free_mode' AND is_enabled), false)
          END INTO v_pilot FROM public.feature_flags
          WHERE id IN ('monetization_enforced', 'production_enforced', 'pilot_zero_paywall',
            'pre_200_premium_access', 'pre_launch_free_mode');
        END IF;
        v_cap := CASE lower(btrim(COALESCE(v_profile.subscription_tier, 'starry')))
          WHEN 'universe' THEN NULL
          WHEN 'cluster' THEN CASE WHEN lower(btrim(v_profile.role)) = 'broker' THEN 50 ELSE 20 END
          WHEN 'solar' THEN CASE WHEN lower(btrim(v_profile.role)) = 'broker' THEN 15 ELSE 5 END
          ELSE CASE WHEN lower(btrim(v_profile.role)) = 'broker' THEN 3 ELSE 1 END END;
        v_withdraw := NOT v_pilot AND v_cap IS NOT NULL AND v_cap <= (
          SELECT count(*) FROM public.properties
          WHERE owner_id = v_claim.claimant_user_id::text AND pipeline_status = 'approved' AND id <> v_property.id
        );
      END IF;

      IF v_own_hold OR v_withdraw THEN
        FOR v_account IN SELECT DISTINCT account FROM unnest(ARRAY[v_property.owner_id, v_claim.claimant_user_id::text]) account
          WHERE account IS NOT NULL LOOP
          INSERT INTO public.owner_publication_attempts
            (owner_id, attempt_id, property_id, state, kind, claim_id, stage, external_record_id, external_slug, deadline_at, updated_at)
          VALUES (v_account, gen_random_uuid(), v_property.id, 'writing', 'claim', v_claim.id,
            'claim_withdrawal', v_property.publication_external_record_id, v_property.canonical_slug, v_now + interval '90 seconds', v_now)
          ON CONFLICT (owner_id, property_id) DO UPDATE SET attempt_id = EXCLUDED.attempt_id, property_id = EXCLUDED.property_id,
            swap_property_id = NULL, state = 'writing', kind = 'claim', claim_id = EXCLUDED.claim_id,
            stage = EXCLUDED.stage, external_record_id = EXCLUDED.external_record_id,
            external_slug = EXCLUDED.external_slug, swap_external_record_id = NULL,
            deadline_at = EXCLUDED.deadline_at, updated_at = EXCLUDED.updated_at
          WHERE (owner_publication_attempts.kind = 'claim' AND owner_publication_attempts.claim_id = v_claim.id
              AND owner_publication_attempts.property_id = v_property.id)
            OR (owner_publication_attempts.kind = 'owner' AND owner_publication_attempts.state = 'checking'
              AND owner_publication_attempts.deadline_at <= v_now);
          IF NOT FOUND THEN RAISE EXCEPTION 'claim publication account changed' USING ERRCODE = '40001'; END IF;
        END LOOP;
        UPDATE public.properties SET publication_sync_state = 'pending',
          publication_sync_attempt_id = v_claim.id, publication_sync_started_at = v_now
        WHERE id = v_property.id;
        INSERT INTO public.mission_control_actions
          (actor_id, actor_tier, action, target_table, target_id, reason, metadata)
        VALUES (v_staff.id, v_staff.tier, 'claim.withdrawal_requested', 'property_claims', v_claim.id::text, p_note,
          jsonb_build_object('property_id', v_property.id, 'canonical_slug', v_property.canonical_slug,
            'record_id', v_property.publication_external_record_id, 'reason_code', p_reason));
        RETURN jsonb_build_object('state', 'withdraw', 'slug', v_property.canonical_slug,
          'recordId', v_property.publication_external_record_id, 'lease', v_now);
      END IF;
    END IF;

    v_transfer := jsonb_build_object(
      'from_owner_id', v_property.owner_id, 'from_lister_relationship', v_property.lister_relationship,
      'to_owner_id', v_claim.claimant_user_id, 'to_lister_relationship', v_claim.claimed_relationship,
      'slug', COALESCE(v_property.canonical_slug, v_property.slug), 'defaultedToOffMarket', v_withdraw);
    UPDATE public.properties SET
      owner_id = v_claim.claimant_user_id::text,
      lister_relationship = v_claim.claimed_relationship,
      verified = true,
      pipeline_status = CASE WHEN v_withdraw THEN 'off_market' ELSE pipeline_status END,
      lifecycle_state = CASE WHEN v_withdraw THEN 'off_market' ELSE lifecycle_state END,
      withdrawn_at = CASE WHEN v_withdraw THEN v_now ELSE withdrawn_at END,
      quietly_open_to_offers = false,
      publication_sync_state = NULL,
      publication_sync_attempt_id = NULL,
      publication_sync_started_at = NULL
    WHERE id = v_property.id;

    IF v_claim.claimed_relationship = 'owner' THEN
      v_roles := COALESCE(v_profile.active_roles, ARRAY[]::text[]);
      IF NOT ('owner' = ANY(v_roles)) THEN v_roles := array_append(v_roles, 'owner'); END IF;
      UPDATE public.user_profiles SET active_roles = v_roles,
        role = CASE WHEN role IS NULL OR role = 'seeker' THEN 'owner' ELSE role END
      WHERE id = v_profile.id;
    END IF;
    IF v_property.owner_id IS NOT NULL AND v_property.owner_id <> v_claim.claimant_user_id::text THEN
      UPDATE public.property_broker_representations SET status = 'ended', ended_at = v_now, updated_at = v_now
        WHERE property_id = v_property.id AND status IN ('active', 'pending');
      GET DIAGNOSTICS v_revoked = ROW_COUNT;
      UPDATE public.property_units SET operator_id = NULL, updated_at = v_now
        WHERE property_id = v_property.id AND operator_id IS NOT NULL
          AND operator_id <> v_claim.claimant_user_id::text;
      GET DIAGNOSTICS v_cleared = ROW_COUNT;
    END IF;
    v_transfer := v_transfer || jsonb_build_object(
      'revokedRepresentations', v_revoked, 'clearedUnitOperators', v_cleared);
    INSERT INTO public.system_events (event, source, severity, subject_table, subject_id, summary, detail)
    VALUES ('listing.ownership.transferred', 'mission-control', 'warning', 'properties', v_property.id::text,
      'Listing ownership transferred following staff review', v_transfer);
    DELETE FROM public.owner_publication_attempts
      WHERE kind = 'claim' AND claim_id = v_claim.id AND property_id = v_property.id;
  END IF;

  UPDATE public.property_claims SET status = v_status, reviewer_id = v_staff.id,
    decision_reason_code = p_reason, updated_at = v_now WHERE id = v_claim.id;
  v_metadata := jsonb_build_object('from_status', v_claim.status, 'to_status', v_status,
    'reason_code', p_reason, 'note', p_note, 'property_id', v_property.id, 'transfer', v_transfer);
  INSERT INTO public.property_claim_events (claim_id, actor_id, event_type, payload)
  VALUES (v_claim.id, v_staff.id, 'CLAIM_' || upper(v_status), v_metadata);
  INSERT INTO public.mission_control_actions (actor_id, actor_tier, action, target_table, target_id, reason, metadata)
  VALUES (v_staff.id, v_staff.tier, 'claim.' || p_transition, 'property_claims', v_claim.id::text, p_note, v_metadata);

  RETURN jsonb_build_object('state', 'saved', 'status', v_status, 'updatedAt', v_now, 'transfer', v_transfer);
END;
$$;

-- Scope apply_unit_delegation lock check to (owner_id, property_id) so sibling
-- properties can still run edits concurrently.
CREATE OR REPLACE FUNCTION public.apply_unit_delegation(
  p_actor text, p_attempt uuid, p_account_attempt uuid,
  p_parent jsonb, p_deal jsonb, p_units jsonb,
  p_action text, p_selected uuid[], p_siblings uuid[], p_check_only boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  parent public.properties%ROWTYPE;
  request public.deals%ROWTYPE;
  unit public.property_units%ROWTYPE;
  profile public.user_profiles%ROWTYPE;
  account public.owner_publication_attempts%ROWTYPE;
  v_property_id uuid := (p_parent->>'id')::uuid;
  request_id uuid := (p_deal->>'id')::uuid;
  expected jsonb;
  has_operator_role boolean := false;
  has_request_event boolean;
  stamp timestamptz;
  affected integer;
  sibling uuid;
  idx integer;
BEGIN
  IF p_check_only THEN RETURN jsonb_build_object('ready', true, 'version', 1); END IF;
  IF p_actor IS NULL OR p_actor = '' OR p_attempt IS NULL OR p_account_attempt IS NULL OR
     v_property_id IS NULL OR request_id IS NULL OR p_action IS NULL OR p_action NOT IN ('accept', 'decline') OR
     jsonb_typeof(p_parent) IS DISTINCT FROM 'object' OR jsonb_typeof(p_deal) IS DISTINCT FROM 'object' OR
     jsonb_typeof(p_units) IS DISTINCT FROM 'array' OR p_selected IS NULL OR p_siblings IS NULL THEN
    RAISE EXCEPTION 'INVALID_DELEGATION_PLAN';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('scoutit.publication:' || p_actor, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('scoutit:roster:' || v_property_id::text, 0));
  SELECT * INTO account
  FROM public.owner_publication_attempts a
  WHERE a.owner_id = p_actor AND a.property_id = v_property_id
  FOR UPDATE;
  IF NOT FOUND OR account.attempt_id IS DISTINCT FROM p_account_attempt OR account.property_id IS DISTINCT FROM v_property_id OR
     account.kind <> 'owner' OR account.state <> 'writing' OR account.deadline_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'DELEGATION_ACCOUNT_NOT_RESERVED';
  END IF;
  SELECT * INTO parent FROM public.properties p WHERE p.id = v_property_id FOR UPDATE;
  IF NOT FOUND OR parent.owner_id IS DISTINCT FROM p_actor OR parent.publication_sync_state IS DISTINCT FROM 'pending' OR
     parent.publication_sync_attempt_id IS DISTINCT FROM p_attempt OR
     to_jsonb(parent) IS DISTINCT FROM to_jsonb(jsonb_populate_record(NULL::public.properties, p_parent)) OR
     parent.permanently_removed_at IS NOT NULL OR parent.lifecycle_state IN ('suspended', 'staff_suspended', 'permanently_removed') OR
     parent.pipeline_status IN ('suspended', 'staff_suspended', 'permanently_removed') THEN
    RAISE EXCEPTION 'DELEGATION_PARENT_CHANGED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.property_lifecycle_events e WHERE e.property_id = v_property_id AND e.actor_id = p_actor
    AND e.operation_key = 'owner_unit_delegation:' || p_attempt::text || ':intent'
    AND e.metadata->>'action' = p_action AND e.metadata->>'dealId' = request_id::text
    AND e.metadata->'unitIds' = to_jsonb(p_selected)) THEN
    RAISE EXCEPTION 'DELEGATION_INTENT_MISSING';
  END IF;
  SELECT * INTO request FROM public.deals d WHERE d.id = request_id AND d.property_id = v_property_id FOR UPDATE;
  IF NOT FOUND OR to_jsonb(request) IS DISTINCT FROM to_jsonb(jsonb_populate_record(NULL::public.deals, p_deal)) OR
     request.status NOT IN ('pending', 'connected') OR request.buyer_id IS NULL OR request.buyer_id = p_actor THEN
    RAISE EXCEPTION 'DELEGATION_REQUEST_CHANGED';
  END IF;
  SELECT * INTO profile FROM public.user_profiles p WHERE p.id::text = request.buyer_id FOR UPDATE;
  IF FOUND THEN
    has_operator_role := lower(coalesce(profile.role, '')) IN ('operator', 'admin', 'staff') OR EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(to_jsonb(profile)->'active_roles') = 'array'
        THEN to_jsonb(profile)->'active_roles' ELSE '[]'::jsonb END) role_name
      WHERE lower(role_name) IN ('operator', 'admin', 'staff'));
  END IF;
  has_request_event := EXISTS (SELECT 1 FROM public.crm_activity_log a WHERE a.deal_id = request_id AND a.property_id = v_property_id
    AND a.actor_id = request.buyer_id AND a.activity_type = 'operator_request');
  IF NOT has_request_event AND NOT (has_operator_role AND
    (request.unit_id IS NULL OR coalesce(request.pitch_message, '') ~* 'operator|operate|operating')) THEN
    RAISE EXCEPTION 'NOT_AN_OPERATOR_REQUEST';
  END IF;
  IF p_action = 'decline' THEN
    IF cardinality(p_selected) <> 0 OR cardinality(p_siblings) <> 0 THEN RAISE EXCEPTION 'INVALID_DECLINE_PLAN'; END IF;
    UPDATE public.deals SET status = 'declined' WHERE id = request_id;
  ELSE
    IF NOT has_operator_role OR (request.expires_at IS NOT NULL AND request.expires_at <= clock_timestamp()) OR
       cardinality(p_selected) NOT BETWEEN 1 AND 200 OR array_position(p_selected, NULL) IS NOT NULL OR
       (SELECT count(DISTINCT selected) FROM unnest(p_selected) selected) <> cardinality(p_selected) OR
       cardinality(p_siblings) <> cardinality(p_selected) - 1 OR array_position(p_siblings, NULL) IS NOT NULL OR
       (SELECT count(DISTINCT selected) FROM unnest(p_siblings) selected) <> cardinality(p_siblings) OR
       request_id = ANY(p_siblings) THEN RAISE EXCEPTION 'INVALID_ACCEPT_PLAN'; END IF;
    PERFORM u.id FROM public.property_units u WHERE u.property_id = v_property_id ORDER BY u.id FOR UPDATE;
    IF jsonb_array_length(p_units) <> (SELECT count(*) FROM public.property_units u WHERE u.property_id = v_property_id) OR
       (SELECT count(DISTINCT value->>'id') FROM jsonb_array_elements(p_units)) <> jsonb_array_length(p_units) THEN
      RAISE EXCEPTION 'DELEGATION_INVENTORY_CHANGED';
    END IF;
    FOR expected IN SELECT value FROM jsonb_array_elements(p_units) LOOP
      SELECT * INTO unit FROM public.property_units u WHERE u.id = (expected->>'id')::uuid AND u.property_id = v_property_id;
      IF NOT FOUND OR to_jsonb(unit) IS DISTINCT FROM to_jsonb(jsonb_populate_record(NULL::public.property_units, expected)) THEN
        RAISE EXCEPTION 'DELEGATION_INVENTORY_CHANGED';
      END IF;
    END LOOP;
    IF (SELECT count(*) FROM public.property_units u WHERE u.id = ANY(p_selected) AND u.property_id = v_property_id AND u.operator_id IS NULL)
      <> cardinality(p_selected) THEN RAISE EXCEPTION 'DELEGATION_ASSIGNMENT_CHANGED'; END IF;
    stamp := clock_timestamp();
    UPDATE public.property_units SET operator_id = request.buyer_id, updated_at = stamp WHERE id = ANY(p_selected) AND property_units.property_id = v_property_id;
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> cardinality(p_selected) THEN RAISE EXCEPTION 'DELEGATION_ASSIGNMENT_CHANGED'; END IF;
    UPDATE public.deals SET unit_id = p_selected[1], status = 'accepted' WHERE id = request_id;
    IF cardinality(p_siblings) > 0 THEN
      FOR idx IN 1..cardinality(p_siblings) LOOP
        sibling := p_siblings[idx];
        INSERT INTO public.deals (id, property_id, buyer_id, broker_id, unit_id, status, pitch_message, expires_at, routing_snapshot, sender_anonymous)
        VALUES (sibling, v_property_id, request.buyer_id, request.broker_id, p_selected[idx + 1], 'accepted', request.pitch_message,
          request.expires_at, request.routing_snapshot, request.sender_anonymous);
        INSERT INTO public.deal_routing_recipients (deal_id, property_id, recipient_id, recipient_type, representation_id)
          SELECT sibling, r.property_id, r.recipient_id, r.recipient_type, r.representation_id FROM public.deal_routing_recipients r WHERE r.deal_id = request_id;
        INSERT INTO public.crm_activity_log (deal_id, property_id, activity_type, actor_id, metadata)
        VALUES (sibling, v_property_id, 'delegation_accepted', p_actor, jsonb_build_object('operatorId', request.buyer_id,
          'unitId', p_selected[idx + 1], 'sourceRequestId', request_id, 'attempt', p_attempt));
      END LOOP;
    END IF;
  END IF;
  INSERT INTO public.crm_activity_log (deal_id, property_id, activity_type, actor_id, metadata)
  VALUES (request_id, v_property_id, CASE WHEN p_action = 'accept' THEN 'delegation_accepted' ELSE 'delegation_declined' END, p_actor,
    jsonb_build_object('operatorId', request.buyer_id, 'unitIds', to_jsonb(p_selected), 'unitCount', cardinality(p_selected),
      'siblingDealIds', to_jsonb(p_siblings), 'attempt', p_attempt));
  RETURN jsonb_build_object('version', 1, 'action', p_action, 'propertyId', v_property_id, 'dealId', request_id,
    'attempt', p_attempt, 'operatorId', request.buyer_id, 'delegatedUnitIds', to_jsonb(p_selected), 'siblingDealIds', to_jsonb(p_siblings),
    'units', CASE WHEN p_action = 'accept' THEN (SELECT coalesce(jsonb_agg(to_jsonb(u) ORDER BY u.sort_order, u.id), '[]'::jsonb)
      FROM public.property_units u WHERE u.property_id = v_property_id) ELSE '[]'::jsonb END);
END;
$$;

REVOKE ALL ON FUNCTION public.begin_owner_publication(text, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_owner_publication(text, uuid, uuid, uuid)
  TO service_role;

REVOKE EXECUTE ON FUNCTION public.review_property_claim(uuid, uuid, text, timestamptz, text, text, text, timestamptz, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_property_claim(uuid, uuid, text, timestamptz, text, text, text, timestamptz, boolean)
  TO service_role;

REVOKE ALL ON FUNCTION public.apply_unit_delegation(text, uuid, uuid, jsonb, jsonb, jsonb, text, uuid[], uuid[], boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_unit_delegation(text, uuid, uuid, jsonb, jsonb, jsonb, text, uuid[], uuid[], boolean)
  TO service_role;

COMMIT;
