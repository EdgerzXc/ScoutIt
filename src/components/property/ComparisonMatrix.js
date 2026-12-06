"use client";

import React from "react";
import Link from "next/link";
import { motion, MotionConfig } from "framer-motion";
import { isLiteMode } from "@/lib/liteMode";

export default function ComparisonMatrix({ properties, onClose }) {
  React.useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        onClose?.();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  if (!properties || properties.length === 0) return null;

  // A-146: framer drives inline styles per frame, which the Lite CSS
  // kill-switch cannot reach. MotionConfig hands the decision to the OS
  // setting — and to Lite, read once at mount (a mid-session toggle takes
  // effect on next open, same boundary as the canvas guards).
  return (
    <MotionConfig reducedMotion={isLiteMode() ? "always" : "user"}>
    <motion.div 
      className="matrix-overlay backdrop-blur-sm" 
      onClick={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
    >
      <motion.div 
        className="matrix-modal" 
        role="dialog"
        aria-modal="true"
        aria-label="Asset Comparison"
        onClick={(e) => e.stopPropagation()}
        initial={{ scale: 0.95, opacity: 0, y: 20 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.95, opacity: 0, y: 20 }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="matrix-header">
          <h2 className="matrix-title">Asset Comparison</h2>
          <button className="matrix-close" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="matrix-scroll-container">
          <div className="matrix-grid" style={{ gridTemplateColumns: `160px repeat(${properties.length}, minmax(260px, 1fr))` }}>
            
            {/* Visual Row */}
            <div className="matrix-cell row-header sticky-col">Property</div>
            {properties.map((p) => (
              <div key={p.id} className="matrix-cell">
                <div 
                  className="matrix-image" 
                  role={p.image ? "img" : undefined}
                  aria-label={p.image ? (p.title || "Compared property") : undefined}
                  style={{ backgroundImage: `url(${p.image || ''})` }}
                >
                  {!p.image && <span className="no-image">No Image</span>}
                </div>
                <h3 className="matrix-prop-title">{p.title}</h3>
                <Link href={`/property/${p.slug}`} className="matrix-link">View Full Briefing →</Link>
              </div>
            ))}

            {/* Price Band Row */}
            <div className="matrix-cell row-header sticky-col">Price Tier</div>
            {properties.map((p) => (
              <div key={p.id} className="matrix-cell data-cell highlight">
                {p.listed_price ? (typeof p.listed_price === "string" && isNaN(Number(p.listed_price)) ? p.listed_price : `₱${Number(p.listed_price).toLocaleString()}`) : "Upon Request"}
              </div>
            ))}

            {/* Category & Aesthetic */}
            <div className="matrix-cell row-header sticky-col">Classification</div>
            {properties.map((p) => (
              <div key={p.id} className="matrix-cell data-cell">
                <div className="flex flex-wrap gap-1.5">
                  <span className="spec-badge">{p.spaceCategory || "Asset"}</span>
                  {p.aestheticTag && <span className="spec-badge">{p.aestheticTag}</span>}
                </div>
              </div>
            ))}

            {/* Location & Transit */}
            <div className="matrix-cell row-header sticky-col">Micro-Location</div>
            {properties.map((p) => (
              <div key={p.id} className="matrix-cell data-cell">
                <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>{p.location || p.city || "Undisclosed"}</span>
                {p.city && <span style={{ fontSize: "0.75rem", color: "var(--text-muted)", marginTop: "2px" }}>{p.city} Metro Hub</span>}
              </div>
            ))}

            {/* Spatial Records / Vault Completeness */}
            <div className="matrix-cell row-header sticky-col">Spatial Records</div>
            {properties.map((p) => {
              const has3D = Boolean(p.luma3dMapUrl || p.matterportTourUrl || p.has_3d);
              const hasFloorPlan = Boolean(p.floor_sqm || p.floorPlans?.length);
              return (
                <div key={p.id} className="matrix-cell data-cell">
                  <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                    <span style={{ fontSize: "0.8rem", color: has3D ? "var(--accent)" : "var(--text-muted)" }}>
                      {has3D ? "✓ 3D Spatial Scan" : "○ Spatial Scan Pending"}
                    </span>
                    <span style={{ fontSize: "0.8rem", color: hasFloorPlan ? "var(--green)" : "var(--text-muted)" }}>
                      {hasFloorPlan ? "✓ Verified Floor Plan" : "○ Floor Plan Pending"}
                    </span>
                  </div>
                </div>
              );
            })}

            {/* Key Specs */}
            <div className="matrix-cell row-header sticky-col">Area & Capacity</div>
            {properties.map((p) => (
              <div key={p.id} className="matrix-cell data-cell">
                {p.floor_sqm ? `${p.floor_sqm} sqm` : "Specs on inquiry"}
                {p.beds > 0 && ` • ${p.beds} Bed`}
                {p.baths > 0 && ` • ${p.baths} Bath`}
                {p.seating_capacity && ` • ${p.seating_capacity} seats`}
              </div>
            ))}

            {/* ScoutIt Verdict */}
            <div className="matrix-cell row-header sticky-col">Space Intelligence</div>
            {properties.map((p) => (
              <div key={p.id} className="matrix-cell data-cell italic-hook">
                &quot;{p.hook || "Vetted dynamic listing brief."}&quot;
              </div>
            ))}

          </div>
        </div>
      </motion.div>

      <style jsx>{`
        .matrix-overlay {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background: var(--modal-scrim);
          backdrop-filter: blur(10px);
          z-index: 9999;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
          animation: fadeIn 0.3s ease-out;
        }

        .matrix-modal {
          background: var(--bg);
          border: 1px solid var(--accent-muted);
          border-radius: 8px;
          width: 100%;
          max-width: 1100px;
          max-height: 90vh;
          display: flex;
          flex-direction: column;
          box-shadow: var(--shadow-xl, 0 10px 40px rgba(var(--bg-rgb), 0.8));
          overflow: hidden;
        }

        .matrix-header {
          padding: 20px 24px;
          border-bottom: 1px solid var(--border-solid);
          display: flex;
          justify-content: space-between;
          align-items: center;
          background: var(--surface);
        }

        .matrix-title {
          font-family: var(--font-display, serif);
          color: var(--text-primary);
          font-size: 1.5rem;
          margin: 0;
        }

        .matrix-close {
          background: none;
          border: none;
          color: var(--text-muted);
          font-size: 1.2rem;
          cursor: pointer;
          transition: color 0.2s;
        }

        .matrix-close:hover {
          color: var(--accent-bright);
        }

        .matrix-scroll-container {
          overflow-x: auto;
          overflow-y: auto;
          padding: 20px;
        }

        .matrix-grid {
          display: grid;
          gap: 1px;
          background: var(--border);
          border: 1px solid var(--border);
          border-radius: 4px;
        }

        .matrix-cell {
          background: var(--surface);
          padding: 20px;
          display: flex;
          flex-direction: column;
        }

        .row-header {
          font-family: var(--font-mono, monospace);
          font-size: 0.75rem;
          text-transform: uppercase;
          letter-spacing: 0.1em;
          color: var(--text-muted);
          justify-content: center;
          background: var(--bg);
          border-right: 1px solid var(--border);
        }

        .sticky-col {
          position: sticky;
          left: 0;
          z-index: 10;
        }

        .matrix-image {
          width: 100%;
          height: 160px;
          background-size: cover;
          background-position: center;
          background-color: var(--surface2);
          border-radius: 4px;
          margin-bottom: 16px;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .no-image {
          font-family: var(--font-mono);
          font-size: 12px;
          text-transform: uppercase;
          color: var(--text-muted);
        }

        .matrix-prop-title {
          font-family: var(--font-display, serif);
          color: var(--text-primary);
          font-size: 1.2rem;
          margin-bottom: 12px;
          line-height: 1.3;
        }

        .matrix-link {
          font-family: var(--font-mono, monospace);
          font-size: 0.75rem;
          text-transform: uppercase;
          letter-spacing: 0.1em;
          color: var(--accent);
          text-decoration: none;
          transition: opacity 0.2s;
        }

        .matrix-link:hover {
          opacity: 0.7;
        }

        .data-cell {
          font-family: var(--font-body, sans-serif);
          font-size: 0.75rem;
          color: var(--text-secondary);
          justify-content: center;
        }

        .highlight {
          color: var(--text-primary);
          font-weight: 600;
          font-size: 1.1rem;
        }

        .spec-badge {
          display: inline-block;
          font-family: var(--font-mono, monospace);
          font-size: 0.75rem;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          background: var(--surface2);
          color: var(--text-secondary);
          padding: 4px 8px;
          border-radius: 4px;
          margin-right: 8px;
          margin-bottom: 8px;
        }

        .italic-hook {
          font-style: italic;
          color: var(--text-muted);
          line-height: 1.5;
        }

        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
      `}</style>
    </motion.div>
    </MotionConfig>
  );
}
