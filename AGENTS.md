<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## ScoutIt session continuity

- At each new or resumed session, read **Current handoff** in `_SCOUTIT_BRAIN/08_OPERATIONS_AND_BACKLOG/ACTION/REFINEMENT.md` if present. This is shared context for Codex and Gemini. Follow the user's current request.
- For refinement work, read the whole file and confirm the live task in `00_MASTER_ACTION_PLAN.md` and its queue before editing. Record the current step before work, after each verified change and before stopping. Preserve other sessions' entries.
- The Brain is private to the workspace. If the file is missing, locate the original vault before resuming. Never infer progress from chat memory or publish the vault.

---

# 🤖 MASTER AI SYSTEM PROMPT
**ATTENTION ALL AI AGENTS:** If you are reading this, you are working on the **ScoutIt Space Intelligence Platform**. You must adhere to the following strict architectural and design rules at all times.

## 1. PROJECT IDENTITY & DESIGN DNA
- **What this is:** ScoutIt is a premium, ultra-luxury commercial and residential real estate directory. Do not treat it as a generic property app.
- **The Design Rule:** You must ALWAYS use Dark Mode. The visual aesthetic is 95% deep black (`#0d0d0d`, `#121212`) and 5% glowing gold accents. Gold system (refined June 26 2026 — warmer amber, less yellow): primary gold `#E8AE3C` (`--accent`), interactive gold `#F7C64E` (`--accent-bright`, for buttons/CTAs/hover), muted gold `#6E531A` (`--accent-muted`, for borders/dividers). Glow rgb tuples: `232, 174, 60` / `247, 198, 78`. Always use the CSS variables, never raw hex.
- **Typography:** Always use uppercase, spaced-out, mono-spaced fonts (`var(--font-mono)`) for small labels, buttons, and system metrics.
- **Feel:** Use glassmorphism (`backdrop-filter: blur`), subtle micro-animations, and high-end cinematic visuals. **Never output generic white/blue Bootstrap-style components.**

## 2. THE DUAL-CMS GOLDEN RULE
ScoutIt uses two separate databases for two different jobs. **Do not mix them up.**
1. **AIRTABLE = Public Read-Only Content.** All public properties, articles, and brokers displayed on the website are fetched from Airtable via the central proxy `src/app/api/cms/route.js`.
2. **SUPABASE = Private User Data & Submissions.** Supabase handles User Authentication and stores private dashboard state (saved properties). When an Owner submits a new property via the Dashboard, it goes to Supabase, NOT Airtable.
3. **The bridge (publish):** when an owner PUBLISHES, `/api/dashboard/publish` syncs the Supabase row to Airtable automatically. Airtable's `Slug` is currently a **formula field** (computed from Title, not writable), so Airtable is the source of the **first-publication canonical slug**. Read that initial slug back and save it to Supabase. After first publication the public URL is owner-locked and must never change silently when the display title changes. The current formula still recomputes on Title edits; until the schema supports an immutable canonical slug, block live title edits or use a staff-controlled migration with slug history and a permanent redirect. Never write `Slug` in an Airtable payload, invent an app-side published slug, recycle a former slug, or discard an old URL mapping (slug drift broke the Contact button on 3 live properties; fixed 2026-07-11).
4. **Publishing authority:** the owner is the primary source of truth. Owner-authored manual, advanced, and owner-reviewed CSV listings publish after owner attestation without staff approval. If ScoutIt creates the structured listing from an owner PDF, that PDF-assisted draft alone must be verified against the source document before publication. Later owner edits publish directly and enter background audit/freshness checks.

## 3. MAPBOX & GEOCODING
- Owners do not manually type Coordinates into Airtable.
- The `api/cms/route.js` proxy intercepts string locations (e.g., "BGC, Taguig") and automatically dynamically geocodes them using the **Mapbox Geocoding API** behind the scenes.
- Radius Filters on the frontend use a custom mathematical **Haversine Distance Formula** inside the Javascript API route to filter Airtable data locally.

## 4. CRITICAL DOCUMENTATION
Before writing complex code or modifying data structures, you must immediately read:
- `_SCOUTIT_BRAIN/02_ARCHITECTURE_AND_STRUCTURE/STRUCTURE.md` for the folder and architecture map.
- `_SCOUTIT_BRAIN/04_DATA_AND_SCHEMA/DATA_DICTIONARY.md` for exact Airtable/Supabase column schemas.
- `_SCOUTIT_BRAIN/07_FEATURES_AND_FLOWS/USER_FLOWS.md` for how the pages connect and user psychology.

> All knowledge/strategy/handoff docs now live in ONE home: `_SCOUTIT_BRAIN/`. Start at
> `_SCOUTIT_BRAIN/00_START_HERE.md`. (Consolidated 2026-06-24 — root/docs/automations no longer hold doc copies.)
## 5. OWNER-APPROVED SURFACE LOCKS
- Run `npm run verify:surfaces` before and after edits. CI enforces the same gate.
- The checksum manifest is `scripts/approved-surfaces.json`. It records the last appearance explicitly accepted by the owner for regression-prone public surfaces.
- A failed lock is a stop signal, not an invitation to refresh the checksum. Restore the approved file unless the owner explicitly authorized that exact surface change.
- Never update a surface checksum during cleanup, formatting, conflict resolution, dependency work, or an unrelated fix.
- For an intentional visual change: edit locally, verify desktop/mobile behavior, let the owner review it, and update the checksum only after explicit owner acceptance.
- Mock/demo property scaffolding stays until the owner separately approves its retirement; it is not cleanup debris.

## 6. ACTION CONTROL & DOCUMENTATION LIFECYCLE
- Before implementation, open `_SCOUTIT_BRAIN/08_OPERATIONS_AND_BACKLOG/ACTION/00_MASTER_ACTION_PLAN.md` and verify the task against current code or live state.
- Every executable task must have one stable task ID and exactly one home: `URGENT.md`, `ACTIVE.md`, `WAITING.md`, `MASTER_OWNER_ACTIONS.md`, or `FUTURE.md`. Raw or uncertain findings belong in `INBOX/` and are not authorized work.
- Never execute work directly from a specification, handoff, implementation record, comment, archived ledger, or historical unchecked checkbox. Promote a verified item into one live queue first.
- Keep the same task ID for its whole life. Moving a task means removing it from its former queue in the same change; never duplicate it across queues.
- Treat implementation and documentation as one transaction. Before ending the turn, update the task's disposition: keep it current in its live queue, move it to the exact blocked/owner/deferred queue, or remove it from all live queues and add an evidence row to the current monthly `DONE/` file.
- A completion record must state the behavior delivered, verification performed, and any remaining boundary. Creating a file or writing a plan is not evidence that the product work is done.
- If behavior, architecture, schema, operations, or user flow changed, update the matching canonical `_SCOUTIT_BRAIN/` document in the same turn.
- Respect the queue limits in the Master Action Plan. Split an overloaded queue by product domain before adding more work.

## 7. RELEASE VERIFICATION SCOPE
- A direct owner instruction to push or deploy authorizes the code release. O-004's separate owner go applies to executing each production database migration; it does not prohibit committing, pushing, or deploying code. Report missing-schema feature limits separately. Stop a code release only for a failed required gate, an unapproved locked-surface change, an actual secret/data exposure, or another concrete release-breaking defect.
- Reuse passing verification for the same unchanged code. For an ordinary push, use existing passing results for unchanged code and focused checks for new edits; run the surface checks around edits as section 5 requires, not again merely because a push is requested. Check the deployment result. Do not rerun the entire unit or browser suite merely because another push is requested.
- Run a full suite when changes are broad and unverified, a required CI gate demands it, or a specific regression risk cannot be covered by focused checks. After a full-suite failure, fix the cause and run the affected tests. Repeat the entire suite only when the fix could affect unrelated journeys or a required gate demands a fresh full result. Do not keep rerunning full suites to turn an already understood intermittent test green.
- Keep production migration approval and live feature acceptance as separate follow-up work. State the boundary once and continue the authorized code release.

<!-- antislop:start -->
## antislop
For UI, copy, people, mobile layout, or code comments work, read `antislop.md` (core) and then the skill for the task:
- UI / visual: `.agents/skills/antislop-ui/SKILL.md`
- Copy & text: `.agents/skills/antislop-copywriting/SKILL.md`
- People: `.agents/skills/antislop-human/SKILL.md`
- Mobile / responsive: `.agents/skills/antislop-layoutmobile/SKILL.md`
- Code comments: `.agents/skills/antislop-code/SKILL.md`
Before starting, ask the user when antislop applies: during the work, or after it is done.
<!-- antislop:end -->
