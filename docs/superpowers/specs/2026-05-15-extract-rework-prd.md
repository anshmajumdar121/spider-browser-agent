# Spider Extract Tab — Rework PRD

**Date:** 2026-05-15
**Status:** Approved brief from Ansh, broken into engineering tickets
**Author:** Ansh (brief) + Claude (mapped to codebase)

## Problem

The Extract tab currently has four user-visible failures:

1. **Comma-parsed text input** for fields accepts garbage like `shop name,,contact,location`. State is a single string; nothing prevents malformed input. (`ExtractTab.tsx:134, 180`)
2. **Hard parser failure** surfaces as raw "Could not parse extraction result. LLM returned: …" to the user, exposing internal regex behaviour. (`ExtractTab.tsx:247`)
3. **No progress feedback** during extraction — the UI jumps from input to either a result table or an error, so multi-second waits feel like the app froze.
4. **Result quality is inconsistent.** Screenshots show 14 rows where many cells are `—` (missing data) and the shop_name column is blank in the second view. Smart Detect doesn't visibly guide field schema.

No telemetry, no graceful degradation, no streaming. The single LLM call returns a free-form text blob that we try to regex into JSON.

## Goals

- Spider must **feel fast**: time-to-first-visible-row under 3s for cached snapshots, under 8s for fresh pages.
- Spider must **explain itself**: every extraction shows what phase it's in and how many rows have been validated so far.
- Spider must **never expose parser failures**: invalid LLM output retries automatically, then falls back to rule-based extractors, then surfaces a friendly error with `Retry` / `Copy Raw` / `Safe Mode` actions.
- **Schema-first**: the model is instructed to return JSON matching a Zod schema. Output passes validation before reaching the UI.
- Three modes: **Current Page**, **Links** (URL list), **ICPs** (ideal-customer-profile filter + extract).

## Non-Goals

- Multi-user / shared workspaces.
- Server-side scraping fallback. Spider is browser-extension-only.
- Audio/video/file extraction. Text + structured data only.
- Replacing the Automate or Chat tabs. Out of scope.

---

## Current implementation summary

| Concern | File | Notes |
|---|---|---|
| Extract tab UI | `src/sidepanel/components/ExtractTab.tsx` (44–422) | One 400-line component. Fields input + URL input + LLM call + table + exports. |
| LLM call | `ExtractTab.tsx:199–235` | Direct `fetch` to `settings.endpoint`. No tools, no streaming, no retry. |
| Response parser | `ExtractTab.tsx:245` | Regex `/\[[\s\S]*\]/` to find the JSON array. Brittle. |
| Error origin | `ExtractTab.tsx:247` | The "Could not parse extraction result" string. |
| Smart Detect | `ExtractTab.tsx:76–114` + `pattern-detect.ts` | Pulls top 3 repeating DOM patterns; click populates `sampleFields`. Works but not surfaced clearly in the UI. |
| Export CSV | `ExtractTab.tsx:266–277` | Joins headers, escapes quotes. Fine. |
| Export JSON | `ExtractTab.tsx:279–285` | Stringify + download. Fine. |
| Fields parsing | `ExtractTab.tsx:134, 180` | `fields.split(',').map(trim).filter(Boolean)` — the source of `shop name,,` bugs. |
| Rule-based extractors | `field-extract.ts:32` | Already has title/price/image/link/description/rating extractors. Reusable for fallback. |

## Architecture (target)

```
Popup UI (ExtractTab.tsx → split into smaller components)
   │
   │  ExtractJob = { mode, fields[], url?, icpId?, smartDetect? }
   ↓
Background worker (new — src/background/extractEngine.ts)
   │
   ├─→ Page collector       (content-script — trim DOM, capture text + links)
   ├─→ Field schema builder (Zod schema from fields[])
   ├─→ LLM client           (existing toolCallClient — JSON-mode prompt)
   ├─→ Validator            (Zod parse + auto-retry once + rule-fallback)
   ├─→ Row streamer         (port message per validated row)
   └─→ Exporter             (CSV / JSON)
   │
   ↑ progress events: 'collecting' | 'detecting' | 'extracting'
   │                  | 'validating' | 'exporting' | 'done' | 'error'
   ↓
Popup subscribes via chrome.runtime.connect — renders progress + streams rows.
```

Three rules:

1. **LLM never returns prose.** The prompt + (where supported) `response_format: { type: "json_object" }` forces JSON. Validation rejects anything else.
2. **Popup never blocks.** All heavy work runs in the service worker; popup just renders.
3. **Per-row streaming.** First validated row appears within ~2s; the rest stream in as they validate.

## Type contracts

```ts
// src/shared/extract-types.ts (new)

export type SpiderMode = 'current-page' | 'links' | 'icps';

export interface ExtractJob {
  mode:         SpiderMode;
  fields:       string[];      // tag-chip list, deduped, trimmed, lowercased
  url?:         string;        // single URL for 'current-page' if user overrode
  urls?:        string[];      // list for 'links' mode
  icpId?:       string;        // resolved ICP profile id for 'icps' mode
  smartDetect?: boolean;       // run schema-suggestion pass first
}

export interface ExtractRow {
  values:     Record<string, string | null>;
  sourceUrl:  string;
  confidence: number;          // 0..1, from validator
}

export type JobProgress =
  | { phase: 'collecting';  message: string }
  | { phase: 'detecting';   message: string; suggestedFields?: string[] }
  | { phase: 'extracting';  rowsSoFar: number; totalExpected?: number }
  | { phase: 'validating';  validated: number; skipped: number; failed: number }
  | { phase: 'streaming';   row: ExtractRow }
  | { phase: 'done';        validated: number; skipped: number; failed: number; elapsedMs: number }
  | { phase: 'error';       error: string; canRetry: boolean; rawOutput?: string };

export interface ICP {
  id:                string;
  name:              string;
  industries?:       string[];
  geo?:              string[];
  companySizes?:     string[];
  titles?:           string[];
  keywordsInclude?:  string[];
  keywordsExclude?:  string[];
}
```

---

## Engineering tickets

Organized by the four domains Ansh asked for: **Frontend**, **Extension Runtime**, **Extraction Engine**, **QA**. Each ticket has acceptance criteria and points to the file it touches.

### Phase P0 — Stop the bleeding (week 1)

Goal: fix the four user-visible failures. Ship in this order so each ticket reduces user pain.

#### FE-1 · Replace comma textbox with chip input
- **File**: `src/sidepanel/components/ExtractTab.tsx:127–142`
- **Build**: `<FieldsChipInput value={fields[]} onChange />` — Enter/Tab/comma/blur creates chip; Backspace on empty input removes last chip; auto-trim + dedupe + lowercase; max-length per chip 32 chars.
- **Done when**: `shop name,,contact,location` is structurally impossible; pasting a comma list still works (splits on commas).
- **Effort**: S

#### EE-1 · Replace prose-LLM call with JSON-mode + Zod validation
- **Files**: `ExtractTab.tsx:199–245` → moves to new `src/background/extractEngine.ts`
- **Build**:
  - Zod schema built from `fields[]` array → `z.array(z.object({ [field]: z.string().nullable() }))`.
  - Prompt rewritten: *"Return ONLY a JSON object with key `rows` containing an array. Each row has exactly these keys: …"*
  - For OpenAI/Gemini/supported providers send `response_format: { type: 'json_object' }`.
  - On parse failure: one auto-retry with stricter system message before surfacing error.
- **Done when**: parse failure rate < 5% across the smoke set (10 sites).
- **Effort**: M

#### EE-2 · Rule-based fallback for common fields
- **File**: `src/agent/field-extract.ts` (already exists, extend) + extractEngine.ts wires it in
- **Build**: if Zod validation fails twice, run rule-based extractors for `name`, `phone`, `email`, `address`, `url` against the trimmed DOM. Combine results into rows with `confidence: 0.5`.
- **Done when**: a page where the LLM completely fails still returns *some* rows for common fields.
- **Effort**: S (field-extract.ts already has most patterns)

#### RT-1 · Move extraction to background worker + progress port
- **Files**: new `src/background/extractEngine.ts`, new port name `EXTRACT_EVENTS_PORT` in `shared/messages.ts`
- **Build**: ExtractTab opens `chrome.runtime.connect({ name: 'extract.events' })` and posts an ExtractJob; engine streams `JobProgress` events back; cancel via `AbortController` exposed through a `stop` message.
- **Done when**: closing the popup mid-job does NOT kill extraction; reopening shows live progress; cancel works.
- **Effort**: M

#### FE-2 · Activity log + row streaming UI
- **File**: `ExtractTab.tsx` (split into ExtractTab + ExtractProgress + ResultsTable)
- **Build**: progress panel below the buttons shows phase + elapsed seconds + `Validated: N · Skipped: M · Failed: K`. Table renders rows as they stream in. First-row latency target: under 3s.
- **Done when**: user sees something change on screen at least every 800ms during a 10s extraction.
- **Effort**: M

#### FE-3 · Friendly errors with Retry / Copy Raw / Safe Mode
- **File**: ExtractTab.tsx (replaces line 247 banner)
- **Build**: new `<ErrorPanel>` component. Buttons:
  - **Retry** → reruns the same job.
  - **Copy raw output** → puts the LLM's raw string on the clipboard (debug aid).
  - **Run safe mode** → forces rule-based-only extraction (no LLM); always returns *something*.
- **Done when**: the string "Could not parse extraction result" never reaches the DOM again.
- **Effort**: S

#### QA-1 · Smoke matrix
- **File**: new `docs/qa/extract-smoke.md`
- **Build**: 10 representative URLs (Google search shops, Yelp listing, GitHub repo, Twitter profile, an e-commerce category page, etc.) × 2 models (Llama 3.3 + GPT-4o) = 20 cells. Each cell asserts: no parse-error banner, table renders, at least 50% cells non-null, CSV export downloads.
- **Done when**: 18/20 cells pass on a single afternoon's run.
- **Effort**: S

---

### Phase P1 — Polish (week 2)

#### FE-4 · Result polish
- **File**: ExtractTab.tsx → ResultsTable component
- **Build**:
  - Summary header: `14 rows · 11 validated · 3 partial · 0 failed · 4.2s`
  - Confidence badge per row (`high` ≥ 0.8, `medium` ≥ 0.5, `low` ≥ 0).
  - Source URL pill clickable in each row.
  - Empty cell rendering: replace `—` with a muted "not found" pill, hover shows reason.
- **Effort**: S

#### EE-3 · Smart Detect rebuild as schema suggester
- **Files**: `ExtractTab.tsx:76–114`, new `src/background/smartDetect.ts`
- **Build**: clicking Smart Detect runs an LLM call with `read_page` snapshot and prompt: *"Suggest 3–8 field names this page contains. Return a JSON array of strings only."* User clicks "Use these" → fields populated as chips. Currently it surfaces repeating DOM patterns only; this adds semantic field names.
- **Effort**: M

#### FE-5 · Saved field templates
- **File**: ExtractTab.tsx + chrome.storage.local
- **Build**: "Save as template" button next to chips. Templates listed in a dropdown for next time.
- **Effort**: S

#### EE-4 · Per-page caching
- **File**: `src/background/extractEngine.ts`
- **Build**: hash `{url, fields[]}` → store last result for 1h in chrome.storage.local. On hit, show cached rows in <100ms with a "cached · refresh" pill.
- **Effort**: S

#### RT-2 · Hard timeouts + cancel button
- **Files**: extractEngine.ts + ExtractTab.tsx
- **Build**: 30s per page, 5min total job. AbortController everywhere. Visible red `Cancel` button while job is running.
- **Effort**: S

---

### Phase P2 — New modes (week 3+)

#### FE-6 · Mode switcher (segmented control)
- **File**: ExtractTab.tsx top of component
- **Build**: three-segment control: **Current Page** / **Links** / **ICPs**. Subform swaps based on mode.
- **Effort**: S

#### EE-5 · Links mode — multi-page extraction
- **Files**: extractEngine.ts
- **Build**: accept `urls[]`, fetch each in a Background tab (use `chrome.tabs.create({ active: false })` then close), extract, stream rows. Concurrency 3.
- **Effort**: L

#### EE-6 · ICPs mode — profile-based scoring + filter
- **Files**: extractEngine.ts, new ICP CRUD in Settings
- **Build**: ICP type as defined above. For each extracted row, compute a fit score (LLM-based: pass row + ICP, return 0–1). Show as a third badge. Filter button: "Only show rows ≥ 0.6 fit".
- **Effort**: L

#### FE-7 · ICP manager UI
- **File**: new `src/sidepanel/components/ICPManager.tsx`
- **Build**: list, create, edit, delete ICPs. Stored in chrome.storage.local.
- **Effort**: M

#### QA-2 · Performance KPIs dashboard
- **File**: new `src/shared/telemetry.ts`, summary panel in Settings
- **Build**: track and surface: time-to-first-row, total time per 10 links, parse failure rate, valid row rate, retry rate, peak memory. Stored locally only.
- **Effort**: M

---

## Performance plan

Concretely, for time-to-first-row:

| Lever | Current | Target | Mechanism |
|---|---|---|---|
| Popup → background round-trips | 2 (LLM call + response) | 0 in popup | Background worker owns the loop. |
| LLM tokens per request | ~3000 (whole page text) | ~1200 | Trim nav/footer/aria-hidden before sending. |
| Token format | Free-form prose | JSON-mode | Structured output is faster *and* validated. |
| Pages per batch | Sequential only | 3–5 in parallel | `Promise.all` with concurrency limit. |
| First-row latency | Bound by total job | Bound by first page | Stream rows; don't wait for `Promise.all`. |
| Re-extraction of same page | Full re-run | Cache 1h | Hash `{url, fields}` → chrome.storage. |

## Open questions

- **Should ICP scoring use the same model as extraction, or a smaller cheaper one?** Recommend cheaper (Llama 8B / Phi-4) — scoring is a single-token classification task.
- **How does Links mode handle login walls?** Most likely: detect, skip, mark row as `skipped: auth_required`. Out of scope for P2; flag for P3.
- **Should Smart Detect run automatically on first paste of a URL?** Risk: extra LLM call before user has confirmed intent. Recommend: only on explicit button click.

## Rollout

- P0 ships as one batch — the four user-visible bugs are linked enough that shipping any one without the others is awkward (e.g. chip input without progress feedback still feels broken).
- P1 ships incrementally — each ticket is independent.
- P2 requires the user to confirm scope (Links + ICPs are big features). Recheck before starting.

## Where to start

**FE-1 (chip input) + FE-3 (friendly errors) ship together in the first PR.** They're both visible UI wins, both small, both fix complaints from the screenshots. EE-1 (JSON-mode + Zod) follows immediately after — it's the structural fix that makes everything else possible.

Estimated P0 total: **5 working days** for one engineer.
