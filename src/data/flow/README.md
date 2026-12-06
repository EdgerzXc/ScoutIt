# ScoutIt Flow Knowledge Backbone & Export Bundle

Authoritative export and knowledge bundle representing the complete behavioral and architectural graph of **ScoutIt** (Schema V2.2.0).
Commit Bound: `8786115283b3f1a0a38c9ea65dc8b03127518d65`

---

## 🏛️ Core Separation of Truth

| Layer | Role | Representation |
|---|---|---|
| **Master Flow Graph** | **WHAT** should happen | Product behavior, state machines, business workflows |
| **Codebase & Evidence** | **HOW** it is implemented | Routes, UI components, Next.js API endpoints, Database tables |
| **_SCOUTIT_BRAIN** | **WHY** it exists | Product intent, SOPs, legal policies, architectural specs |
| **Atomic RAG Chunks** | **RETRIEVAL** representation | Role-governed, sanitized knowledge retrieval units |

---

## 📦 Bundle Manifest

- **`schema.json`**: Strict JSON Schema Draft-07 defining Schema V2.2.0.
- **`masterFlowGraph.json`**: Pure behavioral graph containing 156 nodes and 303 semantic edges.
- **`masterFlowLayout.json`**: Decoupled visual canvas coordinates for UI rendering.
- **`atomicRAGChunks.json`**: Complete internal retrieval corpus (760 chunks) for Admin & Staff.
- **`publicRAGChunks.json`**: Strictly sanitized public retrieval corpus (198 chunks) with zero technical leakages.
- **`workflows.json`**: 6 user and system workflows with ordered milestone validation.
- **`linearGuides.json`**: 4 authored interactive guide definitions.
- **`browserJourneys.json`**: Verified public journey copy and UI targets, without internal graph records.
- **`browserFlowRoutes.json`**: Minimal non-staff telemetry identifiers and public page routes, without API paths, source evidence or playbooks.
- **`coverageReport.json`**: Mathematical domain coverage metrics across 9 key lifecycles.
- **`auditReport.json`**: Codebase alignment audit, state transition matrix, repository fidelity report, and overall trust score.
- **`checksums.json`**: SHA-256 integrity verification hashes covering the entire release manifest.
- **`index.js`**: Canonical JavaScript entrypoint exporting directly from `masterFlowGraph.json`.

---

## 🔍 Validation Status
- **JSON Schema:** Validated with Ajv Strict Mode.
- **Commit Binding:** `8786115283b3f1a0a38c9ea65dc8b03127518d65`
- **Public Isolation:** Zero internal endpoint or database table leakage.
