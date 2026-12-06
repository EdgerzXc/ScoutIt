BEGIN;

CREATE FUNCTION public.apply_unit_delegation(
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
  SELECT * INTO account FROM public.owner_publication_attempts a WHERE a.owner_id = p_actor FOR UPDATE;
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

REVOKE ALL ON FUNCTION public.apply_unit_delegation(text, uuid, uuid, jsonb, jsonb, jsonb, text, uuid[], uuid[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_unit_delegation(text, uuid, uuid, jsonb, jsonb, jsonb, text, uuid[], uuid[], boolean) TO service_role;

COMMIT;
