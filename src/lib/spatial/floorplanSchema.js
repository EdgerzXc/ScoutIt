import { DEFAULT_MATERIAL_CONFIG, MATERIAL_SWAP_OPTIONS, SPATIAL_STYLE_PRESETS } from "../spatialStudio";

export const FLOORPLAN_3D_SCHEMA_VERSION = "1.0";
export const FLOORPLAN_MAX_FILE_BYTES = 8 * 1024 * 1024;
export const FLOORPLAN_ALLOWED_MIMES = Object.freeze([
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
]);

const VALID_WALL_KINDS = new Set(["exterior", "partition"]);
const VALID_OPENING_TYPES = new Set(["door", "window", "opening"]);
const VALID_FLOORING = new Set(MATERIAL_SWAP_OPTIONS.flooring.map((o) => o.id));
const VALID_PARTITIONS = new Set(MATERIAL_SWAP_OPTIONS.partitions.map((o) => o.id));
const VALID_LIGHTING = new Set(MATERIAL_SWAP_OPTIONS.lighting.map((o) => o.id));

function clamp(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function sanitizeLabel(text, fallback = "Room", maxLen = 80) {
  if (typeof text !== "string") return fallback;
  const cleaned = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
  return cleaned || fallback;
}

function normalizePoint(pt) {
  if (!Array.isArray(pt) || pt.length < 2) return null;
  const x = Number(pt[0]);
  const y = Number(pt[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [round2(clamp(x, -100, 100, 0)), round2(clamp(y, -100, 100, 0))];
}

export function computePolygonAreaSqm(polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const [x1, y1] = polygon[i];
    const [x2, y2] = polygon[(i + 1) % polygon.length];
    sum += x1 * y2 - x2 * y1;
  }
  return round2(Math.abs(sum) / 2);
}

export function presetToDefaultMaterials(stylePreset) {
  if (stylePreset === "modern_executive") {
    return { flooring: "concrete", partitions: "bronze_aluminum", lighting: "daylight" };
  }
  if (stylePreset === "tropical_luxury") {
    return { flooring: "oak", partitions: "slatted_timber", lighting: "twilight" };
  }
  if (stylePreset === "minimalist_organic") {
    return { flooring: "travertine", partitions: "fluted_glass", lighting: "daylight" };
  }
  return { ...DEFAULT_MATERIAL_CONFIG };
}

function normalizeMaterialConfig(rawConfig, stylePreset) {
  const base = presetToDefaultMaterials(stylePreset);
  if (!rawConfig || typeof rawConfig !== "object") return base;
  return {
    flooring: VALID_FLOORING.has(rawConfig.flooring) ? rawConfig.flooring : base.flooring,
    partitions: VALID_PARTITIONS.has(rawConfig.partitions) ? rawConfig.partitions : base.partitions,
    lighting: VALID_LIGHTING.has(rawConfig.lighting) ? rawConfig.lighting : base.lighting,
  };
}

function deriveWallsFromRooms(rooms) {
  const edgeMap = new Map();
  for (const room of rooms) {
    const poly = room.polygon;
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.2) continue;
      const keyA = `${a[0]},${a[1]}`;
      const keyB = `${b[0]},${b[1]}`;
      const canonicalKey = keyA < keyB ? `${keyA}|${keyB}` : `${keyB}|${keyA}`;
      const existing = edgeMap.get(canonicalKey);
      if (existing) {
        existing.count += 1;
      } else {
        edgeMap.set(canonicalKey, { start: a, end: b, count: 1 });
      }
    }
  }
  const walls = [];
  let idx = 1;
  for (const edge of edgeMap.values()) {
    const isShared = edge.count > 1;
    walls.push({
      id: `w${idx++}`,
      start: edge.start,
      end: edge.end,
      thickness: isShared ? 0.12 : 0.2,
      kind: isShared ? "partition" : "exterior",
    });
    if (walls.length >= 120) break;
  }
  return walls;
}

function computeBounds(walls, rooms) {
  const xs = [];
  const ys = [];
  for (const w of walls) {
    xs.push(w.start[0], w.end[0]);
    ys.push(w.start[1], w.end[1]);
  }
  for (const r of rooms) {
    for (const [x, y] of r.polygon) {
      xs.push(x);
      ys.push(y);
    }
  }
  const minX = xs.length ? Math.min(...xs) : 0;
  const maxX = xs.length ? Math.max(...xs) : 10;
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxY = ys.length ? Math.max(...ys) : 8;
  return {
    minX: round2(minX),
    maxX: round2(maxX),
    minY: round2(minY),
    maxY: round2(maxY),
    width: round2(Math.max(1, maxX - minX)),
    depth: round2(Math.max(1, maxY - minY)),
    centerX: round2((minX + maxX) / 2),
    centerY: round2((minY + maxY) / 2),
  };
}

export function validateAndNormalizeFloorplan(
  rawPlan,
  {
    stylePreset = "minimalist_organic",
    providerId = "gemini_free",
    modelId = null,
    sourceFileName = null,
    glbUrl = null,
  } = {}
) {
  if (!rawPlan || typeof rawPlan !== "object") {
    return { ok: false, error: "Invalid floor plan payload." };
  }

  const resolvedPreset = SPATIAL_STYLE_PRESETS[stylePreset]
    ? stylePreset
    : SPATIAL_STYLE_PRESETS[rawPlan.stylePreset]
      ? rawPlan.stylePreset
      : "minimalist_organic";

  const ceilingHeight = round2(clamp(rawPlan.ceilingHeight, 2.2, 6.0, 2.9));

  const rawWalls = Array.isArray(rawPlan.walls) ? rawPlan.walls.slice(0, 120) : [];
  const walls = [];
  const seenWallIds = new Set();

  for (let i = 0; i < rawWalls.length; i += 1) {
    const w = rawWalls[i];
    if (!w || typeof w !== "object") continue;
    const start = normalizePoint(w.start);
    const end = normalizePoint(w.end);
    if (!start || !end) continue;
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (length < 0.2) continue;

    const kind = VALID_WALL_KINDS.has(w.kind) ? w.kind : "exterior";
    let id = sanitizeLabel(w.id, `w${walls.length + 1}`, 32);
    if (seenWallIds.has(id)) id = `w${walls.length + 1}_${i}`;
    seenWallIds.add(id);

    walls.push({
      id,
      start,
      end,
      thickness: round2(clamp(w.thickness, 0.08, 0.6, kind === "partition" ? 0.12 : 0.2)),
      kind,
    });
  }

  const rawRooms = Array.isArray(rawPlan.rooms) ? rawPlan.rooms.slice(0, 40) : [];
  let rooms = [];
  const seenRoomIds = new Set();

  for (let i = 0; i < rawRooms.length; i += 1) {
    const r = rawRooms[i];
    if (!r || typeof r !== "object" || !Array.isArray(r.polygon)) continue;
    const polygon = r.polygon.map(normalizePoint).filter(Boolean).slice(0, 24);
    if (polygon.length < 3) continue;

    const computedArea = computePolygonAreaSqm(polygon);
    if (computedArea < 0.4) continue;

    let id = sanitizeLabel(r.id, `r${rooms.length + 1}`, 32);
    if (seenRoomIds.has(id)) id = `r${rooms.length + 1}_${i}`;
    seenRoomIds.add(id);

    const sqm = clamp(r.sqm, 0.4, 10000, computedArea);
    rooms.push({
      id,
      name: sanitizeLabel(r.name, `Room ${rooms.length + 1}`, 60),
      sqm: round2(sqm > 0 ? sqm : computedArea),
      polygon,
    });
  }

  const finalWalls = walls.length >= 3 ? walls : rooms.length >= 1 ? deriveWallsFromRooms(rooms) : [];
  if (finalWalls.length < 3 && rooms.length === 0) {
    return {
      ok: false,
      error: "Could not detect valid walls or rooms in the uploaded floor plan. Please try a clearer image or PDF.",
    };
  }

  const bounds = computeBounds(finalWalls, rooms);

  if (rooms.length === 0) {
    const fallbackPolygon = [
      [bounds.minX, bounds.minY],
      [bounds.maxX, bounds.minY],
      [bounds.maxX, bounds.maxY],
      [bounds.minX, bounds.maxY],
    ];
    rooms = [
      {
        id: "r1",
        name: "Main Space",
        sqm: computePolygonAreaSqm(fallbackPolygon),
        polygon: fallbackPolygon,
      },
    ];
  }

  const wallLookup = new Map(finalWalls.map((w) => [w.id, w]));
  const rawOpenings = Array.isArray(rawPlan.openings) ? rawPlan.openings.slice(0, 80) : [];
  const openings = [];

  for (let i = 0; i < rawOpenings.length; i += 1) {
    const op = rawOpenings[i];
    if (!op || typeof op !== "object") continue;
    const wall = wallLookup.get(String(op.wallId || ""));
    if (!wall) continue;
    const wallLen = Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]);
    if (wallLen < 0.5) continue;

    const type = VALID_OPENING_TYPES.has(op.type) ? op.type : "door";
    const width = round2(clamp(op.width, 0.4, Math.min(8.0, wallLen - 0.1), type === "door" ? 0.9 : 1.5));
    const maxOffset = Math.max(0.05, wallLen - width - 0.05);
    const offset = round2(clamp(op.offset, 0.05, maxOffset, maxOffset / 2));
    const sillHeight =
      type === "window"
        ? round2(clamp(op.sillHeight, 0.2, Math.max(0.3, ceilingHeight - 0.7), 0.85))
        : 0;
    const maxHeight = Math.max(0.5, ceilingHeight - sillHeight - 0.1);
    const height = round2(
      clamp(op.height, 0.5, maxHeight, type === "door" ? Math.min(2.1, maxHeight) : Math.min(1.6, maxHeight))
    );

    openings.push({
      id: sanitizeLabel(op.id, `op${openings.length + 1}`, 32),
      type,
      wallId: wall.id,
      offset,
      width,
      height,
      sillHeight,
    });
  }

  const totalSqm = round2(rooms.reduce((acc, r) => acc + (Number(r.sqm) || 0), 0));
  const safeFileName = sourceFileName ? sanitizeLabel(String(sourceFileName), "floorplan", 120) : (rawPlan.sourceFileName || null);

  let safeGlbUrl = null;
  const candidateGlb = glbUrl || rawPlan.glbUrl;
  if (typeof candidateGlb === "string" && /^https:\/\//i.test(candidateGlb.trim())) {
    safeGlbUrl = candidateGlb.trim().slice(0, 1000);
  }

  return {
    ok: true,
    plan: {
      schemaVersion: FLOORPLAN_3D_SCHEMA_VERSION,
      provenance: "schematic_from_floorplan",
      providerId: sanitizeLabel(String(providerId || rawPlan.providerId || "gemini_free"), "gemini_free", 48),
      modelId: modelId ? sanitizeLabel(String(modelId), "", 80) : (rawPlan.modelId || null),
      sourceFileName: safeFileName,
      generatedAt: rawPlan.generatedAt || new Date().toISOString(),
      unit: "m",
      ceilingHeight,
      stylePreset: resolvedPreset,
      materialConfig: normalizeMaterialConfig(rawPlan.materialConfig, resolvedPreset),
      bounds,
      totalSqm,
      walls: finalWalls,
      rooms,
      openings,
      glbUrl: safeGlbUrl,
      notes: typeof rawPlan.notes === "string" ? sanitizeLabel(rawPlan.notes, "", 500) : "",
    },
  };
}
