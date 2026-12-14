"use client";

import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import maplibregl from "@/lib/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import MapCreditControl from "@/components/maps/MapCreditControl";
import { computeSpatialIntel, computeContinuityScore } from "@/lib/spatialIntel";
import { useReach } from "@/components/maps/useReach";
import "@/components/maps/spatial-canvas.css";
import { commandLens } from "@/components/maps/lenses/command";
import { locationLens } from "@/components/maps/lenses/location";
import { floodLens } from "@/components/maps/lenses/flood";
import { transitLens } from "@/components/maps/lenses/transit";
import { isWebglSupported } from "@/lib/webglCheck";
import MapFallback2D from "@/components/ui/MapFallback2D";
import { resolveVectorBasemap } from "@/components/maps/basemapVector";
import { useModalDialog } from "@/components/ui/useModalDialog";

// Registry of available lenses
const LENS_LABELS = {
  command: "Command",
  location: "Tactical",
  flood: "Flood",
  transit: "Transit",
};

const LENS_REGISTRY = {
  command: commandLens,
  location: locationLens,
  flood: floodLens,
  transit: transitLens,
};

const PITCH_STEP_DEGREES = 15;

/**
 * Tilt buttons, because on touch there is no gesture left to do it with.
 *
 * `cooperativeGestures` below is what keeps one finger scrolling the page
 * instead of dragging the map — without it the map swallows the scroll and
 * traps the reader. But MapLibre coupled that setting to something unrelated:
 * `TwoFingersTouchPitchHandler` refuses to pitch at all unless THREE fingers
 * are down whenever cooperative gestures are enabled. So `touchPitch: true`
 * was honest and still did nothing, and the up/down angle — the half of
 * "look around" that makes a 3D city read as 3D — had no gesture on a phone.
 *
 * Two-finger twist still rotates (that handler has no such rule), so the
 * compass half of exploring works. This supplies the other half as one tap,
 * which is also the half a thumb is worst at expressing as a gesture.
 */
class TiltControl {
  onAdd(map) {
    this._map = map;
    const container = document.createElement("div");
    // Laid out as a row, not a column: stacked, two more 44px buttons would add
    // 88px to a control tower that already runs half the height of the map on a
    // phone. Side by side they cost 44px once.
    container.className = "maplibregl-ctrl maplibregl-ctrl-group scc-tilt-group";
    container.appendChild(this._makeButton("Tilt the view up", "▲", PITCH_STEP_DEGREES));
    container.appendChild(this._makeButton("Tilt the view down", "▼", -PITCH_STEP_DEGREES));
    this._container = container;
    return container;
  }

  _makeButton(label, glyph, delta) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "scc-tilt-btn";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.textContent = glyph;
    button.addEventListener("click", () => this._nudge(delta));
    return button;
  }

  _nudge(delta) {
    const map = this._map;
    if (!map) return;
    const clamped = Math.min(
      map.getMaxPitch(),
      Math.max(map.getMinPitch(), map.getPitch() + delta)
    );
    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    map.easeTo({ pitch: clamped, duration: reduceMotion ? 0 : 250 });
  }

  onRemove() {
    this._container?.parentNode?.removeChild(this._container);
    this._map = null;
  }
}

export default function SpatialCanvas({
  lat = 14.5547,
  lng = 121.0244,
  propertyTitle = "ScoutIt Property",
  initialLens = "command",
  availableLenses = ["command", "location", "flood", "transit"],
  onLensChange,
  showHud = true,
  height = "clamp(420px, 70vh, 750px)",
  className = "",
  style = {},
  vicinityData = [],
  lifestylePois = [],
  nearbyListings = [],
  routeDestination = "",
  routeDestCoords = null,
  routeLabel = "",
}) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markerRef = useRef(null);
  const mapLoadedRef = useRef(false);
  const activeLensRef = useRef(initialLens);
  const firstLabelLayerIdRef = useRef(null);

  // Parse numerical coordinates safely
  const targetLat = typeof lat === "number" && Number.isFinite(lat) ? lat : 14.5547;
  const targetLng = typeof lng === "number" && Number.isFinite(lng) ? lng : 121.0244;

  const [activeLensId, setActiveLensId] = useState(initialLens);
  const [activeSubLayer, setActiveSubLayer] = useState("all");
  // Mirrored into a ref so the reach effect can read the current group without
  // taking activeSubLayer as a dependency, which would re-run it on every
  // toggle and re-filter layers that have not changed.
  const activeSubLayerRef = useRef("all");
  const [visualMode, setVisualMode] = useState("DEFAULT"); // DEFAULT | FLIR | CRT
  const [spatialIntel, setSpatialIntel] = useState(null);
  const [hudExpanded, setHudExpanded] = useState(true);
  const [dossierData, setDossierData] = useState(null);
  const [showDossierModal, setShowDossierModal] = useState(false);
  const dossierDialogRef = useRef(null);
  const closeDossierModal = useCallback(() => setShowDossierModal(false), []);
  useModalDialog(dossierDialogRef, {
    active: Boolean(showDossierModal && dossierData),
    onClose: closeDossierModal,
  });
  const [showEntityGraph, setShowEntityGraph] = useState(false);
  const [aiQuery, setAiQuery] = useState("");
  const [aiFilterStatus, setAiFilterStatus] = useState("");
  const [recentQuakes, setRecentQuakes] = useState([]);
  const [fireCount, setFireCount] = useState(0);
  const [webglSupported, setWebglSupported] = useState(true);

  // Shared Reach isochrone data (spine)
  // `reach` is the isochrone when Mapbox supplies one and a true-distance
  // circle when it does not. Everything downstream — the ring rendering and the
  // POI clipping — uses `reach`, never the raw isochrone, so the spine is never
  // absent. `reachIsFallback` is what the UI must use to avoid claiming minutes
  // it cannot measure.
  const {
    reach: isochrone,
    reachIsFallback,
    contours,
    loading: reachLoading,
  } = useReach(targetLat, targetLng);

  // Says what the ring is. A travel-time shape and a distance circle look
  // similar and mean different things, and claiming minutes we did not measure
  // is the exact failure the pixel rings were removed for.
  const reachShapeLabel = useMemo(() => {
    if (reachLoading) return null;
    if (!isochrone?.features?.length) return null;
    if (reachIsFallback) return isochrone.features[0]?.properties?.label || "Distance radius";
    // Name every band rather than only the widest. There are two rings on the
    // map and they are different kinds of thing — a walk and a drive — so a
    // single "10 min reach" would describe the outer ring while the places on
    // the map follow the inner one.
    const labels = (contours || []).map((c) => c.label).filter(Boolean);
    return labels.length ? labels.join(" · ") : "Travel-time reach";
  }, [reachLoading, isochrone, reachIsFallback, contours]);

  // Compute telemetry metrics on mount / coordinate update
  useEffect(() => {
    if (targetLat && targetLng) {
      const intel = computeSpatialIntel(targetLat, targetLng);
      setSpatialIntel(intel);
      setDossierData({ lat: targetLat, lng: targetLng, intel });
    }
  }, [targetLat, targetLng]);

  // Read design tokens from documentElement (never body) to guarantee dark mode
  const getDesignTokens = useCallback(() => {
    if (typeof window === "undefined") {
      return {
        INK_SURFACE: "#121212",
        GOLD_MUTED: "#6E531A",
        GOLD: "#E8AE3C",
        GOLD_BRIGHT: "#F7C64E",
        PAPER_WHITE: "#f0ede8",
        VOID_BLACK: "#0e0e0e",
      };
    }
    const rootStyle = getComputedStyle(document.documentElement);
    const token = (name, fallback) => (rootStyle.getPropertyValue(name) || "").trim() || fallback;
    return {
      INK_SURFACE: token("--surface", "#121212"),
      GOLD_MUTED: token("--accent-muted", "#6E531A"),
      GOLD: token("--accent", "#E8AE3C"),
      GOLD_BRIGHT: token("--accent-bright", "#F7C64E"),
      PAPER_WHITE: token("--text-primary", "#f0ede8"),
      VOID_BLACK: token("--bg-root", "#0e0e0e"),
    };
  }, []);

  // Update massing visibility depending on current lens requirement
  const updateMassingVisibility = useCallback((map, isMassingEnabled) => {
    if (!map || !mapLoadedRef.current) return;
    try {
      if (map.getLayer("buildings-3d")) {
        map.setLayoutProperty("buildings-3d", "visibility", isMassingEnabled ? "visible" : "none");
      }
      if (map.getLayer("star-building-core")) {
        map.setLayoutProperty("star-building-core", "visibility", isMassingEnabled ? "visible" : "none");
      }
      if (map.getLayer("star-building-bloom")) {
        map.setLayoutProperty("star-building-bloom", "visibility", isMassingEnabled ? "visible" : "none");
      }
    } catch (err) {}
  }, []);

  // Initialize MapLibre GL Map (single WebGL context for the spine)
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    if (!isWebglSupported()) {
      setWebglSupported(false);
      return;
    }

    const isMobile = typeof window !== "undefined" && window.innerWidth < 768;

    let map;
    try {
      map = new maplibregl.Map({
        // CVE-2026-85061 sink: MapCreditControl draws the credit instead.
        attributionControl: false,
        container: mapContainerRef.current,
        style: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
        center: [targetLng, targetLat],
        zoom: 13.6,
        pitch: isMobile ? 20 : 25,
        // Full tilt on touch too: a shallow cap makes "look around" feel
        // like the map is refusing rather than responding.
        maxPitch: 60,
        minPitch: 0,
        // Two fingers orbit and tilt the city — the whole point of building it
        // in 3D. MapLibre already requires a deliberate 25px twist before
        // rotation engages, so this is not hair-trigger; what made it feel
        // unpredictable before was that there was no way back once the view was
        // crooked. The compass below is that way back.
        dragRotate: true,
        pitchWithRotate: true,
        touchPitch: true,
        touchZoomRotate: true,
        // One finger scrolls the page, two move the map. Without this the map
        // swallows the page scroll and the reader is trapped in it.
        cooperativeGestures: true,
      });
    } catch (err) {
      console.warn("MapLibre GL initialization error:", err);
      setWebglSupported(false);
      return;
    }

    mapInstanceRef.current = map;

    // Read-only readiness signal for the render gate; never expose the map
    // instance. A mounted canvas alone can still be a completely blank map.
    const container = map.getContainer();
    container.dataset.mapStyleLoaded = "false";
    const recordStyleCompletion = () => {
      if (map.isStyleLoaded()) container.dataset.mapStyleLoaded = "true";
    };
    map.on("load", recordStyleCompletion);
    map.on("idle", recordStyleCompletion);

    try {
      // The compass is the escape hatch that makes free rotation safe to offer:
      // it points north, one tap returns the view to it, and visualizePitch
      // tilts the needle so the current angle is legible rather than something
      // you have to infer from the buildings. Shown on touch as well — that is
      // exactly where an accidental twist is most likely and hardest to undo.
      map.addControl(
        new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }),
        "top-right"
      );
      // Sits directly under the compass: together they are the whole camera —
      // the compass says which way you are facing and puts it back, these say
      // how steeply you are looking down.
      map.addControl(new TiltControl(), "top-right");
      map.addControl(new MapCreditControl(), "bottom-right");
    } catch (err) {}

    // ── THIS HANDLER USED TO SWALLOW EVERYTHING ──────────────────────────
    // It read:
    //
    //   map.on("error", (e) => {
    //     if (e?.error?.message?.includes("tile") || e?.error?.status === 0) return;
    //   });
    //
    // The early return was the whole body. Every other error — a style that
    // will not load, a bad source, a failed sprite — hit the end of the
    // function and vanished. Worse, registering ANY error handler replaces
    // MapLibre's own default, which logs to the console. So attaching this
    // made the map quieter than having no handler at all.
    //
    // That cost real time on 2026-09-10: a maplibre-gl 6.x evaluation spent an
    // afternoon on "the map fails with no error in the console". There was an
    // error. Nothing was printing it.
    //
    // The tile/status-0 filter is kept and is worth keeping: a map that pans
    // past the edge of coverage emits a stream of harmless per-tile 404s and
    // aborted requests, and logging those buries anything real. Everything
    // else is now reported.
    map.on("error", (e) => {
      const message = e?.error?.message || "";
      const isTileNoise = message.includes("tile") || e?.error?.status === 0;
      if (isTileNoise) return;
      console.error(
        "[SpatialCanvas] MapLibre error:",
        message || e?.error || "unknown error",
        { status: e?.error?.status, sourceId: e?.sourceId },
      );
    });

    map.on("contextmenu", (e) => {
      try {
        e.preventDefault();
        const clickedIntel = computeSpatialIntel(e.lngLat.lat, e.lngLat.lng);
        setDossierData({ lat: e.lngLat.lat, lng: e.lngLat.lng, intel: clickedIntel });
        setShowDossierModal(true);
      } catch (err) {}
    });

    map.on("load", () => {
      mapLoadedRef.current = true;

      // The expanded HUD covers most of the map it is annotating whenever the
      // frame is small — short on a laptop, or narrow on a phone, where the
      // panel is 340px wide against a 384px map. Start collapsed there and let
      // the reader open it, rather than making them close it before they can
      // see anything.
      const frameHeight = mapContainerRef.current?.clientHeight || 0;
      const narrow = typeof window !== "undefined" && window.innerWidth < 700;
      if (narrow || (frameHeight && frameHeight < 420)) setHudExpanded(false);
      const tokens = getDesignTokens();

      // The basemap's own labels — street and place names — were drawn for a
      // flat map. Once buildings are extruded in gold, a street name crossing a
      // tower has to survive on --accent, where even pure white measures 1.99:1.
      // Widening their halo gives each one its own dark backing, the same fix
      // applied to the POI labels. Only the halo is touched; CARTO's type,
      // colour and placement are left alone.
      // Restricted to the label families that are light-on-dark and actually
      // cross the massing. Applying it to every symbol layer also hit ones
      // CARTO draws in dark type — house numbers and the like — where a dark
      // halo erases them instead of rescuing them.
      const vectorBasemap = resolveVectorBasemap(map);
      const HALO_SOURCE_LAYERS = vectorBasemap?.haloSourceLayers || new Set(["transportation_name", "place", "water_name"]);
      try {
        for (const layer of map.getStyle().layers) {
          if (layer.type !== "symbol" || !layer.layout?.["text-field"]) continue;
          if (!HALO_SOURCE_LAYERS.has(layer["source-layer"])) continue;
          map.setPaintProperty(layer.id, "text-halo-color", "#0e0e0e");
          map.setPaintProperty(layer.id, "text-halo-width", 1.8);
          map.setPaintProperty(layer.id, "text-halo-blur", 0.5);
        }
      } catch (err) {}

      // Find first symbol layer so 3D massing and ground fills sit below text labels
      const firstLabel = map.getStyle().layers.find((l) => l.type === "symbol");
      const firstLabelId = firstLabel?.id;
      firstLabelLayerIdRef.current = firstLabelId;

      // ── Directional Lighting for 3D realism ──────────────────────────────────
      try {
        map.setLight({
          anchor: "viewport",
          position: [1.4, 210, 30],
          color: tokens.PAPER_WHITE,
          intensity: 0.4,
        });
      } catch (err) {}

      // ── 3D Building Massing (Spine) ──────────────────────────────────────────
      const reduceMotion =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      const baseHeightExpr = vectorBasemap?.heightExpr || ["coalesce", ["get", "height"], ["get", "render_height"], 6];
      const baseMinHeightExpr = vectorBasemap?.minHeightExpr || ["coalesce", ["get", "min_height"], ["get", "render_min_height"], 0];
      const massHeight = reduceMotion
        ? baseHeightExpr
        : ["interpolate", ["linear"], ["zoom"], 13, 0, 15.2, baseHeightExpr];

      if (vectorBasemap?.sourceId) {
        map.addLayer(
          {
            id: "buildings-3d",
            type: "fill-extrusion",
            source: vectorBasemap.sourceId,
            "source-layer": vectorBasemap.buildingLayer,
            minzoom: 13,
            filter: ["!=", ["get", "hide_3d"], true],
            paint: {
              "fill-extrusion-color": [
                "interpolate",
                ["linear"],
                baseHeightExpr,
                0,
                tokens.INK_SURFACE,
                55,
                tokens.GOLD_MUTED,
                110,
                tokens.GOLD,
              ],
              "fill-extrusion-height": massHeight,
              "fill-extrusion-base": baseMinHeightExpr,
              "fill-extrusion-opacity": 0.95,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          firstLabelId
        );
      }

      // ── The Star Property (Glow + Outline + Extruded Core) ───────────────────
      map.addSource("star-building", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });

      map.addSource("star-glow", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });

      map.addLayer(
        {
          id: "star-glow",
          type: "circle",
          source: "star-glow",
          paint: {
            "circle-color": tokens.GOLD_BRIGHT,
            "circle-blur": 1,
            "circle-opacity": 0.38,
            "circle-pitch-alignment": "map",
            "circle-pitch-scale": "map",
            "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 13, 26, 15, 46, 17, 90, 19, 170],
          },
        },
        firstLabelId
      );

      map.addLayer(
        {
          id: "star-building-outline",
          type: "line",
          source: "star-building",
          paint: {
            "line-color": tokens.GOLD_BRIGHT,
            "line-width": ["interpolate", ["linear"], ["zoom"], 14, 1, 17, 2.5, 19, 4],
            "line-opacity": 0.9,
          },
        },
        firstLabelId
      );

      map.addLayer(
        {
          id: "star-building-bloom",
          type: "fill-extrusion",
          source: "star-building",
          paint: {
            "fill-extrusion-color": tokens.GOLD_BRIGHT,
            "fill-extrusion-height": ["*", 1.18, ["coalesce", ["get", "height"], ["get", "render_height"], 14]],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.22,
          },
        },
        firstLabelId
      );

      map.addLayer(
        {
          id: "star-building-core",
          type: "fill-extrusion",
          source: "star-building",
          paint: {
            "fill-extrusion-color": tokens.GOLD_BRIGHT,
            "fill-extrusion-height": ["coalesce", ["get", "height"], ["get", "render_height"], 14],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 1,
            "fill-extrusion-vertical-gradient": false,
          },
        },
        firstLabelId
      );

      // Star footprint extraction logic (reaching inside MultiPolygons, 10m snap)
      const ringContains = ([x, y], ring) => {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [xi, yi] = ring[i];
          const [xj, yj] = ring[j];
          if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
            inside = !inside;
          }
        }
        return inside;
      };

      const polygonContains = (pt, rings) => {
        if (!rings?.length || !ringContains(pt, rings[0])) return false;
        for (let i = 1; i < rings.length; i++) {
          if (ringContains(pt, rings[i])) return false;
        }
        return true;
      };

      const polygonsOf = (feature) => {
        const g = feature?.geometry;
        if (!g) return [];
        return g.type === "MultiPolygon" ? g.coordinates : g.type === "Polygon" ? [g.coordinates] : [];
      };

      const M_PER_DEG_LAT = 110540;
      const M_PER_DEG_LNG = 111320 * Math.cos((targetLat * Math.PI) / 180);
      const toLocal = ([lngPt, latPt]) => [(lngPt - targetLng) * M_PER_DEG_LNG, (latPt - targetLat) * M_PER_DEG_LAT];

      const metresToRing = (ring) => {
        let best = Infinity;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [x1, y1] = toLocal(ring[j]);
          const [x2, y2] = toLocal(ring[i]);
          const dx = x2 - x1;
          const dy = y2 - y1;
          const len2 = dx * dx + dy * dy;
          let t = len2 ? -((x1 * dx + y1 * dy) / len2) : 0;
          t = Math.max(0, Math.min(1, t));
          best = Math.min(best, Math.hypot(x1 + t * dx, y1 + t * dy));
        }
        return best;
      };

      const STAR_SNAP_METRES = 10;
      let starLocked = false;

      const promoteStarBuilding = () => {
        if (starLocked) return;
        try {
          const src = map.getSource("star-building");
          if (!src || !map.getLayer("buildings-3d")) return;
          const target = [targetLng, targetLat];
          const pt = map.project(target);
          const hits = map.queryRenderedFeatures(
            [
              [pt.x - 48, pt.y - 48],
              [pt.x + 48, pt.y + 48],
            ],
            { layers: ["buildings-3d"] }
          );

          let best = null;
          for (const hit of hits) {
            for (const rings of polygonsOf(hit)) {
              if (polygonContains(target, rings)) {
                best = { distance: 0, properties: hit.properties, rings };
                break;
              }
              const distance = metresToRing(rings[0]);
              if (distance <= STAR_SNAP_METRES && (!best || distance < best.distance)) {
                best = { distance, properties: hit.properties, rings };
              }
            }
            if (best?.distance === 0) break;
          }

          if (best) {
            src.setData({
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  properties: best.properties,
                  geometry: { type: "Polygon", coordinates: best.rings },
                },
              ],
            });

            const outer = best.rings[0];
            let minLng = Infinity,
              maxLng = -Infinity,
              minLat = Infinity,
              maxLat = -Infinity;
            for (const [lngP, latP] of outer) {
              if (lngP < minLng) minLng = lngP;
              if (lngP > maxLng) maxLng = lngP;
              if (latP < minLat) minLat = latP;
              if (latP > maxLat) maxLat = latP;
            }
            map.getSource("star-glow")?.setData({
              type: "FeatureCollection",
              features: [
                {
                  type: "Feature",
                  properties: {},
                  geometry: {
                    type: "Point",
                    coordinates: [(minLng + maxLng) / 2, (minLat + maxLat) / 2],
                  },
                },
              ],
            });
            starLocked = true;
            return;
          }

          if (map.areTilesLoaded()) starLocked = true;
        } catch (err) {}
      };

      map.on("idle", promoteStarBuilding);

      // ── Shared Reach Isochrones (Spine) ──────────────────────────────────────
      map.addSource("reach-isochrones", {
        type: "geojson",
        data: isochrone || { type: "FeatureCollection", features: [] },
      });

      map.addLayer(
        {
          id: "reach-isochrone-fill",
          type: "fill",
          source: "reach-isochrones",
          layout: { visibility: "visible" },
          paint: {
            "fill-color": ["coalesce", ["get", "color"], tokens.GOLD],
            "fill-opacity": 0.05,
          },
        },
        firstLabelId
      );

      map.addLayer(
        {
          id: "reach-isochrone-outline",
          type: "line",
          source: "reach-isochrones",
          layout: { visibility: "visible" },
          paint: {
            "line-color": ["coalesce", ["get", "color"], tokens.GOLD],
            "line-width": 1.5,
            "line-opacity": 0.75,
            "line-dasharray": [3, 2],
          },
        },
        firstLabelId
      );

      // ── Target Property Marker Pin (Spine) ───────────────────────────────────
      const el = document.createElement("div");
      el.innerHTML = `
        <div style="
          width: 26px; height: 26px;
          border-radius: 50%;
          background: rgba(232, 174, 60, 0.3);
          border: 2px solid ${tokens.GOLD};
          box-shadow: 0 0 20px rgba(232, 174, 60, 0.95);
          display: flex; align-items: center; justify-content: center;
        ">
          <div style="width: 10px; height: 10px; border-radius: 50%; background: ${tokens.GOLD_BRIGHT};"></div>
        </div>
      `;

      markerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([targetLng, targetLat])
        .setPopup(
          // Built as DOM nodes rather than an HTML string: setHTML assigns to
          // innerHTML, and propertyTitle is CMS-authored content. textContent
          // cannot be parsed as markup.
          new maplibregl.Popup({ offset: 25, className: "scoutit-popup" }).setDOMContent(
            (() => {
              const wrap = document.createElement("div");
              const strong = document.createElement("strong");
              strong.textContent = propertyTitle || "This space";
              strong.style.color = tokens.GOLD;
              const label = document.createElement("span");
              label.textContent = "Target Space";
              label.style.cssText = "color:var(--text-secondary,#c8c8c8);font-size:12px;";
              wrap.append(strong, document.createElement("br"), label);
              return wrap;
            })()
          )
        )
        .addTo(map);

      // Mount the initial active lens
      const lens = LENS_REGISTRY[activeLensRef.current];
      if (lens) {
        lens.mount(map, {
          firstLabelLayerId: firstLabelId,
          targetLat,
          targetLng,
          isochrone,
          vicinityData,
          lifestylePois,
          nearbyListings,
          routeDestination,
          routeDestCoords,
          routeLabel,
          onQuakesLoaded: setRecentQuakes,
          onFiresLoaded: setFireCount,
        });
        updateMassingVisibility(map, lens.massing ?? true);
      }
    });

    return () => {
      delete container.dataset.mapStyleLoaded;
      if (mapInstanceRef.current) {
        try {
          mapInstanceRef.current.remove();
        } catch (e) {}
        mapInstanceRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    activeSubLayerRef.current = activeSubLayer;
  }, [activeSubLayer]);

  // Update real isochrone data dynamically when loaded
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapLoadedRef.current) return;
    try {
      const src = map.getSource("reach-isochrones");
      if (src) {
        src.setData(isochrone || { type: "FeatureCollection", features: [] });
      }
    } catch (err) {}

    // The reach usually arrives after the lens has mounted. Lenses that clip
    // their contents to it need telling, or they keep the empty filter they
    // were built with and render nothing forever.
    const lens = LENS_REGISTRY[activeLensRef.current];
    if (lens?.setReach) {
      try {
        lens.setReach(map, isochrone, activeSubLayerRef.current);
      } catch (err) {}
    }
  }, [isochrone]);

  // Recenter marker when lat/lng change
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !targetLat || !targetLng) return;
    map.flyTo({ center: [targetLng, targetLat], zoom: 14.5, essential: true });
    if (markerRef.current) markerRef.current.setLngLat([targetLng, targetLat]);
  }, [targetLat, targetLng]);

  const contextPropsRef = useRef({
    vicinityData,
    lifestylePois,
    nearbyListings,
    routeDestination,
    routeDestCoords,
    routeLabel,
  });

  useEffect(() => {
    contextPropsRef.current = {
      vicinityData,
      lifestylePois,
      nearbyListings,
      routeDestination,
      routeDestCoords,
      routeLabel,
    };
  }, [vicinityData, lifestylePois, nearbyListings, routeDestination, routeDestCoords, routeLabel]);

  // Handle switching lenses smoothly without moving camera
  const handleSwitchLens = useCallback(
    (newLensId) => {
      if (newLensId === activeLensId) return;
      const map = mapInstanceRef.current;
      const oldLens = LENS_REGISTRY[activeLensId];
      const newLens = LENS_REGISTRY[newLensId];

      if (map && mapLoadedRef.current) {
        if (oldLens?.unmount) oldLens.unmount(map);
        if (newLens?.mount) {
          newLens.mount(map, {
            firstLabelLayerId: firstLabelLayerIdRef.current,
            targetLat,
            targetLng,
            isochrone,
            ...contextPropsRef.current,
            onQuakesLoaded: setRecentQuakes,
            onFiresLoaded: setFireCount,
          });
        }
        updateMassingVisibility(map, newLens?.massing ?? true);
      }

      activeLensRef.current = newLensId;
      setActiveLensId(newLensId);
      setActiveSubLayer("all");
      onLensChange?.(newLensId);
    },
    [activeLensId, isochrone, onLensChange, targetLat, targetLng, updateMassingVisibility]
  );

  // Handle sub-layer toggles within current lens
  const handleToggleSubLayer = useCallback(
    (layerId) => {
      setActiveSubLayer(layerId);
      const map = mapInstanceRef.current;
      const lens = LENS_REGISTRY[activeLensId];
      if (map && mapLoadedRef.current && lens?.applyVisibility) {
        lens.applyVisibility(map, layerId);
      }
    },
    [activeLensId]
  );

  // Sublayer buttons for the active lens
  const subLayerButtons = useMemo(() => {
    const lens = LENS_REGISTRY[activeLensId];
    if (!lens?.getLayerButtons) return [];
    return lens.getLayerButtons({ quakeCount: recentQuakes.length, fireCount });
  }, [activeLensId, recentQuakes.length, fireCount]);

  // Dynamic Entity & Complex Graph derived from spatialIntel
  const entityNodes = useMemo(() => {
    if (!spatialIntel) return [];
    return [
      {
        type: "TRANSIT",
        label: spatialIntel.transit?.station_name || "Nearest Transit Hub",
        dist: `${spatialIntel.transit?.walk_minutes ?? 8}m walk`,
        relevance: "HIGH IMPACT",
      },
      {
        type: "ZONE",
        label: spatialIntel.peza?.is_accredited ? spatialIntel.peza.zone_name : "Non-PEZA Commercial",
        dist: spatialIntel.peza?.tax_incentives || "Standard Tax",
        relevance: "TAX SHIELD",
      },
      {
        type: "RISK",
        label: spatialIntel.seismic?.nearest_fault || "West Valley Fault",
        dist: `${spatialIntel.seismic?.distance_km || "3.2"}km buffer`,
        relevance: "STRUCTURAL",
      },
      {
        type: "INFRA",
        label: spatialIntel.infra ? spatialIntel.infra.name : "Metro Manila Subway",
        dist: spatialIntel.infra ? `${spatialIntel.infra.distance_km}km (${spatialIntel.infra.status})` : "Active Corridor",
        relevance: "CAPITAL APPRECIATION",
      },
      {
        type: "FIBER",
        label: "Dual-Homed Carrier Node",
        dist: "PLDT / Converge / Globe Core Ring",
        relevance: "REDUNDANT",
      },
    ];
  }, [spatialIntel]);

  // Natural Language AI Search Filter across sublayers and lenses
  const handleAiSearch = useCallback(
    (query) => {
      setAiQuery(query);
      const q = query.toLowerCase().trim();
      if (!q) {
        setAiFilterStatus("");
        handleToggleSubLayer("all");
        return;
      }
      if (q.includes("flood") || q.includes("noah")) {
        if (availableLenses.includes("flood") && activeLensId !== "flood") {
          handleSwitchLens("flood");
        }
        setAiFilterStatus("🤖 Switched to NOAH Flood Hazard Lens");
      } else if (q.includes("peza") || q.includes("tax") || q.includes("ecozone")) {
        if (activeLensId !== "command" && availableLenses.includes("command")) handleSwitchLens("command");
        handleToggleSubLayer("peza");
        setAiFilterStatus("🤖 Filtering: PEZA Tax-Shield Ecozones");
      } else if (q.includes("cluster") || q.includes("industry") || q.includes("bpo") || q.includes("tech")) {
        if (activeLensId !== "command" && availableLenses.includes("command")) handleSwitchLens("command");
        handleToggleSubLayer("clusters");
        setAiFilterStatus("🤖 Filtering: Industry & BPO Clusters");
      } else if (q.includes("ring") || q.includes("walk") || q.includes("isochrone")) {
        if (activeLensId !== "command" && availableLenses.includes("command")) handleSwitchLens("command");
        handleToggleSubLayer("isochrones");
        setAiFilterStatus("🤖 Filtering: Reach Isochrone Rings");
      } else if (q.includes("transit") || q.includes("mrt") || q.includes("lrt") || q.includes("subway")) {
        if (availableLenses.includes("transit") && activeLensId !== "transit") {
          handleSwitchLens("transit");
        } else {
          handleToggleSubLayer("isochrones");
        }
        setAiFilterStatus("🤖 Filtering: Mass Transit Network");
      } else if (q.includes("fault") || q.includes("seismic")) {
        if (activeLensId !== "command" && availableLenses.includes("command")) handleSwitchLens("command");
        handleToggleSubLayer("seismic");
        setAiFilterStatus("🤖 Filtering: Active Fault Lines");
      } else if (q.includes("quake") || q.includes("usgs")) {
        if (activeLensId !== "command" && availableLenses.includes("command")) handleSwitchLens("command");
        handleToggleSubLayer("quake");
        setAiFilterStatus("🤖 Filtering: Live USGS Seismic Feed");
      } else if (q.includes("fire") || q.includes("thermal")) {
        if (activeLensId !== "command" && availableLenses.includes("command")) handleSwitchLens("command");
        handleToggleSubLayer("fire");
        setAiFilterStatus("🤖 Filtering: Thermal Hotspots");
      } else if (q.includes("infra") || q.includes("nsrc")) {
        if (activeLensId !== "command" && availableLenses.includes("command")) handleSwitchLens("command");
        handleToggleSubLayer("infra");
        setAiFilterStatus("🤖 Filtering: Infrastructure Megaprojects");
      } else if (q.includes("sat") || q.includes("optical")) {
        if (activeLensId !== "command" && availableLenses.includes("command")) handleSwitchLens("command");
        handleToggleSubLayer("satellite");
        setAiFilterStatus("🤖 Filtering: Optical Satellite Imagery");
      } else {
        handleToggleSubLayer("all");
        setAiFilterStatus(`🤖 Showing all layers matching "${query}"`);
      }
    },
    [activeLensId, availableLenses, handleSwitchLens, handleToggleSubLayer]
  );

  const continuity = spatialIntel ? computeContinuityScore(spatialIntel) : null;
  const continuityTone = continuity?.score >= 90 ? "enterprise" : continuity?.score >= 75 ? "prime" : "standard";
  const continuityInk = continuity ? `var(--scc-continuity-${continuityTone}, ${continuity.badge_color})` : undefined;
  const satelliteVisible = activeLensId === "command" && activeSubLayer === "satellite";

  return (
    <div
      className={`spatial-canvas-root ${className}`}
      style={{
        position: "relative",
        width: "100%",
        height,
        borderRadius: "4px",
        overflow: "hidden",
        border: "0.5px solid var(--border-solid, #262626)",
        background: "var(--bg-root, #0e0e0e)",
        ...style,
      }}
    >
      {/* Visual Filter Shaders for FLIR / CRT mode */}
      {visualMode === "FLIR" && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            zIndex: 10,
            mixBlendMode: "color",
            background: "linear-gradient(135deg, rgba(255,0,128,0.25) 0%, rgba(0,255,255,0.25) 100%)",
            filter: "contrast(180%) invert(20%)",
          }}
        />
      )}
      {visualMode === "CRT" && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            zIndex: 10,
            backgroundImage: "linear-gradient(rgba(18, 16, 16, 0) 50%, rgba(0, 255, 120, 0.15) 50%), linear-gradient(90deg, rgba(255, 0, 0, 0.03), rgba(0, 255, 0, 0.01), rgba(0, 0, 255, 0.03))",
            backgroundSize: "100% 3px, 6px 100%",
            boxShadow: "inset 0 0 100px rgba(0,255,100,0.2)",
          }}
        />
      )}

      {/* MapLibre WebGL container or 2D Fallback */}
      {!webglSupported ? (
        <MapFallback2D lat={targetLat} lng={targetLng} title={propertyTitle} style={{ width: "100%", height: "100%" }} />
      ) : (
        <div ref={mapContainerRef} style={{ width: "100%", height: "100%" }} />
      )}

      {/* HUD Telemetry Overlay */}
      {showHud && (
        <div
          className="scm-hud scc-panel"
          style={{
            position: "absolute",
            top: "16px",
            left: "16px",
            zIndex: "var(--scc-z-hud)",
            padding: "12px",
            maxWidth: "340px",
            width: "calc(100% - 32px)",
            // The HUD must never grow taller than the map it sits on.
            maxHeight: "calc(100% - 88px)",
            overflowY: "auto",
          }}
        >
          {/* Header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px", flexWrap: "wrap", marginBottom: "8px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <span
                style={{
                  display: "inline-block",
                  width: "8px",
                  height: "8px",
                  borderRadius: "50%",
                  background: "var(--accent-bright, #F7C64E)",
                  boxShadow: "var(--scc-live-glow, 0 0 8px var(--accent, #E8AE3C))",
                }}
              />
              <span className="scc-panel__title">{LENS_LABELS[activeLensId] || "Spatial"} lens</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
              <button
                type="button"
                className={`scc-chip ${showDossierModal ? "is-active" : ""}`}
                aria-pressed={showDossierModal}
                onClick={() => setShowDossierModal(!showDossierModal)}
                title="Inspect Coordinate Telemetry Dossier & Sentinel-2 Satellite Link"
              >
                📍 DOSSIER
              </button>
              <button
                type="button"
                className={`scc-chip ${showEntityGraph ? "is-active" : ""}`}
                aria-pressed={showEntityGraph}
                onClick={() => setShowEntityGraph(!showEntityGraph)}
                title="Toggle Entity & Complex Relationship Graph"
              >
                🕸️ GRAPH
              </button>
              <button
                type="button"
                className="scc-chip"
                aria-expanded={hudExpanded}
                onClick={() => setHudExpanded(!hudExpanded)}
                style={{ border: "1px solid transparent", background: "transparent" }}
              >
                {hudExpanded ? "▲" : "▼"}
              </button>
            </div>
          </div>

          {/* Visual Mode Switcher & Natural-Language AI Filter (when expanded) */}
          {hudExpanded && (
            <>
              <div className="scc-chiprow" role="group" aria-label="Visual Shader Mode">
                {[
                  { id: "DEFAULT", label: "📺 DEFAULT" },
                  { id: "FLIR", label: "🔥 FLIR" },
                  { id: "CRT", label: "📟 CRT" },
                ].map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    className={`scc-chip ${visualMode === mode.id ? "is-active" : ""}`}
                    aria-pressed={visualMode === mode.id}
                    onClick={() => setVisualMode(mode.id)}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <div style={{ marginBottom: "8px" }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    background: "var(--surface, #161616)",
                    border: "1px solid var(--accent-muted, #6E531A)",
                    borderRadius: "4px",
                    padding: "4px 8px",
                  }}
                >
                  <span style={{ fontSize: "12px", marginRight: "6px" }} aria-hidden="true">🤖</span>
                  <input
                    type="text"
                    aria-label="Filter spatial layers"
                    placeholder="AI Filter: 'peza', 'infra', 'quake', 'flood'..."
                    value={aiQuery}
                    onChange={(e) => handleAiSearch(e.target.value)}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "var(--text-primary, #f0ede8)",
                      fontSize: "12px",
                      fontFamily: "var(--font-mono, monospace)",
                      width: "100%",
                      outline: "none",
                    }}
                  />
                  {aiQuery && (
                    <button
                      type="button"
                      onClick={() => handleAiSearch("")}
                      aria-label="Clear filter"
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--text-secondary, #c8c8c8)",
                        cursor: "pointer",
                        fontSize: "12px",
                        padding: "0 4px",
                      }}
                    >
                      ✕
                    </button>
                  )}
                </div>
                {aiFilterStatus && (
                  <div style={{ fontSize: "12px", color: "var(--accent-bright, #F7C64E)", marginTop: "4px" }}>
                    {aiFilterStatus}
                  </div>
                )}
              </div>
            </>
          )}

          {/* Sublayer Buttons */}
          {subLayerButtons.length > 0 && (
            <div className="scc-chiprow">
              {subLayerButtons.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  className={`scc-chip ${activeSubLayer === btn.id ? "is-active" : ""}`}
                  aria-pressed={activeSubLayer === btn.id}
                  onClick={() => handleToggleSubLayer(btn.id)}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          )}

          {/* Telemetry Metrics */}
          {hudExpanded && spatialIntel && (
            <div style={{ borderTop: "1px dashed var(--scc-divider, rgba(255,255,255,0.12))", paddingTop: "8px", display: "flex", flexDirection: "column", gap: "5px", fontSize: "12px" }}>
              {continuity && (
                <div style={{ display: "flex", justifyContent: "space-between", background: "var(--scc-continuity-bg, rgba(232, 174, 60, 0.08))", padding: "3px 6px", borderRadius: "3px", border: `1px solid ${continuityInk}` }}>
                  <span style={{ color: "var(--accent, #E8AE3C)", fontWeight: "bold" }}>🛡️ Continuity Index:</span>
                  <span style={{ color: continuityInk, fontWeight: "bold" }}>
                    {continuity.score}/100 ({continuity.grade})
                  </span>
                </div>
              )}

              {spatialIntel.infra && (
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--text-muted)" }}>Infra Megaproject:</span>
                  <span style={{ color: "var(--scc-infra-ink, #06B6D4)" }}>
                    {spatialIntel.infra.name} ({spatialIntel.infra.distance_km}km)
                  </span>
                </div>
              )}

              {spatialIntel.transit && (
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--text-muted)" }}>Nearest Transit:</span>
                  <span style={{ color: "var(--accent-bright, #F7C64E)" }}>
                    {spatialIntel.transit.station_name} ({spatialIntel.transit.walk_minutes}m walk)
                  </span>
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-muted)" }}>PEZA Status:</span>
                <span style={{ color: spatialIntel.peza?.is_accredited ? "var(--scc-peza-ink, #10B981)" : "var(--text-muted)" }}>
                  {spatialIntel.peza?.is_accredited ? `Certified (${spatialIntel.peza.zone_name})` : "Standard Zone"}
                </span>
              </div>

              {spatialIntel.seismic && (
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--text-muted)" }}>Fault Proximity:</span>
                  <span style={{ color: "var(--scc-seismic-ink, #bbb)" }}>{spatialIntel.seismic.status}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* What the reach actually measures. Without this the ring is an
          unlabelled circle and the reader is left to assume it means minutes —
          which, on the fallback, it does not. */}
      {(reachShapeLabel || satelliteVisible) && (
        <div className={`scc-legend scc-panel${satelliteVisible ? " scc-legend--imagery" : ""}`}>
          {satelliteVisible ? (
            <span className="scc-imagery-credit">
              Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community
            </span>
          ) : (
            <>
              <span className="scc-legend__swatch" aria-hidden="true" />
              <span className="scc-legend__text">{reachShapeLabel}</span>
            </>
          )}
        </div>
      )}

      {/* Lens bar. The map does not move when this changes — only the meaning
          does — so it reads as one instrument being re-read rather than four
          maps. */}
      {availableLenses.length > 1 && (
        <div
          className="scc-panel"
          role="tablist"
          aria-label="Map lens"
          style={{
            position: "absolute",
            bottom: "16px",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: "var(--scc-z-hud)",
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            gap: "4px",
            padding: "5px",
            maxWidth: "calc(100% - 24px)",
          }}
        >
          {availableLenses.map((lensKey) => (
            <button
              key={lensKey}
              type="button"
              role="tab"
              aria-selected={activeLensId === lensKey}
              className={`scc-chip scc-chip--lens ${activeLensId === lensKey ? "is-active" : ""}`}
              onClick={() => handleSwitchLens(lensKey)}
            >
              {LENS_LABELS[lensKey] || lensKey}
            </button>
          ))}
        </div>
      )}

      {/* Entity & Complex Relationship Graph Overlay */}
      {showEntityGraph && entityNodes.length > 0 && (
        <div
          className="scc-panel"
          style={{
            position: "absolute",
            bottom: "68px",
            left: "16px",
            zIndex: "var(--scc-z-popup)",
            padding: "14px",
            width: "min(330px, calc(100% - 32px))",
            maxHeight: "calc(100% - 100px)",
            overflowY: "auto",
            fontSize: "12px",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
            <span className="scc-panel__title">🕸️ Entity & Complex Graph</span>
            <button
              type="button"
              className="scc-chip"
              onClick={() => setShowEntityGraph(false)}
              aria-label="Close entity graph"
            >
              ✕
            </button>
          </div>
          <div style={{ color: "var(--text-secondary)", marginBottom: "10px" }}>
            Target Node: <strong style={{ color: "var(--text-primary)" }}>{propertyTitle}</strong>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {entityNodes.map((node, i) => (
              <div
                key={i}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "8px",
                  background: "var(--surface, #161616)",
                  padding: "6px 8px",
                  borderRadius: "4px",
                  borderLeft: "2px solid var(--accent, #E8AE3C)",
                }}
              >
                <div>
                  <span style={{ color: "var(--accent, #E8AE3C)", fontWeight: 700, marginRight: "6px" }}>
                    [{node.type}]
                  </span>
                  <span style={{ color: "var(--text-primary)" }}>{node.label}</span>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <div style={{ color: "var(--text-secondary)", fontSize: "12px" }}>{node.dist}</div>
                  <div style={{ color: "var(--green, #4caf7d)", fontSize: "12px", fontWeight: 700 }}>{node.relevance}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Spatial Location Dossier Modal (Button or Right-Click Context Menu) */}
      {showDossierModal && dossierData && (
        <div
          ref={dossierDialogRef}
          className="scc-panel"
          role="dialog"
          aria-modal="false"
          aria-label="Spatial Location Dossier"
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            zIndex: "var(--scc-z-popup)",
            padding: "18px",
            width: "min(380px, calc(100% - 24px))",
            maxHeight: "calc(100% - 32px)",
            overflowY: "auto",
            fontSize: "12px",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "12px",
              borderBottom: "1px solid var(--accent-muted, #6E531A)",
              paddingBottom: "8px",
            }}
          >
            <div>
              <div className="scc-panel__title">SPATIAL LOCATION DOSSIER</div>
              <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>
                Coordinate Telemetry & Environmental Analysis
              </div>
            </div>
            <button
              type="button"
              className="scc-chip"
              onClick={closeDossierModal}
              aria-label="Close dossier"
              style={{ minWidth: "44px", minHeight: "44px", justifyContent: "center" }}
            >
              ✕
            </button>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", background: "var(--surface, #161616)", padding: "6px 8px", borderRadius: "4px" }}>
              <span style={{ color: "var(--text-secondary)" }}>Coordinates:</span>
              <span style={{ color: "var(--text-primary)", fontWeight: 700 }}>
                {dossierData.lat.toFixed(5)}°N, {dossierData.lng.toFixed(5)}°E
              </span>
            </div>

            {dossierData.intel?.infra && (
              <div style={{ display: "flex", justifyContent: "space-between", background: "var(--surface, #161616)", padding: "6px 8px", borderRadius: "4px" }}>
                <span style={{ color: "var(--text-secondary)" }}>Infra Megaproject:</span>
                <span style={{ color: "var(--accent-bright, #F7C64E)", fontWeight: 700 }}>
                  {dossierData.intel.infra.name} ({dossierData.intel.infra.distance_km}km)
                </span>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", background: "var(--surface, #161616)", padding: "6px 8px", borderRadius: "4px" }}>
              <span style={{ color: "var(--text-secondary)" }}>Solar & Heat Aspect:</span>
              <span style={{ color: "var(--accent, #E8AE3C)", fontWeight: 700 }}>
                {dossierData.intel?.solar?.aspect_rating || "Optimal North-East Glare Control"}
              </span>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", background: "var(--surface, #161616)", padding: "6px 8px", borderRadius: "4px" }}>
              <span style={{ color: "var(--text-secondary)" }}>Solar Thermal Load:</span>
              <span style={{ color: "var(--text-primary)" }}>
                {dossierData.intel?.solar?.afternoon_heat_risk || "Low Afternoon Exposure"}
              </span>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", background: "var(--surface, #161616)", padding: "6px 8px", borderRadius: "4px" }}>
              <span style={{ color: "var(--text-secondary)" }}>PEZA Ecozone Status:</span>
              <span style={{ color: dossierData.intel?.peza?.is_accredited ? "var(--green, #4caf7d)" : "var(--text-secondary)", fontWeight: 700 }}>
                {dossierData.intel?.peza?.is_accredited ? `Accredited (${dossierData.intel.peza.zone_name})` : "Standard Commercial"}
              </span>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", background: "var(--surface, #161616)", padding: "6px 8px", borderRadius: "4px" }}>
              <span style={{ color: "var(--text-secondary)" }}>Nearest Mass Transit:</span>
              <span style={{ color: "var(--accent-bright, #F7C64E)" }}>
                {dossierData.intel?.transit?.station_name} ({dossierData.intel?.transit?.walk_minutes}m walk)
              </span>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", background: "var(--surface, #161616)", padding: "6px 8px", borderRadius: "4px" }}>
              <span style={{ color: "var(--text-secondary)" }}>Nearest Active Fault:</span>
              <span style={{ color: "var(--text-primary)" }}>
                {dossierData.intel?.seismic?.nearest_fault} ({dossierData.intel?.seismic?.distance_km}km)
              </span>
            </div>
          </div>

          <div style={{ marginTop: "12px", paddingTop: "10px", borderTop: "1px dashed var(--accent-muted, #6E531A)", display: "flex", flexDirection: "column", gap: "8px" }}>
            <a
              href={`https://browser.dataspace.copernicus.eu/?zoom=15&lat=${dossierData.lat}&lng=${dossierData.lng}&themeId=DEFAULT-THEME`}
              target="_blank"
              rel="noopener noreferrer"
              className="scc-chip is-active"
              style={{ width: "100%", justifyContent: "center", textDecoration: "none", whiteSpace: "normal", textAlign: "center", minHeight: "44px" }}
            >
              OPEN SENTINEL-2 OPTICAL SATELLITE PHOTO (10m)
            </a>
            <button
              type="button"
              onClick={closeDossierModal}
              className="scc-chip"
              style={{ width: "100%", justifyContent: "center", minHeight: "44px" }}
            >
              CLOSE DOSSIER
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
