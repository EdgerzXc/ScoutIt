"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { getSession } from "@/lib/authClient";
import BrokerDossierIdentity from "@/components/brokers/BrokerDossierIdentity";
import styles from "./BrokerDossierEditor.module.css";

const EMPTY_DRAFT = {
  portraitUrl: "", biography: "", firm: "", markets: [], categories: [],
  languages: [], serviceAreas: [], workingStyle: "", availability: "not_set",
  introMediaUrl: "",
};

const listValue = (value) => (value || []).join(", ");
const parseList = (value) => value.split(",").map((item) => item.trim()).filter(Boolean);

export default function BrokerDossierEditor() {
  const [identity, setIdentity] = useState(null);
  const [scoutItRecord, setScoutItRecord] = useState(null);
  const [credential, setCredential] = useState(null);
  const [record, setRecord] = useState(null);
  const [draft, setDraftState] = useState(EMPTY_DRAFT);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState("Loading private draft…");
  const [listText, setListText] = useState({
    markets: "",
    categories: "",
    languages: "",
    serviceAreas: "",
  });
  const tokenRef = useRef(null);
  const draftRef = useRef(EMPTY_DRAFT);

  const setDraft = useCallback((next) => {
    draftRef.current = next;
    setDraftState(next);
    setDirty(true);
  }, []);

  const loadDossier = useCallback(async () => {
    setLoadFailed(false);
    setSignedOut(false);
    setMessage("Loading private draft…");
    try {
      const { data: { session } } = await getSession();
      const token = session?.access_token;
      if (!token) {
        setSignedOut(true);
        setMessage("Sign in with the broker account linked to this dossier.");
        return;
      }
      tokenRef.current = token;
      const response = await fetch("/api/broker/dossier", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const body = await response.json().catch(() => ({}));
      if (body.identity) setIdentity(body.identity);
      if (body.record !== undefined || body.scoutItRecord) setScoutItRecord(body.scoutItRecord ?? null);
      if (body.credential !== undefined) setCredential(body.credential ?? null);
      if (!response.ok) {
        setStorageUnavailable(body.reason === "schema_unavailable");
        setLoadFailed(body.reason !== "schema_unavailable");
        setMessage(body.reason === "schema_unavailable"
          ? "Private draft storage awaits the owner-approved W-003 migration. Nothing can be saved or published yet."
          : body.error || "The broker editor is unavailable.");
        return;
      }
      const loadedDraft = body.record?.draft || EMPTY_DRAFT;
      draftRef.current = loadedDraft;
      setDraftState(loadedDraft);
      setListText({
        markets: listValue(loadedDraft.markets),
        categories: listValue(loadedDraft.categories),
        languages: listValue(loadedDraft.languages),
        serviceAreas: listValue(loadedDraft.serviceAreas),
      });
      setRecord(body.record);
      setDirty(false);
      setMessage(body.record?.revision ? "Draft loaded." : "Private draft ready.");
    } catch {
      setLoadFailed(true);
      setMessage("The broker editor could not load.");
    }
  }, []);

  useEffect(() => {
    void loadDossier();
  }, [loadDossier]);

  const saveDraft = useCallback(async () => {
    if (!tokenRef.current || !record || saving || storageUnavailable) return null;
    const payloadDraft = draftRef.current;
    setSaving(true);
    setMessage("Saving private draft…");
    try {
      const response = await fetch("/api/broker/dossier", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenRef.current}` },
        body: JSON.stringify({ expectedRevision: record.revision, draft: payloadDraft }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setMessage(response.status === 409 ? "This draft changed elsewhere. Reload before continuing." : body.error || "Draft save failed.");
        return null;
      }
      setRecord(body.record);
      const stillDirty = JSON.stringify(draftRef.current) !== JSON.stringify(payloadDraft);
      setDirty(stillDirty);
      setMessage(stillDirty ? "Saved; newer edits are waiting." : "All changes saved privately.");
      return body.record;
    } catch {
      setMessage("Could not save draft right now. Your changes stay on screen.");
      return null;
    } finally {
      setSaving(false);
    }
  }, [record, saving, storageUnavailable]);

  useEffect(() => {
    if (!dirty || !record || saving || storageUnavailable) return undefined;
    const timer = setTimeout(() => saveDraft(), 900);
    return () => clearTimeout(timer);
  }, [dirty, record, saveDraft, saving, storageUnavailable]);

  useEffect(() => {
    const protectDirtyState = (event) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protectDirtyState);
    return () => window.removeEventListener("beforeunload", protectDirtyState);
  }, [dirty]);

  const publish = async () => {
    if (!tokenRef.current || !record || dirty || saving || publishing) return;
    setPublishing(true);
    setMessage("Publishing confirmed narrative fields…");
    try {
      const response = await fetch("/api/broker/dossier", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenRef.current}` },
        body: JSON.stringify({ expectedRevision: record.revision }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setMessage(body.fields?.length
          ? `Publish blocked until CMS targets exist for: ${body.fields.join(", ")}. Your private draft is safe.`
          : body.error || "Publish failed.");
        return;
      }
      setRecord(body.record);
      setMessage(body.publicCachePending
        ? "Published, but the public refresh is unconfirmed. Check your dossier before sharing."
        : "Published. The public dossier cache was refreshed.");
    } catch {
      setMessage("Network error while publishing. Your saved draft is intact.");
    } finally {
      setPublishing(false);
    }
  };

  const previewIdentity = useMemo(() => identity ? {
    ...identity,
    image: draft.portraitUrl || identity.image,
    bio: draft.biography || identity.bio,
  } : null, [draft.biography, draft.portraitUrl, identity]);

  const field = (key, value) => setDraft({ ...draftRef.current, [key]: value });
  const fieldList = (key, rawValue) => {
    setListText((prev) => ({ ...prev, [key]: rawValue }));
    setDraft({ ...draftRef.current, [key]: parseList(rawValue) });
  };
  const disabled = !record || storageUnavailable;

  return (
    <main className={styles.workspace}>
      <section className={styles.editor} aria-labelledby="broker-editor-title">
        <nav className={styles.breadcrumbs} aria-label="Breadcrumb">
          <Link href="/layer/crust" className={styles.breadcrumbLink}>
            Layer 04 · The Crust
          </Link>
          <span className={styles.breadcrumbSep}>/</span>
          <Link href="/brokers" className={styles.breadcrumbLink}>
            Broker Roster
          </Link>
          <span className={styles.breadcrumbSep}>/</span>
          <span className={styles.breadcrumbCurrent}>Private Dossier</span>
        </nav>
        <span className={styles.eyebrow}>Broker dossier · private draft</span>
        <h1 id="broker-editor-title">Shape the facts. ScoutIt keeps the composition.</h1>
        <p className={styles.intro}>Narrative fields are broker-declared. Credentials, properties, recommendations, metrics, badges, typography, and layout remain read-only.</p>
        <p className={styles.status} role={loadFailed ? "alert" : undefined} aria-live="polite">{message}</p>
        {signedOut && (
          <div className={styles.actions}>
            <Link href="/login?next=/brokers/portal" className={styles.publish}>
              Sign in as Broker
            </Link>
          </div>
        )}
        {loadFailed && (
          <div className={styles.actions}>
            <button type="button" onClick={loadDossier}>Retry</button>
          </div>
        )}

        <p className={styles.groupLabel}>Publishes to your public dossier</p>
        <label>Portrait URL<input disabled={disabled} value={draft.portraitUrl} onChange={(event) => field("portraitUrl", event.target.value)} placeholder="https://…" /></label>
        <label>Biography<textarea disabled={disabled} maxLength={1200} value={draft.biography} onChange={(event) => field("biography", event.target.value)} /></label>
        <p className={styles.groupLabel}>
          Saved privately &middot; no public home yet
          <span className={styles.groupNote}>
            ScoutIt&rsquo;s public CMS has no field for these, so they are stored against your
            draft and are not published. Publishing is blocked while any of them is filled in.
          </span>
        </p>
        <label>Firm<input disabled={disabled} maxLength={120} value={draft.firm} onChange={(event) => field("firm", event.target.value)} /></label>
        <label>Markets<input disabled={disabled} value={listText.markets} onChange={(event) => fieldList("markets", event.target.value)} placeholder="Metro Manila, Cebu" /></label>
        <label>Categories<input disabled={disabled} value={listText.categories} onChange={(event) => fieldList("categories", event.target.value)} placeholder="Office, Retail" /></label>
        <label>Languages<input disabled={disabled} value={listText.languages} onChange={(event) => fieldList("languages", event.target.value)} /></label>
        <label>Service areas<input disabled={disabled} value={listText.serviceAreas} onChange={(event) => fieldList("serviceAreas", event.target.value)} /></label>
        <label>Working style<textarea disabled={disabled} maxLength={600} value={draft.workingStyle} onChange={(event) => field("workingStyle", event.target.value)} /></label>
        <label>Availability<select disabled={disabled} value={draft.availability} onChange={(event) => field("availability", event.target.value)}><option value="not_set">Not stated</option><option value="available">Available</option><option value="limited">Limited availability</option><option value="unavailable">Unavailable</option></select></label>
        <label>Intro media URL<input disabled={disabled} value={draft.introMediaUrl} onChange={(event) => field("introMediaUrl", event.target.value)} placeholder="https://…" /></label>

        <div className={styles.actions}>
          <button type="button" onClick={saveDraft} disabled={disabled || !dirty || saving}>{saving ? "Saving…" : "Save now"}</button>
          <button type="button" className={styles.publish} onClick={publish} disabled={disabled || dirty || saving || publishing}>{publishing ? "Publishing…" : "Publish saved draft"}</button>
        </div>
        <p className={styles.boundary}>Only the portrait and biography have a confirmed public field today. The fields below them autosave privately and fail closed at publish until the CMS schema is extended.</p>
      </section>

      <section className={styles.preview} aria-label="Exact public dossier preview">
        <span className={styles.eyebrow}>Exact public composition</span>
        {previewIdentity ? <BrokerDossierIdentity headingAs="h2" identity={previewIdentity} record={scoutItRecord} credential={credential} /> : <p className={styles.previewEmpty}>Public identity preview is unavailable.</p>}
      </section>
    </main>
  );
}
