// Helper to resolve the active vector basemap source and schema details.
// Supports both CARTO's legacy OpenMapTiles schema ("carto" / building / poi)
// and CARTO's updated Protomaps Dark Matter style ("protomaps" / buildings / pois).

export const POI_CATEGORY_EXPR = ["coalesce", ["get", "class"], ["get", "kind"], ""];

export function resolveVectorBasemap(map) {
  const style = map?.getStyle?.();
  const sources = style?.sources;
  if (!sources || typeof sources !== "object") return null;

  const layers = Array.isArray(style?.layers) ? style.layers : [];
  let sourceId = map.getSource?.("carto") ? "carto" : null;
  if (!sourceId) {
    sourceId = Object.entries(sources).find(([, def]) => def?.type === "vector")?.[0] || null;
  }
  if (!sourceId) return null;

  const sourceLayers = new Set(
    layers.filter((l) => l?.source === sourceId && l?.["source-layer"]).map((l) => l["source-layer"])
  );

  const isProtomaps = sourceId === "protomaps" || sourceLayers.has("buildings") || sourceLayers.has("pois");

  return {
    sourceId,
    buildingLayer: sourceLayers.has("buildings") ? "buildings" : "building",
    poiLayer: sourceLayers.has("pois") ? "pois" : "poi",
    heightExpr: isProtomaps
      ? ["coalesce", ["get", "height"], ["get", "render_height"], 6]
      : ["coalesce", ["get", "render_height"], ["get", "height"], 6],
    minHeightExpr: isProtomaps
      ? ["coalesce", ["get", "min_height"], ["get", "render_min_height"], 0]
      : ["coalesce", ["get", "render_min_height"], ["get", "min_height"], 0],
    haloSourceLayers: new Set([
      "roads",
      "places",
      "water",
      "transportation_name",
      "place",
      "water_name",
    ]),
  };
}
