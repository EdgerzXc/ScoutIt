"use client";

/* eslint-disable jsx-a11y/alt-text, @next/next/no-img-element */

import Link from "next/link";
import { Camera, Image, ToggleLeft, ToggleRight } from "lucide-react";
import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";

export default function PhotographerPanel({ projects = [], userId, isAvailable, isOwnView = false }) {
  const [available, setAvailable] = useState(isAvailable ?? true);
  const [saving, setSaving] = useState(false);
  const [toggleError, setToggleError] = useState("");

  const isEmpty = !projects || projects.length === 0;

  // A-092: the optimistic toggle is reverted when the write fails — a failed
  // write must not leave the UI showing a state that never persisted.
  const toggleAvailability = async () => {
    if (!isOwnView) return;
    const next = !available;
    setToggleError("");
    setAvailable(next);
    setSaving(true);
    const { error } = await supabase
      .from("user_profiles")
      .update({ provider_availability: next, updated_at: new Date().toISOString() })
      .eq("id", userId);
    if (error) setAvailable(available);
    if (error) setToggleError("Could not update availability. Please try again.");
    setSaving(false);
  };

  return (
    <section style={panelStyle}>
      <div style={panelHeader}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Camera size={14} strokeWidth={1.5} style={{ color: "var(--accent)" }} />
          <span style={panelLabel}>Photographer</span>
        </div>
        {isOwnView && (
          <button
            type="button"
            onClick={toggleAvailability}
            disabled={saving}
            style={{ display: "flex", alignItems: "center", gap: 6, minHeight: 44, cursor: "pointer", background: "none", border: "none", padding: "0 4px" }}
            aria-label={available ? "Mark as unavailable" : "Mark as available"}
          >
            {available ? (
              <ToggleRight size={20} strokeWidth={1.5} style={{ color: "var(--accent)" }} />
            ) : (
              <ToggleLeft size={20} strokeWidth={1.5} color="var(--text-secondary)" />
            )}
            <span style={{ fontFamily: "var(--font-body)", fontSize: 12, color: available ? "var(--accent)" : "var(--text-secondary)", letterSpacing: "0.06em" }}>
              {available ? "Available" : "Unavailable"}
            </span>
          </button>
        )}
        {!isOwnView && (
          <span
            style={{
              fontFamily: "var(--font-body)",
              fontSize: 12,
              letterSpacing: "0.08em",
              color: available ? "var(--green)" : "var(--text-secondary)",
              textTransform: "uppercase",
              border: `1px solid ${available ? "var(--green-dim)" : "var(--border-subtle)"}`,
              padding: "2px 8px",
              borderRadius: 20,
            }}
          >
            {available ? "Available" : "Unavailable"}
          </span>
        )}
      </div>
      {toggleError && (
        <p role="alert" style={{ fontFamily: "var(--font-body)", fontSize: 12, color: "var(--red)", marginBottom: 12 }}>
          {toggleError}
        </p>
      )}

      {isEmpty ? (
        <div style={emptyState}>
          <p style={emptyText}>Add your first portfolio item to start showcasing your work.</p>
          <Link href="/dashboard" style={emptyCta}>Upload Work</Link>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <Image size={12} strokeWidth={1.5} color="var(--text-secondary)" aria-hidden="true" />
            <span style={{ fontFamily: "var(--font-body)", fontSize: 12, color: "var(--text-secondary)" }}>
              {projects.length} project{projects.length !== 1 ? "s" : ""}
            </span>
          </div>

          <div style={portfolioGrid}>
            {projects.slice(0, 6).map((p) => (
              <div key={p.id} style={portfolioCell}>
                {p.cover_image ? (
                  <img
                    src={p.cover_image}
                    alt={p.title || "Portfolio project cover"}
                    width={320}
                    height={240}
                    loading="lazy"
                    decoding="async"
                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                  />
                ) : (
                  <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <Camera size={16} strokeWidth={1.5} color="rgba(var(--text-primary-rgb),0.15)" />
                  </div>
                )}
                <div style={portfolioCellLabel}>{p.title}</div>
              </div>
            ))}
          </div>

          {projects.length > 6 && (
            <span style={{ fontFamily: "var(--font-body)", fontSize: 12, color: "var(--text-secondary)" }}>
              +{projects.length - 6} more projects
            </span>
          )}
        </div>
      )}
    </section>
  );
}

const panelStyle = {
  background: "linear-gradient(165deg, var(--surface2), var(--surface))",
  border: "1px solid rgba(var(--text-primary-rgb),0.08)",
  borderRadius: 6,
  padding: 24,
};

const panelHeader = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  marginBottom: 20,
};

const panelLabel = {
  fontFamily: "var(--font-body)",
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: "0.14em",
  textTransform: "uppercase",
  color: "var(--accent)",
};

const portfolioGrid = {
  display: "grid",
  gridTemplateColumns: "repeat(3, 1fr)",
  gap: 6,
};

const portfolioCell = {
  position: "relative",
  aspectRatio: "1 / 1",
  background: "var(--surface3)",
  border: "1px solid rgba(var(--text-primary-rgb), 0.05)",
  borderRadius: 3,
  overflow: "hidden",
};

const portfolioCellLabel = {
  position: "absolute",
  bottom: 0,
  left: 0,
  right: 0,
  padding: "4px 6px",
  background: "rgba(var(--bg-rgb), 0.7)",
  fontFamily: "var(--font-body)",
  fontSize: 12,
  color: "rgba(var(--text-primary-rgb), 0.7)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

const emptyState = {
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: 12,
  padding: "8px 0",
};

const emptyText = {
  fontFamily: "var(--font-body)",
  fontSize: 14,
  color: "var(--text-secondary)",
  fontStyle: "italic",
  lineHeight: 1.6,
};

const emptyCta = {
  fontFamily: "var(--font-body)",
  fontSize: 12,
  color: "var(--accent)",
  letterSpacing: "0.06em",
  textDecoration: "underline",
  textUnderlineOffset: 3,
  cursor: "pointer",
};
