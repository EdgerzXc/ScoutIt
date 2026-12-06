BEGIN;

ALTER TABLE public.property_claim_documents
  ADD COLUMN malware_scan_engine text,
  ADD COLUMN malware_scan_object_version text,
  ADD COLUMN malware_scan_lease uuid,
  ADD COLUMN malware_scan_available_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX claim_documents_scan_queue_idx
  ON public.property_claim_documents (malware_scan_available_at, id)
  WHERE malware_scan_status IN ('pending', 'scanning');

CREATE INDEX claim_documents_storage_path_idx ON public.property_claim_documents (private_storage_path);

UPDATE public.property_claim_documents SET malware_scan_status = 'pending', checksum = NULL
  WHERE malware_scan_status = 'clean' AND malware_scan_engine IS NULL;

CREATE TABLE public.claim_document_submission_marks (
  path_digest text PRIMARY KEY CHECK (path_digest ~ '^[0-9a-f]{64}$')
);
ALTER TABLE public.claim_document_submission_marks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.claim_document_submission_marks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.claim_document_submission_marks TO service_role;

INSERT INTO public.claim_document_submission_marks (path_digest)
  SELECT DISTINCT encode(sha256(convert_to(doc.private_storage_path, 'UTF8')), 'hex')
  FROM public.property_claim_documents doc JOIN public.property_claims claim ON claim.id = doc.claim_id
  WHERE claim.status <> 'draft';

CREATE POLICY "Claim evidence only through ScoutIt server"
  ON storage.objects AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING (bucket_id <> 'claim-documents') WITH CHECK (bucket_id <> 'claim-documents');

CREATE FUNCTION public.guard_fresh_claim_document()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage.objects obj
    JOIN storage.buckets bucket ON bucket.id = obj.bucket_id AND bucket.public IS FALSE
    JOIN public.property_claims claim ON claim.id = NEW.claim_id
    JOIN public.properties listing ON listing.id = claim.property_id
    WHERE obj.bucket_id = 'claim-documents' AND obj.name = NEW.private_storage_path
      AND obj.archived_at IS NULL AND obj.is_delete_marker IS NOT TRUE
      AND obj.created_at > now() - interval '24 hours'
      AND split_part(obj.name, '/', 1) = claim.claimant_user_id::text
      AND split_part(obj.name, '/', 2) IN (listing.id::text, listing.slug, listing.canonical_slug)
      AND array_length(string_to_array(obj.name, '/'), 1) = 3
  ) THEN
    RAISE EXCEPTION 'claim attachment is unavailable' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.property_claims WHERE id = NEW.claim_id AND status <> 'draft') THEN
    INSERT INTO public.claim_document_submission_marks (path_digest)
    VALUES (encode(sha256(convert_to(NEW.private_storage_path, 'UTF8')), 'hex')) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_guard_fresh_claim_document BEFORE INSERT ON public.property_claim_documents
  FOR EACH ROW EXECUTE FUNCTION public.guard_fresh_claim_document();

CREATE FUNCTION public.mark_submitted_claim_documents()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF OLD.status = 'draft' AND NEW.status = 'submitted' THEN
    INSERT INTO public.claim_document_submission_marks (path_digest)
    SELECT encode(sha256(convert_to(private_storage_path, 'UTF8')), 'hex')
    FROM public.property_claim_documents WHERE claim_id = NEW.id
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_mark_submitted_claim_documents AFTER UPDATE OF status ON public.property_claims
  FOR EACH ROW EXECUTE FUNCTION public.mark_submitted_claim_documents();

CREATE FUNCTION public.lease_claim_document_scans(p_batch integer)
RETURNS TABLE (document_id uuid, lease uuid, object_path text, declared_mime text, byte_count bigint,
  claimant_id uuid, property_id uuid, slug text, canonical_slug text)
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  WITH pending AS (
    SELECT doc.id, claim.claimant_user_id, listing.id AS property_id, listing.slug, listing.canonical_slug
    FROM public.property_claim_documents doc
    JOIN public.property_claims claim ON claim.id = doc.claim_id
    JOIN public.properties listing ON listing.id = claim.property_id
    WHERE doc.malware_scan_status IN ('pending', 'scanning') AND doc.malware_scan_available_at <= now()
      AND claim.status IN ('submitted', 'technical_review', 'needs_information', 'human_review', 'disputed')
    ORDER BY doc.malware_scan_available_at, doc.id LIMIT LEAST(GREATEST(COALESCE(p_batch, 1), 1), 5)
    FOR UPDATE OF doc SKIP LOCKED
  )
  UPDATE public.property_claim_documents doc
  SET malware_scan_status = 'scanning', malware_scan_lease = gen_random_uuid(),
    malware_scan_available_at = now() + interval '5 minutes'
  FROM pending
  WHERE doc.id = pending.id
  RETURNING doc.id, doc.malware_scan_lease, doc.private_storage_path, doc.mime_type,
    doc.file_size_bytes, pending.claimant_user_id, pending.property_id, pending.slug, pending.canonical_slug;
$$;

CREATE FUNCTION public.finish_claim_document_scan(
  p_document uuid, p_lease uuid, p_status text, p_checksum text, p_version text
)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('pending', 'blocked', 'clean') THEN RETURN false; END IF;
  IF p_status = 'clean' AND (p_checksum IS NULL OR p_checksum !~ '^[0-9a-f]{64}$' OR COALESCE(p_version, '') = '') THEN
    RETURN false;
  END IF;
  UPDATE public.property_claim_documents doc
  SET malware_scan_status = p_status, malware_scan_lease = NULL,
    malware_scan_available_at = now() + interval '15 minutes',
    checksum = CASE WHEN p_status = 'clean' THEN p_checksum END,
    malware_scan_engine = CASE WHEN p_status = 'clean' THEN 'clamd-local-v1' END,
    malware_scan_object_version = CASE WHEN p_status = 'clean' THEN p_version END
  WHERE doc.id = p_document AND doc.malware_scan_lease = p_lease AND doc.malware_scan_status = 'scanning'
    AND doc.malware_scan_available_at > now()
    AND (p_status <> 'clean' OR EXISTS (
      SELECT 1 FROM storage.objects obj JOIN storage.buckets bucket ON bucket.id = obj.bucket_id
      WHERE obj.bucket_id = 'claim-documents' AND bucket.public IS FALSE AND obj.name = doc.private_storage_path
        AND obj.version = p_version AND obj.archived_at IS NULL AND obj.is_delete_marker IS NOT TRUE
    ));
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.guard_verified_claim_document_decision()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'approved' AND NEW.decision_reason_code = 'documents_verified'
    AND ROW(OLD.status, OLD.decision_reason_code) IS DISTINCT FROM ROW(NEW.status, NEW.decision_reason_code)
    AND NOT EXISTS (
      SELECT 1 FROM public.property_claim_documents doc
      JOIN storage.objects obj ON obj.name = doc.private_storage_path AND obj.bucket_id = 'claim-documents'
      JOIN storage.buckets bucket ON bucket.id = obj.bucket_id AND bucket.public IS FALSE
      WHERE doc.claim_id = NEW.id AND doc.malware_scan_status = 'clean'
        AND doc.malware_scan_engine = 'clamd-local-v1' AND doc.checksum ~ '^[0-9a-f]{64}$'
        AND doc.malware_scan_object_version = obj.version AND obj.archived_at IS NULL AND obj.is_delete_marker IS NOT TRUE
        AND split_part(doc.private_storage_path,'/',1) = NEW.claimant_user_id::text
        AND split_part(doc.private_storage_path,'/',2) = NEW.property_id::text
        AND obj.metadata->>'mimetype' = doc.mime_type
        AND COALESCE(obj.metadata->>'size','') = doc.file_size_bytes::text
        AND doc.file_size_bytes BETWEEN 1 AND 4194304
    ) THEN
    RAISE EXCEPTION 'current verified claim evidence is required' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_guard_verified_claim_document_decision BEFORE UPDATE OF status, decision_reason_code
  ON public.property_claims FOR EACH ROW EXECUTE FUNCTION public.guard_verified_claim_document_decision();

CREATE FUNCTION public.submit_property_claim(
  p_claimant uuid, p_property uuid, p_relationship text, p_declaration text, p_documents jsonb DEFAULT '[]'
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_listing public.properties%ROWTYPE;
  v_existing public.property_claims%ROWTYPE;
  v_claim uuid;
  v_document jsonb;
  v_object storage.objects%ROWTYPE;
  v_filename text;
  v_mime text;
  v_bytes bigint;
  v_rows jsonb := '[]';
  v_paths text[] := ARRAY[]::text[];
BEGIN
  IF p_claimant IS NULL OR p_property IS NULL OR p_relationship IS NULL
    OR p_relationship NOT IN ('owner','property_manager','authorized_broker')
    OR p_declaration IS NULL OR p_declaration <> 'v1'
    OR p_documents IS NULL OR jsonb_typeof(p_documents) <> 'array' THEN
    RETURN jsonb_build_object('state','invalid');
  END IF;
  IF jsonb_array_length(p_documents) > 4 THEN RETURN jsonb_build_object('state','attachments_unavailable'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('scoutit.claim:' || p_property::text || ':' || p_claimant::text, 0));
  SELECT * INTO v_listing FROM public.properties WHERE id = p_property FOR SHARE;
  IF NOT FOUND OR v_listing.pipeline_status IS DISTINCT FROM 'approved' OR v_listing.owner_id = p_claimant::text
    OR v_listing.verified IS TRUE OR v_listing.lister_relationship = 'owner'
    OR v_listing.archived_at IS NOT NULL OR v_listing.withdrawn_at IS NOT NULL OR v_listing.permanently_removed_at IS NOT NULL
    OR COALESCE(v_listing.lifecycle_state IN ('archived','off_market','staff_suspended','suspended','permanently_removed','rejected','quarantined'),false)
    OR COALESCE(v_listing.moderation_status IN ('archived','off_market','staff_suspended','suspended','permanently_removed','rejected','quarantined'),false) THEN
    RETURN jsonb_build_object('state','unavailable');
  END IF;
  SELECT * INTO v_existing FROM public.property_claims WHERE property_id = p_property AND claimant_user_id = p_claimant
    AND status NOT IN ('rejected','withdrawn','closed') LIMIT 1 FOR UPDATE;
  IF FOUND THEN RETURN jsonb_build_object('state','exists','claimId',v_existing.id,'status',v_existing.status); END IF;
  IF v_listing.owner_id IS NOT NULL THEN
    IF to_regclass('public.owner_publication_attempts') IS NULL THEN RETURN jsonb_build_object('state','coordination_required'); END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('scoutit.publication:' || v_listing.owner_id,0));
    IF EXISTS (SELECT 1 FROM public.owner_publication_attempts WHERE owner_id = v_listing.owner_id
      AND (state <> 'checking' OR deadline_at > clock_timestamp())) THEN
      RETURN jsonb_build_object('state','publication_pending');
    END IF;
  END IF;
  FOR v_document IN SELECT value FROM jsonb_array_elements(p_documents) LOOP
    IF jsonb_typeof(v_document) <> 'object' OR COALESCE(v_document->>'documentType','') NOT IN
      ('title_deed','tct_cct_title','authority_to_sell','management_agreement','prc_license','gov_id','supporting_document')
      OR COALESCE(v_document->>'storagePath','') = ANY(v_paths)
      OR split_part(v_document->>'storagePath','/',1) IS DISTINCT FROM p_claimant::text
      OR split_part(v_document->>'storagePath','/',2) IS DISTINCT FROM p_property::text
      OR array_length(string_to_array(v_document->>'storagePath','/'),1) IS DISTINCT FROM 3
      OR COALESCE(v_document->>'storagePath','') LIKE '%..%' THEN
      RETURN jsonb_build_object('state','attachments_unavailable');
    END IF;
    IF split_part(v_document->>'storagePath','/',3) !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}_[a-z0-9._-]{1,180}\.(pdf|jpe?g|png|webp)$' THEN
      RETURN jsonb_build_object('state','attachments_unavailable');
    END IF;
    v_filename := substring(split_part(v_document->>'storagePath','/',3) FROM 38);
    v_mime := CASE lower(substring(v_filename FROM '\.([^.]+)$')) WHEN 'pdf' THEN 'application/pdf'
      WHEN 'jpg' THEN 'image/jpeg' WHEN 'jpeg' THEN 'image/jpeg' WHEN 'png' THEN 'image/png' WHEN 'webp' THEN 'image/webp' END;
    SELECT obj.* INTO v_object FROM storage.objects obj JOIN storage.buckets bucket ON bucket.id = obj.bucket_id
      WHERE obj.bucket_id = 'claim-documents' AND bucket.public IS FALSE AND obj.name = v_document->>'storagePath'
        AND obj.archived_at IS NULL AND obj.is_delete_marker IS NOT TRUE
        AND obj.created_at > now() - interval '24 hours' AND obj.created_at <= now() + interval '1 minute'
        AND COALESCE(obj.version,'') <> '' FOR SHARE OF obj;
    IF NOT FOUND OR v_mime IS NULL OR v_object.metadata->>'mimetype' IS DISTINCT FROM v_mime
      OR COALESCE(v_object.metadata->>'size','') !~ '^[0-9]{1,10}$' THEN
      RETURN jsonb_build_object('state','attachments_unavailable');
    END IF;
    v_bytes := (v_object.metadata->>'size')::bigint;
    IF v_bytes < 1 OR v_bytes > 4194304 THEN RETURN jsonb_build_object('state','attachments_unavailable'); END IF;
    v_paths := array_append(v_paths,v_object.name);
    v_rows := v_rows || jsonb_build_array(jsonb_build_object('document_type',v_document->>'documentType',
      'private_storage_path',v_object.name,'original_filename',v_filename,'mime_type',v_mime,'file_size_bytes',v_bytes));
  END LOOP;
  INSERT INTO public.property_claims(property_id,claimant_user_id,claimed_relationship,status,declaration_version)
    VALUES(p_property,p_claimant,p_relationship,'submitted',p_declaration) RETURNING id INTO v_claim;
  INSERT INTO public.property_claim_documents(claim_id,document_type,private_storage_path,original_filename,mime_type,file_size_bytes,malware_scan_status,ocr_status)
    SELECT v_claim,item->>'document_type',item->>'private_storage_path',item->>'original_filename',item->>'mime_type',
      (item->>'file_size_bytes')::bigint,'pending','pending' FROM jsonb_array_elements(v_rows) item;
  INSERT INTO public.property_claim_events(claim_id,actor_id,event_type,payload) VALUES
    (v_claim,p_claimant,'CLAIM_SUBMITTED',jsonb_build_object('relationship',p_relationship,'declaration_version',p_declaration,
      'property_lister_relationship',v_listing.lister_relationship,'documents_count',jsonb_array_length(v_rows))),
    (v_claim,p_claimant,'CLAIM_ROUTED_TO_STAFF_REVIEW',jsonb_build_object('reasonCode','standard_staff_review'));
  RETURN jsonb_build_object('state','submitted','claimId',v_claim,'status','submitted','ownerId',v_listing.owner_id,'title',v_listing.title);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_fresh_claim_document(), public.guard_verified_claim_document_decision(),
  public.mark_submitted_claim_documents(),
  public.lease_claim_document_scans(integer), public.finish_claim_document_scan(uuid, uuid, text, text, text),
  public.submit_property_claim(uuid,uuid,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lease_claim_document_scans(integer),
  public.finish_claim_document_scan(uuid, uuid, text, text, text), public.submit_property_claim(uuid,uuid,text,text,jsonb) TO service_role;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.property_claims,
  public.property_claim_documents, public.property_claim_events FROM anon, authenticated;
DO $$
DECLARE v_table text; v_column text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['property_claims','property_claim_documents','property_claim_events'] LOOP
    FOR v_column IN SELECT attname FROM pg_attribute WHERE attrelid = ('public.' || v_table)::regclass
      AND attnum > 0 AND NOT attisdropped LOOP
      EXECUTE format('REVOKE INSERT (%I), UPDATE (%I), REFERENCES (%I) ON public.%I FROM anon, authenticated',
        v_column,v_column,v_column,v_table);
    END LOOP;
  END LOOP;
END;
$$;
GRANT SELECT, INSERT, UPDATE ON public.property_claims, public.property_claim_documents,
  public.property_claim_events TO service_role;

COMMIT;
