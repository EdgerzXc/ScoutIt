"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { isWebglSupported } from "@/lib/webglCheck";
import { DEFAULT_MATERIAL_CONFIG } from "@/lib/spatialStudio";
import MaterialSwapperToolbar from "@/components/property/MaterialSwapperToolbar";
import { Box, Layers, RotateCcw } from "lucide-react";

const FLOOR_MATERIAL_MAP = {
  travertine: { color: 0xe4dccf, roughness: 0.55, metalness: 0.04 },
  oak: { color: 0xc8a477, roughness: 0.65, metalness: 0.03 },
  concrete: { color: 0x7d8084, roughness: 0.8, metalness: 0.08 },
};

const PARTITION_MATERIAL_MAP = {
  fluted_glass: { color: 0xc8dce3, transparent: true, opacity: 0.42, roughness: 0.16, metalness: 0.15 },
  slatted_timber: { color: 0x734f30, transparent: false, opacity: 1.0, roughness: 0.72, metalness: 0.04 },
  bronze_aluminum: { color: 0x4b3f33, transparent: false, opacity: 1.0, roughness: 0.35, metalness: 0.65 },
};

const ROOM_COLOR_PALETTE = [
  0xd8cbb8,
  0xc9b89c,
  0xbab2a6,
  0xc5bfb3,
  0xd0c2ad,
];

function disposeObject3D(root) {
  if (!root) return;
  root.traverse((obj) => {
    if (obj.geometry) {
      obj.geometry.dispose();
    }
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m?.dispose?.());
      } else {
        obj.material.dispose?.();
      }
    }
  });
}

function buildWallSegment({
  group,
  start,
  end,
  t0,
  t1,
  yBottom,
  yTop,
  thickness,
  material,
  castShadow = true,
}) {
  const height = yTop - yBottom;
  if (height <= 0.02 || t1 - t0 <= 0.02) return;
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const segLen = Math.hypot(dx, dz) * (t1 - t0);
  if (segLen < 0.04) return;

  const tMid = (t0 + t1) / 2;
  const cx = start[0] + dx * tMid;
  const cz = start[1] + dz * tMid;
  const angle = Math.atan2(dz, dx);

  const geo = new THREE.BoxGeometry(segLen, height, thickness);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(cx, yBottom + height / 2, cz);
  mesh.rotation.y = -angle;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  group.add(mesh);
}

function renderSvgFallback(plan) {
  const bounds = plan?.bounds || { minX: 0, maxX: 10, minY: 0, maxY: 8, width: 10, depth: 8 };
  const pad = 0.8;
  const vb = `${bounds.minX - pad} ${bounds.minY - pad} ${bounds.width + pad * 2} ${bounds.depth + pad * 2}`;

  return (
    <svg viewBox={vb} className="w-full h-full" role="img" aria-label="2D architectural floor plan schematic">
      {(plan?.rooms || []).map((room, idx) => {
        const points = room.polygon.map(([x, y]) => `${x},${y}`).join(" ");
        const cx = room.polygon.reduce((s, p) => s + p[0], 0) / room.polygon.length;
        const cy = room.polygon.reduce((s, p) => s + p[1], 0) / room.polygon.length;
        return (
          <g key={room.id || idx}>
            <polygon
              points={points}
              fill="rgba(var(--accent-rgb), 0.1)"
              stroke="rgba(var(--accent-rgb), 0.35)"
              strokeWidth="0.06"
            />
            <text
              x={cx}
              y={cy}
              fill="var(--text-primary)"
              fontSize="0.42"
              textAnchor="middle"
              dominantBaseline="middle"
            >
              {room.name}
            </text>
          </g>
        );
      })}
      {(plan?.walls || []).map((wall) => (
        <line
          key={wall.id}
          x1={wall.start[0]}
          y1={wall.start[1]}
          x2={wall.end[0]}
          y2={wall.end[1]}
          stroke="var(--accent)"
          strokeWidth={wall.thickness || 0.16}
          strokeLinecap="square"
        />
      ))}
    </svg>
  );
}

export default function Floorplan3DViewer({
  plan,
  materialConfig = DEFAULT_MATERIAL_CONFIG,
  onMaterialChange,
  onRequestRevision,
  canRequestRevision = false,
  showMaterialSwapper = true,
  heightClass = "h-[420px] sm:h-[460px]",
}) {
  const mountRef = useRef(null);
  const cameraRef = useRef(null);
  const controlsRef = useRef(null);
  const [viewMode, setViewMode] = useState("3d");
  const [webglReady, setWebglReady] = useState(true);

  const bounds = useMemo(() => {
    if (plan?.bounds) return plan.bounds;
    return { minX: 0, maxX: 10, minY: 0, maxY: 8, width: 10, depth: 8, centerX: 5, centerY: 4 };
  }, [plan]);

  const applyCameraPreset = (mode) => {
    setViewMode(mode);
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;

    const span = Math.max(bounds.width, bounds.depth, 6);
    controls.target.set(0, 0.8, 0);

    if (mode === "top") {
      camera.position.set(0, span * 1.45, 0.01);
    } else {
      camera.position.set(span * 0.92, span * 0.78, span * 0.96);
    }
    controls.update();
  };

  useEffect(() => {
    if (!plan) return undefined;
    if (!isWebglSupported()) {
      setWebglReady(false);
      return undefined;
    }
    setWebglReady(true);

    const container = mountRef.current;
    if (!container) return undefined;

    const width = Math.max(300, container.clientWidth || 640);
    const height = Math.max(280, container.clientHeight || 420);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0d0d0f);

    const span = Math.max(bounds.width, bounds.depth, 6);
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 250);
    camera.position.set(span * 0.92, span * 0.78, span * 0.96);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 2.5;
    controls.maxDistance = span * 3.5;
    controls.target.set(0, 0.8, 0);
    controls.update();
    controlsRef.current = controls;

    // Lighting reacting to materialConfig.lighting
    const isTwilight = materialConfig?.lighting === "twilight";
    const hemiLight = new THREE.HemisphereLight(
      isTwilight ? 0xffdfb0 : 0xffffff,
      0x1a1a1f,
      isTwilight ? 0.55 : 0.9
    );
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(
      isTwilight ? 0xffbd70 : 0xfff8ee,
      isTwilight ? 1.15 : 1.45
    );
    keyLight.position.set(span * 0.9, span * 1.4, span * 0.7);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);

    const fillLight = new THREE.PointLight(
      isTwilight ? 0xe8ae3c : 0xdde8f8,
      isTwilight ? 0.9 : 0.45,
      span * 3
    );
    fillLight.position.set(-span * 0.6, 3.2, -span * 0.4);
    scene.add(fillLight);

    // Architectural reference grid
    const gridSize = Math.ceil(span * 1.6);
    const grid = new THREE.GridHelper(gridSize, Math.min(36, Math.max(12, gridSize)), 0x4d3c19, 0x1e1e24);
    grid.position.y = -0.02;
    scene.add(grid);

    // Centered architectural model group
    const modelGroup = new THREE.Group();
    const offsetX = bounds.centerX || 0;
    const offsetZ = bounds.centerY || 0;

    // 1. Rooms (floor slabs)
    const floorStyle = FLOOR_MATERIAL_MAP[materialConfig?.flooring] || FLOOR_MATERIAL_MAP.travertine;
    const rooms = Array.isArray(plan.rooms) ? plan.rooms : [];
    rooms.forEach((room, idx) => {
      if (!Array.isArray(room.polygon) || room.polygon.length < 3) return;
      const shape = new THREE.Shape(
        room.polygon.map(([px, py]) => new THREE.Vector2(px - offsetX, -(py - offsetZ)))
      );
      const floorGeo = new THREE.ShapeGeometry(shape);
      floorGeo.rotateX(-Math.PI / 2);

      const baseTint =
        materialConfig?.flooring === "concrete"
          ? floorStyle.color
          : idx === 0
            ? floorStyle.color
            : ROOM_COLOR_PALETTE[idx % ROOM_COLOR_PALETTE.length];

      const floorMat = new THREE.MeshStandardMaterial({
        color: baseTint,
        roughness: floorStyle.roughness,
        metalness: floorStyle.metalness,
      });
      const floorMesh = new THREE.Mesh(floorGeo, floorMat);
      floorMesh.position.y = 0.005;
      floorMesh.receiveShadow = true;
      modelGroup.add(floorMesh);
    });

    // 2. Walls + Openings
    const ceilingHeight = Number(plan.ceilingHeight) || 2.9;
    const exteriorMat = new THREE.MeshStandardMaterial({
      color: 0x2a2a30,
      roughness: 0.82,
      metalness: 0.08,
    });
    const partStyle = PARTITION_MATERIAL_MAP[materialConfig?.partitions] || PARTITION_MATERIAL_MAP.fluted_glass;
    const partitionMat = new THREE.MeshStandardMaterial({
      color: partStyle.color,
      transparent: partStyle.transparent,
      opacity: partStyle.opacity,
      roughness: partStyle.roughness,
      metalness: partStyle.metalness,
    });
    const windowGlassMat = new THREE.MeshStandardMaterial({
      color: 0x9ac6d8,
      transparent: true,
      opacity: 0.34,
      roughness: 0.1,
      metalness: 0.2,
    });
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x16161a,
      roughness: 0.4,
      metalness: 0.65,
    });

    const openingsByWall = new Map();
    for (const op of plan.openings || []) {
      if (!openingsByWall.has(op.wallId)) openingsByWall.set(op.wallId, []);
      openingsByWall.get(op.wallId).push(op);
    }

    for (const wall of plan.walls || []) {
      const start = [wall.start[0] - offsetX, wall.start[1] - offsetZ];
      const end = [wall.end[0] - offsetX, wall.end[1] - offsetZ];
      const wallLen = Math.hypot(end[0] - start[0], end[1] - start[1]);
      if (wallLen < 0.2) continue;

      const thickness = Number(wall.thickness) || (wall.kind === "partition" ? 0.12 : 0.2);
      const wallMat = wall.kind === "partition" ? partitionMat : exteriorMat;
      const wallOpenings = [...(openingsByWall.get(wall.id) || [])].sort((a, b) => a.offset - b.offset);

      let cursorT = 0;
      for (const op of wallOpenings) {
        const opStartT = Math.max(cursorT, Math.min(1, op.offset / wallLen));
        const opEndT = Math.max(opStartT, Math.min(1, (op.offset + op.width) / wallLen));

        if (opStartT - cursorT > 0.01) {
          buildWallSegment({
            group: modelGroup,
            start,
            end,
            t0: cursorT,
            t1: opStartT,
            yBottom: 0,
            yTop: ceilingHeight,
            thickness,
            material: wallMat,
          });
        }

        const opBottom = op.type === "window" ? Number(op.sillHeight || 0.85) : 0;
        const opTop = Math.min(ceilingHeight - 0.1, opBottom + Number(op.height || 2.1));

        // Sill wall below window
        if (opBottom > 0.05) {
          buildWallSegment({
            group: modelGroup,
            start,
            end,
            t0: opStartT,
            t1: opEndT,
            yBottom: 0,
            yTop: opBottom,
            thickness,
            material: wallMat,
          });
        }

        // Lintel wall above door or window
        if (ceilingHeight - opTop > 0.05) {
          buildWallSegment({
            group: modelGroup,
            start,
            end,
            t0: opStartT,
            t1: opEndT,
            yBottom: opTop,
            yTop: ceilingHeight,
            thickness,
            material: wallMat,
          });
        }

        if (op.type === "window") {
          buildWallSegment({
            group: modelGroup,
            start,
            end,
            t0: opStartT,
            t1: opEndT,
            yBottom: opBottom,
            yTop: opTop,
            thickness: Math.max(0.03, thickness * 0.25),
            material: windowGlassMat,
            castShadow: false,
          });
        } else if (op.type === "door") {
          // Top doorframe accent bar
          buildWallSegment({
            group: modelGroup,
            start,
            end,
            t0: opStartT,
            t1: opEndT,
            yBottom: Math.max(0, opTop - 0.06),
            yTop: opTop,
            thickness: thickness + 0.03,
            material: frameMat,
          });
        }

        cursorT = opEndT;
      }

      if (1 - cursorT > 0.01) {
        buildWallSegment({
          group: modelGroup,
          start,
          end,
          t0: cursorT,
          t1: 1,
          yBottom: 0,
          yTop: ceilingHeight,
          thickness,
          material: wallMat,
        });
      }
    }

    scene.add(modelGroup);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextW = Math.max(280, Math.round(entry.contentRect.width));
        const nextH = Math.max(240, Math.round(entry.contentRect.height));
        camera.aspect = nextW / nextH;
        camera.updateProjectionMatrix();
        renderer.setSize(nextW, nextH);
      }
    });
    resizeObserver.observe(container);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.dispose();
      disposeObject3D(modelGroup);
      grid.geometry?.dispose?.();
      grid.material?.dispose?.();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [plan, bounds, materialConfig]);

  if (!plan) return null;

  return (
    <div className="relative rounded-xl border border-surface-variant bg-surface overflow-hidden">
      <div className={`relative w-full ${heightClass}`}>
        {webglReady ? (
          <div ref={mountRef} className="w-full h-full touch-none" aria-label="Interactive 3D floor plan viewer" />
        ) : (
          <div className="w-full h-full p-4 bg-background flex items-center justify-center">
            {renderSvgFallback(plan)}
          </div>
        )}

        {/* Top-left provenance & area badge */}
        <div className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-2 pointer-events-none max-w-[calc(100%-175px)]">
          <span className="px-2.5 py-1 rounded-md bg-background/85 backdrop-blur border border-gold-accent/35 font-mono text-[12px] uppercase tracking-wider text-gold-accent">
            Schematic 3D
          </span>
          <span className="px-2.5 py-1 rounded-md bg-background/85 backdrop-blur border border-border font-mono text-[12px] text-text-secondary">
            {plan.rooms?.length || 0} rooms · {plan.totalSqm || 0} sqm
          </span>
        </div>

        {/* Top-right view mode controls */}
        <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => applyCameraPreset("3d")}
            className={`min-h-11 px-3 py-1.5 rounded-lg font-mono text-[12px] uppercase tracking-wider border transition inline-flex items-center gap-1 ${
              viewMode === "3d"
                ? "bg-gold-accent text-background border-gold-accent font-bold"
                : "bg-background/85 text-text-secondary border-border hover:text-text-primary"
            }`}
            aria-label="3D orbit view"
          >
            <Box size={13} aria-hidden="true" />
            <span>3D</span>
          </button>
          <button
            type="button"
            onClick={() => applyCameraPreset("top")}
            className={`min-h-11 px-3 py-1.5 rounded-lg font-mono text-[12px] uppercase tracking-wider border transition inline-flex items-center gap-1 ${
              viewMode === "top"
                ? "bg-gold-accent text-background border-gold-accent font-bold"
                : "bg-background/85 text-text-secondary border-border hover:text-text-primary"
            }`}
            aria-label="Top 2D plan view"
          >
            <Layers size={13} aria-hidden="true" />
            <span>2D</span>
          </button>
          <button
            type="button"
            onClick={() => applyCameraPreset("3d")}
            className="min-h-11 min-w-11 px-2.5 py-1.5 rounded-lg bg-background/85 text-text-secondary border border-border hover:text-text-primary transition inline-flex items-center justify-center"
            aria-label="Reset camera"
            title="Reset camera"
          >
            <RotateCcw size={13} aria-hidden="true" />
          </button>
        </div>

        {showMaterialSwapper && (
          <MaterialSwapperToolbar
            activeConfig={materialConfig}
            onChange={onMaterialChange}
            onRequestRevision={onRequestRevision}
            canRequestRevision={canRequestRevision}
          />
        )}
      </div>

      {/* Room labels strip */}
      {Array.isArray(plan.rooms) && plan.rooms.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto px-3 py-2.5 border-t border-border-subtle bg-surface-alt/50">
          {plan.rooms.map((room) => (
            <span
              key={room.id}
              className="shrink-0 px-2.5 py-1 rounded bg-surface border border-border font-mono text-[12px] text-text-secondary"
            >
              {room.name} ({room.sqm} sqm)
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
