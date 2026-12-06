BEGIN;

CREATE TABLE public.owner_publication_attempts (
  owner_id text PRIMARY KEY,
  attempt_id uuid NOT NULL UNIQUE,
  property_id uuid NOT NULL,
  swap_property_id uuid,
  state text NOT NULL CHECK (state IN ('checking', 'writing', 'reconciliation_required')),
  kind text NOT NULL DEFAULT 'owner' CHECK (kind IN ('owner', 'claim')),
  claim_id uuid,
  stage text,
  external_record_id text,
  external_slug text,
  swap_external_record_id text,
  deadline_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((kind = 'owner' AND claim_id IS NULL) OR (kind = 'claim' AND claim_id IS NOT NULL))
);
ALTER TABLE public.owner_publication_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.owner_publication_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.owner_publication_attempts TO service_role;

CREATE FUNCTION public.begin_owner_publication(
  p_owner text, p_attempt uuid, p_property uuid, p_swap uuid
) RETURNS text
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
  attempt public.owner_publication_attempts%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('scoutit.publication:' || p_owner, 0));
  IF NOT EXISTS (SELECT 1 FROM public.properties WHERE id = p_property AND owner_id = p_owner) THEN
    RETURN 'not_found';
  END IF;
  INSERT INTO public.owner_publication_attempts (owner_id, attempt_id, property_id, swap_property_id, state, deadline_at)
  VALUES (p_owner, p_attempt, p_property, p_swap, 'checking', clock_timestamp() + interval '2 minutes')
  ON CONFLICT (owner_id) DO UPDATE SET
    attempt_id = EXCLUDED.attempt_id, property_id = EXCLUDED.property_id,
    swap_property_id = EXCLUDED.swap_property_id, state = 'checking',
    deadline_at = EXCLUDED.deadline_at, updated_at = clock_timestamp()
  WHERE owner_publication_attempts.kind = 'owner' AND owner_publication_attempts.state = 'checking'
    AND owner_publication_attempts.deadline_at <= clock_timestamp();
  IF FOUND THEN RETURN 'reserved'; END IF;

  SELECT * INTO attempt FROM public.owner_publication_attempts WHERE owner_id = p_owner;
  IF attempt.state = 'reconciliation_required' OR
     (attempt.state = 'writing' AND attempt.deadline_at <= clock_timestamp()) THEN
    RETURN 'reconciliation_required';
  END IF;
  RETURN 'busy';
END;
$$;

CREATE FUNCTION public.update_owner_publication_attempt(
  p_owner text, p_attempt uuid, p_action text, p_stage text,
  p_record_id text, p_slug text, p_swap_record_id text
) RETURNS boolean
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF p_action = 'release' THEN
    DELETE FROM public.owner_publication_attempts WHERE owner_id = p_owner AND attempt_id = p_attempt
      AND kind = 'owner' AND state IN ('checking', 'writing');
    RETURN FOUND;
  END IF;

  UPDATE public.owner_publication_attempts
    SET state = CASE WHEN p_action = 'hold' THEN 'reconciliation_required' ELSE 'writing' END,
      stage = coalesce(p_stage, stage),
      external_record_id = coalesce(p_record_id, external_record_id),
      external_slug = coalesce(p_slug, external_slug),
      swap_external_record_id = coalesce(p_swap_record_id, swap_external_record_id),
      deadline_at = CASE WHEN p_action = 'start' THEN clock_timestamp() + interval '2 minutes' ELSE deadline_at END,
      updated_at = clock_timestamp()
    WHERE owner_id = p_owner AND attempt_id = p_attempt AND kind = 'owner' AND (
      (p_action = 'start' AND state = 'checking' AND deadline_at > clock_timestamp()) OR
      (p_action = 'checkpoint' AND state = 'writing' AND deadline_at > clock_timestamp()) OR
      (p_action = 'hold' AND state = 'writing')
    ) AND (p_action = 'hold' OR (
      EXISTS (SELECT 1 FROM public.properties p
        WHERE p.id = owner_publication_attempts.property_id AND p.owner_id = p_owner)
      AND (p_swap_record_id IS NULL OR EXISTS (
        SELECT 1 FROM public.properties p WHERE p.id = owner_publication_attempts.swap_property_id
          AND p.owner_id = p_owner AND p.publication_external_record_id = p_swap_record_id
      ))
    ));
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.begin_owner_publication(text, uuid, uuid, uuid),
  public.update_owner_publication_attempt(text, uuid, text, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_owner_publication(text, uuid, uuid, uuid),
  public.update_owner_publication_attempt(text, uuid, text, text, text, text, text)
  TO service_role;

COMMIT;
