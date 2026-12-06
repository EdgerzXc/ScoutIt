"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Check, Sparkles, ExternalLink, Link2 } from "lucide-react";
import { SCOUTIT_SCHEMA_PROMPT } from "@/lib/ingestSchema";
import { publicMediaUrl } from "@/lib/publicMediaUrl.mjs";
import { saveSynthesis, updateMedia } from "./actions";

export default function IngestPanel({ property }) {
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [json, setJson] = useState("");
  const [synthesisNotice, setSynthesisNotice] = useState(null);
  const [savingMedia, setSavingMedia] = useState(false);
  const [mediaResult, setMediaResult] = useState(null);
  const [savedLink, setSavedLink] = useState(property.media_link);
  const [mediaInput, setMediaInput] = useState(property.media_link || "");
  const [synthesisHeld, setSynthesisHeld] = useState(false);
  const mediaFeedback = useRef(null);
  const synthesisFeedback = useRef(null);
  const reviewRequired = Boolean(property.publication_sync_state || property.publication_sync_attempt_id || synthesisHeld);
  const mediaHeld = reviewRequired || mediaResult?.retryable === false;
  const safeLink = publicMediaUrl(savedLink);

  useEffect(() => {
    const node = mediaFeedback.current;
    if (!mediaResult || !node) return;
    node.focus({preventScroll: true});
    const bounds = node.getBoundingClientRect();
    if (bounds.top < 0 || bounds.bottom > window.innerHeight - 48) node.scrollIntoView({block: "center"});
  }, [mediaResult]);

  useEffect(() => {
    const node = synthesisFeedback.current;
    if ((!error && !synthesisNotice) || !node) return;
    node.focus({preventScroll: true});
    const bounds = node.getBoundingClientRect();
    if (bounds.top < 0 || bounds.bottom > window.innerHeight - 48) node.scrollIntoView({block: "center"});
  }, [error, synthesisNotice]);

  async function copyPrompt() {
    // Prompt + a compact source block so staff paste ONE thing into Claude.
    const source = [
      `--- SOURCE PROPERTY (id ${property.id}) ---`,
      property.title ? `Current title: ${property.title}` : null,
      property.location ? `Current location: ${property.location}` : null,
      property.space_category ? `Current category: ${property.space_category}` : null,
      property.media_link ? `Media / Vault link: ${property.media_link}` : null,
      property.description ? `Existing notes: ${property.description}` : null,
      "",
      "Attach or paste the owner's PDF deck / brochure text below this line, then return the JSON.",
    ]
      .filter(Boolean)
      .join("\n");

    try {
      await navigator.clipboard.writeText(`${SCOUTIT_SCHEMA_PROMPT}\n\n${source}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't access the clipboard. Copy the prompt manually.");
    }
  }

  async function handleSynthesis(formData) {
    setSaving(true);
    setError(null);
    setSynthesisNotice(null);
    try {
      const result = await saveSynthesis(formData);
      if (result?.retryable === false) setSynthesisHeld(true);
      if (result?.success) {
        if (Object.hasOwn(result, "savedLink")) {
          setSavedLink(result.savedLink);
          setMediaInput(result.savedLink || "");
        }
        setJson("");
        setSynthesisNotice(["Draft saved for review.", ...result.warnings].join(" "));
      } else {
        setError(result?.error || "Could not apply the synthesis.");
      }
    } catch {
      setSynthesisHeld(true);
      setError("Could not confirm the draft update. Refresh the queue before retrying.");
    } finally {
      setSaving(false);
    }
  }

  async function handleMedia(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSavingMedia(true);
    setMediaResult(null);
    try {
      const result = await updateMedia(data);
      if (Object.hasOwn(result, "savedLink")) setSavedLink(result.savedLink);
      setMediaResult(result);
    } catch {
      setMediaResult({ error: "Could not confirm the media update. Reload the listing before retrying.", retryable: false });
    } finally {
      setSavingMedia(false);
    }
  }

  return (
    <div className="mt-4 space-y-4 pb-4">
      {/* Step 1: hand off to AI */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={copyPrompt}
          className="flex min-h-11 items-center gap-2 px-3 py-2 bg-black/50 hover:bg-white/5 border border-white/10 rounded-lg font-mono text-xs uppercase text-white/80 transition-colors"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? "Copied prompt + source" : "Copy schema prompt"}
        </button>
        {safeLink && (
          <a
            href={safeLink}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-11 items-center gap-2 px-3 py-2 bg-black/50 hover:bg-white/5 border border-white/10 rounded-lg font-mono text-xs uppercase text-white/80 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open media / Vault
          </a>
        )}
      </div>

      {/* Step 2: paste AI output back */}
      <form action={handleSynthesis} className="space-y-2">
        <input type="hidden" name="propertyId" value={property.id} />
        <textarea
          name="rawJson"
          value={json}
          disabled={saving || savingMedia || reviewRequired || mediaHeld}
          onChange={(e) => setJson(e.target.value)}
          rows={5}
          placeholder='Paste the AI JSON output here, e.g. { "title": "...", "space_category": "commercial", "price": 45000000, ... }'
          className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-base sm:text-xs text-white font-mono placeholder:text-white/70"
        />
        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={saving || savingMedia || reviewRequired || mediaHeld}
            className="flex min-h-11 items-center gap-2 px-3 py-2 bg-gold text-black rounded-lg font-mono text-xs uppercase hover:bg-gold-bright transition-colors disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {saving ? "Applying…" : "Apply synthesis"}
          </button>
          <span className="text-[12px] text-white/70">
            Maps fields onto the draft and marks it ready for review. Nothing publishes yet.
          </span>
        </div>
      </form>

      {/* Inline media / Vault link editor */}
      <form onSubmit={handleMedia} className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/5">
        <input type="hidden" name="propertyId" value={property.id} />
        <Link2 className="w-3.5 h-3.5 text-white/70 shrink-0" />
        <input
          name="media_link"
          aria-label={`Media link for ${property.title || "listing"}`}
          value={mediaInput}
          onChange={event => setMediaInput(event.target.value)}
          disabled={saving || savingMedia || mediaHeld}
          placeholder="Media / Spatial Vault URL"
          className="min-h-11 min-w-0 flex-1 bg-black/50 border border-white/10 rounded-lg px-3 py-1.5 text-base sm:text-sm text-white placeholder:text-white/70"
        />
        <button type="submit" disabled={saving || savingMedia || mediaHeld} className="min-h-11 px-3 py-1.5 font-mono text-xs uppercase text-white/80 hover:text-white border border-white/10 rounded-lg hover:bg-white/5 transition-colors whitespace-nowrap disabled:opacity-50">
          {savingMedia ? "Saving…" : mediaHeld ? "Review required" : "Save link"}
        </button>
      </form>

      {mediaResult && (
        <p ref={mediaFeedback} tabIndex={-1} role={mediaResult.error || !mediaResult.success ? "alert" : "status"}
          className={`text-sm ${mediaResult.error || mediaResult.warning ? "text-warn" : "text-ok"}`}>
          {mediaResult.error || mediaResult.warning || "Media link saved."}
        </p>
      )}
      {reviewRequired && !mediaResult && <p className="text-sm text-warn">This listing has an unresolved update. Staff review is required before changing its media.</p>}
      {synthesisNotice && <p ref={synthesisFeedback} tabIndex={-1} role="status" className="text-sm text-ok">{synthesisNotice}</p>}

      {error && (
        <div ref={synthesisFeedback} tabIndex={-1} role="alert" className="text-xs text-red-400 bg-red-400/10 border border-red-400/20 rounded-lg p-3">
          {error}
        </div>
      )}
      {(mediaResult?.success || mediaHeld) && <button type="button" onClick={() => window.location.reload()} className="block min-h-11 text-xs underline">Refresh queue</button>}
    </div>
  );
}
