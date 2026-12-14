"use client";

import { useId, useLayoutEffect, useRef } from "react";
import Link from "next/link";
import { trapTabKey } from "@/components/ui/modalDialog";
import { parsePriceAmount } from "@/lib/directoryFilters";
import styles from "./ComparisonMatrix.module.css";

function areaAndCapacity(property) {
  const area = parsePriceAmount(property.floor_sqm);
  const seating = parsePriceAmount(property.seating_capacity);
  return [
    area > 0 && `${area.toLocaleString("en-PH")} m²`,
    property.beds > 0 && `${property.beds} bed`,
    property.baths > 0 && `${property.baths} bath`,
    seating > 0 && `${seating.toLocaleString("en-PH")} seats`,
  ].filter(Boolean).join(" · ");
}

const comparisonRows = [
  { label: "Classification", value: (property) => [property.spaceCategory, property.aestheticTag].filter(Boolean).join(" · ") },
  { label: "Tenure", value: (property) => property.tenure },
  { label: "Location", value: (property) => property.location || property.city },
  { label: "Area & capacity", value: areaAndCapacity },
  { label: "Listing summary", value: (property) => property.hook },
];

export default function ComparisonMatrix({ properties = [], onRemove, onClose }) {
  const dialogRef = useRef(null);
  const closeBtnRef = useRef(null);
  const previousFocusRef = useRef(null);
  const removeBtnRefs = useRef(new Map());
  const pendingFocusIndexRef = useRef(null);
  const titleId = useId();
  const hasComparison = properties.length >= 2;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      const target = previousFocusRef.current;
      if (target && target.isConnected) {
        requestAnimationFrame(() => target.focus());
      }
    };
  }, [hasComparison]);

  useLayoutEffect(() => {
    const idx = pendingFocusIndexRef.current;
    if (idx === null) return;
    pendingFocusIndexRef.current = null;
    if (!hasComparison) return;
    const clampedIdx = Math.min(idx, properties.length - 1);
    const targetId = properties[clampedIdx]?.id;
    const btn = (targetId && removeBtnRefs.current.get(targetId)) || closeBtnRef.current;
    btn?.focus?.();
  }, [properties, hasComparison]);

  if (!hasComparison) return null;

  const dismiss = () => {
    dialogRef.current?.close();
    onClose?.();
  };

  const handleRemove = (id, index) => {
    pendingFocusIndexRef.current = index;
    onRemove?.(id);
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      onClick={(event) => { if (event.currentTarget === event.target) dismiss(); }}
      onKeyDown={(event) => trapTabKey(event, event.currentTarget)}
    >
      <div className={styles.header}>
        <h2 id={titleId}>Asset Comparison</h2>
        <button ref={closeBtnRef} type="button" className={styles.close} onClick={dismiss} aria-label="Close comparison">✕</button>
      </div>

      <div className={styles.rail} role="region" aria-label="Scrollable property comparison" tabIndex={0}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col" className={styles.rowHeader}>Property</th>
              {properties.map((property, index) => {
                const slug = property.slug || property.id;
                const image = property.image || property.mediaLink;
                return (
                  <th key={property.id} scope="col" className={styles.property}>
                    {image && <div className={styles.image} aria-hidden="true" style={{ backgroundImage: `url("${image}")` }} />}
                    <h3>{property.title}</h3>
                    <div className={styles.propertyActions}>
                      {slug && (
                        <Link href={`/property/${encodeURIComponent(slug)}`} aria-label={`View full briefing for ${property.title}`}>
                          View Full Briefing <span aria-hidden="true">→</span>
                        </Link>
                      )}
                      {typeof onRemove === "function" && (
                        <button
                          ref={(el) => {
                            if (el) removeBtnRefs.current.set(property.id, el);
                            else removeBtnRefs.current.delete(property.id);
                          }}
                          type="button"
                          className={styles.removeBtn}
                          onClick={() => handleRemove(property.id, index)}
                          aria-label={`Remove ${property.title} from comparison`}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {comparisonRows.map(({ label, value }) => (
              <tr key={label}>
                <th scope="row" className={styles.rowHeader}>{label}</th>
                {properties.map((property) => <td key={property.id}>{value(property) || "-"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </dialog>
  );
}
