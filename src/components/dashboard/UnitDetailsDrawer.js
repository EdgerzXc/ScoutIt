"use client";

import { useEffect, useState, useRef, useId, isValidElement, cloneElement } from "react";
import { createPortal } from "react-dom";
import { X, Plus, Trash2, Star } from "lucide-react";
import { useModalDialog } from "../ui/useModalDialog";
import { UNIT_TYPES, estimateCapacity } from "../../lib/unitMasterPage";
import { unitDetailPath } from "../../lib/propertyRoutes";
import { UNIT_CATEGORIES, LISTING_PURPOSES, UNIT_CATEGORY_LABELS } from "../../lib/unitCategory";
import UnitMasterPage from "../property/UnitMasterPage";

// Drill-in editor for one unit's Unit Master Page — the rich co-working fields
// (details) and the subdivision scenarios that power the "This space flexes"
// toggle. Opened from the inventory grid. The bulk grid stays for name/size/
// floor/photos at scale; this is where the depth lives (mirrors how
// LiveEditorWorkspace edits a whole property).
//
// Saving: every change calls onDetail/onScenarios, which route through the
// grid's updateUnit(..., shouldSave=true) → the page's 1s-debounced autosave.
// No explicit save button needed.

const newScenarioId = () => "sc_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

const inputCls =
  "w-full bg-surface-alt border border-surface-variant rounded px-3 py-2 text-base md:text-sm text-text-primary focus:outline-none focus:border-gold-accent transition";
const labelCls = "block text-[12px] font-label-caps tracking-widest uppercase text-text-secondary mb-1.5";

function Field({ label, hint, children }) {
  const autoId = useId();
  const isFormControl =
    isValidElement(children) &&
    (children.type === "input" || children.type === "select" || children.type === "textarea");
  const controlId = isFormControl ? (children.props?.id || autoId) : undefined;
  const boundChild = isFormControl && !children.props?.id
    ? cloneElement(children, { id: controlId })
    : children;
  return (
    <div>
      <label htmlFor={controlId} className={labelCls}>{label}</label>
      {boundChild}
      {hint && <p className="text-[12px] text-text-muted mt-1">{hint}</p>}
    </div>
  );
}

export default function UnitDetailsDrawer({ unit, propertyId, property, mode = "owner", onField, onDetail, onScenarios, onClose }) {
  const d = unit.details || {};
  const scenarios = Array.isArray(unit.subdivisionScenarios) ? unit.subdivisionScenarios : [];
  const isOperatorMode = mode === "operator";
  const drawerRef = useRef(null);
  useModalDialog(drawerRef, { active: true, onClose });

  const [inclusionsText, setInclusionsText] = useState(() =>
    Array.isArray(d.lease_inclusions) ? d.lease_inclusions.join("\n") : ""
  );
  useEffect(() => {
    setInclusionsText(
      Array.isArray(unit?.details?.lease_inclusions) ? unit.details.lease_inclusions.join("\n") : ""
    );
  }, [unit?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const capEstimate = estimateCapacity(unit.size);

  const addScenario = () => {
    onScenarios([
      ...scenarios,
      { id: newScenarioId(), label: "", cuts: "", sqm_each: "", capacity_each: "", price_each: "", recommended: false, floor_plan_2d_url: "" },
    ]);
  };
  const updateScenario = (id, key, value) => {
    onScenarios(scenarios.map((s) => (s.id === id ? { ...s, [key]: value } : s)));
  };
  const removeScenario = (id) => {
    onScenarios(scenarios.filter((s) => s.id !== id));
  };

  const drawerContent = (
    <div
      ref={drawerRef}
      role="dialog"
      aria-modal="true"
      aria-label={unit.name || "Unit Master Page"}
      className="fixed inset-0 z-[1100] bg-background flex flex-col md:grid md:grid-cols-[450px_1fr] overflow-hidden motion-safe:animate-[fadeIn_0.2s_ease-out]"
    >
      {/* Left side: Editor Form */}
      <div className="relative w-full h-full overflow-y-auto bg-background border-r border-surface-variant flex flex-col">
        <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 bg-background/95 backdrop-blur border-b border-surface-variant">
          <div>
            <div className="text-[12px] font-label-caps tracking-widest uppercase text-gold-accent">Unit Master Page</div>
            <h2 className="font-display-md text-lg text-on-surface break-words [overflow-wrap:anywhere] min-w-0">{unit.name || "Untitled Unit"}</h2>
          </div>
          <div className="flex items-center gap-3">
            {propertyId && unit.id && (
              <a 
                href={unitDetailPath(propertyId, unit.id)}
                target="_blank" 
                rel="noopener noreferrer" 
                className="min-h-11 inline-flex items-center px-3 py-1.5 rounded border border-surface-variant text-text-secondary hover:text-gold-accent hover:border-gold-accent text-[12px] font-label-caps uppercase tracking-widest transition"
              >
                Preview
              </a>
            )}
            <button type="button" onClick={onClose} className="min-h-11 min-w-11 inline-flex items-center justify-center rounded hover:bg-surface-alt text-text-muted hover:text-on-surface transition" aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="px-6 py-5 pb-[max(2rem,calc(1.5rem+env(safe-area-inset-bottom)))] flex flex-col gap-6">
          {/* Overview */}
          <section className="flex flex-col gap-4">
            <div className="text-[12px] font-label-caps tracking-widest uppercase text-text-secondary">The Space</div>
            <Field label="Base listed rate">
              <input className={inputCls} value={unit.price || d.price || ""} onChange={(e) => onField("price", e.target.value)} placeholder="e.g. ₱200,000 / mo or ₱1,500/sqm" />
            </Field>
            <Field label="Unit type">
              <select className={inputCls} value={d.unit_type || ""} onChange={(e) => onDetail("unit_type", e.target.value)}>
                <option value="">Select type…</option>
                {UNIT_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </Field>
            <Field
              label="Capacity (seats)"
              hint={capEstimate ? `Leave blank to auto-estimate ~${capEstimate} from size. Fill to override.` : "Add a unit size to auto-estimate, or set an explicit seat count."}
            >
              <input type="number" min="0" className={inputCls} value={d.capacity_seats ?? ""} onChange={(e) => onDetail("capacity_seats", e.target.value)} placeholder={capEstimate ? `~${capEstimate}` : "e.g. 40"} />
            </Field>
            <Field label="Differentiator" hint="Why this specific cut: corner suite, freight-lift access, private entrance…">
              <textarea rows={3} className={inputCls} value={d.differentiator || ""} onChange={(e) => onDetail("differentiator", e.target.value)} placeholder="Corner suite with uninterrupted skyline views and a private pantry." />
            </Field>
            <Field label="Fit-out status">
              <input className={inputCls} value={d.fit_out_status || ""} onChange={(e) => onDetail("fit_out_status", e.target.value)} placeholder="Warm shell / Fully fitted / Plug-and-play" />
            </Field>
            <Field label="Availability">
              <select className={inputCls} value={unit.availabilityStatus || d.availabilityStatus || "available"} onChange={(e) => onField("availabilityStatus", e.target.value)}>
                <option value="available">Available</option>
                <option value="occupied">Occupied</option>
                <option value="coming_soon">Coming Soon</option>
              </select>
            </Field>
            <Field label="Unit Commercial Category" hint="Specializes child-space discovery (e.g. Airbnb / STR in a residential condo tower).">
              <select
                className={inputCls}
                value={unit.unitCategory || unit.unit_category || ""}
                onChange={(e) => onField("unitCategory", e.target.value || null)}
              >
                <option value="">Standard (inherits parent building)</option>
                {UNIT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {UNIT_CATEGORY_LABELS[cat] || cat}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Listing Purpose">
              <select
                className={inputCls}
                value={unit.listingPurpose || unit.listing_purpose || ""}
                onChange={(e) => onField("listingPurpose", e.target.value || null)}
              >
                <option value="">Unspecified</option>
                {LISTING_PURPOSES.map((purp) => (
                  <option key={purp} value={purp}>
                    {purp === "short_stay" ? "Short Stay / Nightly" : purp.charAt(0).toUpperCase() + purp.slice(1)}
                  </option>
                ))}
              </select>
            </Field>
          </section>

          {/* Short-Term Rental & Host Controls (A-154 Pillar 2) */}
          {(unit.unitCategory || unit.unit_category) === "str" && (
            <section className="flex flex-col gap-4 pt-2 border-t border-surface-variant">
              <div className="text-[12px] font-label-caps tracking-widest uppercase text-gold-accent">Short-Term Rental & Stay Controls</div>
              <Field label="Nightly rate">
                <input className={inputCls} value={d.nightly_rate || ""} onChange={(e) => onDetail("nightly_rate", e.target.value)} placeholder="e.g. ₱3,500 / night" />
              </Field>
              <Field label="Weekend surge / rate">
                <input className={inputCls} value={d.weekend_rate || ""} onChange={(e) => onDetail("weekend_rate", e.target.value)} placeholder="e.g. ₱4,200 / night" />
              </Field>
              <Field label="Cleaning fee">
                <input className={inputCls} value={d.cleaning_fee || ""} onChange={(e) => onDetail("cleaning_fee", e.target.value)} placeholder="e.g. ₱850" />
              </Field>
              <Field label="Minimum stay (nights)">
                <input type="number" min="1" className={inputCls} value={d.min_stay || ""} onChange={(e) => onDetail("min_stay", e.target.value)} placeholder="e.g. 2" />
              </Field>
              <Field label="Check-in & check-out times">
                <div className="grid grid-cols-2 gap-2">
                  <input className={inputCls} value={d.check_in_time || ""} onChange={(e) => onDetail("check_in_time", e.target.value)} placeholder="Check-in (2:00 PM)" />
                  <input className={inputCls} value={d.check_out_time || ""} onChange={(e) => onDetail("check_out_time", e.target.value)} placeholder="Check-out (11:00 AM)" />
                </div>
              </Field>
              <Field label="Self check-in method">
                <input className={inputCls} value={d.self_check_in_method || ""} onChange={(e) => onDetail("self_check_in_method", e.target.value)} placeholder="Smart Lock / Keypad / Concierge Drop" />
              </Field>
              <Field label="WiFi speed (Mbps)">
                <input type="number" min="0" className={inputCls} value={d.wifi_speed || ""} onChange={(e) => onDetail("wifi_speed", e.target.value)} placeholder="e.g. 300" />
              </Field>
              <Field label="Direct booking link (optional)">
                <input className={inputCls} value={d.booking_link || ""} onChange={(e) => onDetail("booking_link", e.target.value)} placeholder="https://..." />
              </Field>
            </section>
          )}



          {/* Terms shown by the public Unit Master Page */}
          <section className="flex flex-col gap-4 pt-2 border-t border-surface-variant">
            <div className="text-[12px] font-label-caps tracking-widest uppercase text-text-secondary">Terms & Fit-Out</div>
            <Field label="Operating hours">
              <input className={inputCls} value={d.operating_hours || ""} onChange={(e) => onDetail("operating_hours", e.target.value)} placeholder="e.g. 24/7 access or Mon–Sat, 8 AM–8 PM" />
            </Field>
            <Field label="Minimum term">
              <input className={inputCls} value={d.min_term || ""} onChange={(e) => onDetail("min_term", e.target.value)} placeholder="e.g. 12 months" />
            </Field>
            <Field label="Deposit">
              <input className={inputCls} value={d.deposit || ""} onChange={(e) => onDetail("deposit", e.target.value)} placeholder="e.g. 2 months" />
            </Field>
            <Field label="Lease inclusions" hint="One inclusion per line. These appear as verified chips on the public unit page.">
              <textarea
                rows={4}
                className={inputCls}
                value={inclusionsText}
                onChange={(e) => setInclusionsText(e.target.value)}
                onBlur={() =>
                  onDetail(
                    "lease_inclusions",
                    inclusionsText
                      .split("\n")
                      .map((item) => item.trim())
                      .filter(Boolean)
                  )
                }
                placeholder={"Internet\nMeeting-room credits\nUtilities"}
              />
            </Field>
            <Field label="House rules">
              <textarea rows={4} className={inputCls} value={d.house_rules || ""} onChange={(e) => onDetail("house_rules", e.target.value)} placeholder="Access, visitor, signage, noise, and shared-space rules." />
            </Field>
          </section>

          {/* Floor plan & Vault */}
          <section className="flex flex-col gap-4 pt-2 border-t border-surface-variant">
            <div className="text-[12px] font-label-caps tracking-widest uppercase text-text-secondary">The Unit Vault</div>
            <Field label="2D floor plan URL" hint="Uploaded blueprint. Used as the base for 3D generation.">
              <input className={inputCls} value={d.floor_plan_2d_url || ""} onChange={(e) => onDetail("floor_plan_2d_url", e.target.value)} placeholder="https://…/floor-12.png" />
            </Field>
            <Field label="3D Spatial Data (Luma/Spline URL)" hint="The generated or custom 3D model link (Cluster+ only).">
              <input className={inputCls} value={d.floor_plan_3d_data || d.luma_url || ""} onChange={(e) => onDetail("floor_plan_3d_data", e.target.value)} placeholder="https://my.spline.design/..." />
            </Field>
            <Field label="Matterport URL" hint="A commissioned professional 3D scan link.">
              <input className={inputCls} value={d.matterport_url || ""} onChange={(e) => onDetail("matterport_url", e.target.value)} placeholder="https://my.matterport.com/show/?m=..." />
            </Field>
            <p className="text-[12px] text-text-muted -mt-1">
              3D conversion is generated on our side and shown gated behind Cluster+, with no Connect cost. A commissioned pro model is a separate paid ecosystem service.
            </p>
          </section>

          {/* Subdivision scenarios */}
          {!isOperatorMode && (
          <section className="flex flex-col gap-3 pt-2 border-t border-surface-variant">
            <div className="flex items-center justify-between">
              <div className="text-[12px] font-label-caps tracking-widest uppercase text-text-secondary">This space flexes: subdivision options</div>
            </div>
            <p className="text-[12px] text-text-muted -mt-1">
              Curate the real ways this space can be carved. Buyers pick from these on the unit page (they don&apos;t invent cuts). Add a &ldquo;Whole floor&rdquo;, &ldquo;Halves&rdquo;, &ldquo;Quarters&rdquo;, etc.
            </p>

            {scenarios.length === 0 && (
              <div className="text-xs text-text-muted italic bg-surface-alt border border-surface-variant rounded px-3 py-3">
                No configurations yet. This unit is offered as-is.
              </div>
            )}

            {scenarios.map((s) => {
              const scCap = estimateCapacity(s.sqm_each);
              return (
                <div key={s.id} className="bg-surface-alt border border-surface-variant rounded-lg p-3 flex flex-col gap-3">
                  <div className="flex items-center gap-2">
                    <input className={`${inputCls} flex-1`} aria-label="Layout name" value={s.label || ""} onChange={(e) => updateScenario(s.id, "label", e.target.value)} placeholder="Layout name (e.g. Quarters)" />
                    <button
                      type="button"
                      aria-pressed={Boolean(s.recommended)}
                      onClick={() => updateScenario(s.id, "recommended", !s.recommended)}
                      title="Mark recommended"
                      aria-label="Mark recommended"
                      className={`min-h-11 min-w-11 inline-flex items-center justify-center rounded border transition ${s.recommended ? "border-gold-accent text-gold-accent bg-gold-accent/10" : "border-surface-variant text-text-muted hover:text-gold-accent"}`}
                    >
                      <Star size={15} fill={s.recommended ? "currentColor" : "none"} />
                    </button>
                    <button type="button" onClick={() => removeScenario(s.id)} title="Remove" aria-label="Remove scenario" className="min-h-11 min-w-11 inline-flex items-center justify-center rounded border border-surface-variant text-text-muted hover:text-error hover:border-error transition">
                      <Trash2 size={15} />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input className={inputCls} aria-label="Number of cuts" value={s.cuts ?? ""} onChange={(e) => updateScenario(s.id, "cuts", e.target.value)} placeholder="# of cuts (e.g. 4)" />
                    <input className={inputCls} aria-label="Square meters per cut" value={s.sqm_each ?? ""} onChange={(e) => updateScenario(s.id, "sqm_each", e.target.value)} placeholder="sqm each (e.g. 500)" />
                    <input className={inputCls} aria-label="Seat capacity per cut" value={s.capacity_each ?? ""} onChange={(e) => updateScenario(s.id, "capacity_each", e.target.value)} placeholder={scCap ? `~${scCap} seats (auto)` : "seats each"} />
                    <input className={inputCls} aria-label="Rate per cut" value={s.price_each ?? ""} onChange={(e) => updateScenario(s.id, "price_each", e.target.value)} placeholder="rate each (e.g. ₱X/mo)" />
                  </div>
                  <input className={inputCls} aria-label="Layout floor plan URL" value={s.floor_plan_2d_url || ""} onChange={(e) => updateScenario(s.id, "floor_plan_2d_url", e.target.value)} placeholder="Floor plan URL for this layout (optional)" />
                </div>
              );
            })}

            <button type="button" onClick={addScenario} className="flex items-center justify-center gap-2 w-full min-h-11 py-2.5 rounded border border-dashed border-surface-variant text-text-secondary hover:border-gold-accent hover:text-gold-accent transition text-sm">
              <Plus size={15} /> Add a subdivision option
            </button>
          </section>
          )}
        </div>
      </div>

      {/* Right side: Live Preview */}
      <div className="hidden md:block relative w-full h-full overflow-y-auto bg-surface-alt custom-scrollbar">
        <UnitMasterPage 
          slug={propertyId} 
          unitId={unit.id} 
          previewProperty={property} 
          previewUnit={unit} 
        />
      </div>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(drawerContent, document.body) : drawerContent;
}
