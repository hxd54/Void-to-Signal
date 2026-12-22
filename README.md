# Void → Signal (by HXD)

An interactive, account-free spatial brain-dump organizer. Write or speak scattered thoughts, sweep a warm spotlight across them in the dark, and organize them into a clean wired constellation of Actions, Routines, Ideas, Questions, Blockers, and Notes.

## Key Architecture

- **100% account-free & zero API calls on load**: The spotlight, physics layout, Map & List views, dragging, pan/zoom, filtering, routines, checklists, Focus 15m timer, caching, backups, and exports (Markdown, JSON, `.ics` calendar, high-DPI PNG) run completely in the browser.
- **3-tier zero-failure synthesis waterfall (`POST /api/synthesize`)**:
  1. **Tier 1 (`gemini-3.5-flash-lite`)** — Fast structured JSON via `@google/genai` Interactions API (`thinking_level: "minimal"`, `store: false`, 9s timeout).
  2. **Tier 2 (`gemma-4-26b-a4b-it`)** — Automatic fallback via `generateContent` with defensive JSON extraction (12s timeout).
  3. **Tier 3 (Local Deterministic Clusterer)** — Offline heuristic engine running in the browser with zero network calls whenever **Local-Only** is enabled, the user is offline, `GEMINI_API_KEY` is unset, or AI quotas are resting.
- **Safeguards & Resilience**:
  - `app.set("trust proxy", 1)` for accurate per-IP rate limiting behind Cloud Run / reverse proxies (max 6 requests/minute/IP).
  - `express.json({ limit: "32kb" })` body limit and strict `zod` validation on requests, AI responses, and imported JSON files.
  - Missing `GEMINI_API_KEY` never crashes startup — returns HTTP 200 `{ fallback: true, reason: "no_key" }` so the client falls back cleanly.
  - Client-side SHA-256 hash caching (up to 15 maps) and graceful `QuotaExceededError` handling with a warning to download a backup.

## Saving, Backup & Restore (No Login Needed)

Maps are saved automatically in your browser through a dedicated storage adapter (`src/utils/storageAdapter.ts`) backed by `localStorage` today, with clean interfaces so an optional cloud sync adapter can be added later without rewriting UI components.

Because clearing site data or long inactivity in Safari can remove browser storage, **Void → Signal v1** includes full offline Backup & Restore:

- **Backup All Maps (.json)**: Open **Saved Maps** and click **Backup All Maps (.json)** to download all saved maps as a single dated file (`void-signal-backup-YYYY-MM-DD.json`).
- **Import JSON**: Available inside **Saved Maps** and **Export & Backup**. Accepts both single exported map `.json` files and full backup bundles (`{ app: "void-signal", version: 1, maps: [...] }`).
- **Restore from backup**: Available directly on the **Intro** screen so returning users on a fresh or cleared browser can reload their maps in one tap.
- **Safety checks**: Imports enforce a 2 MB file limit, strict JSON parsing, `migrateGraph()` schema validation, self-loop/dangling-edge stripping, and collision-safe IDs (`(Imported)` suffix when titles match) so existing maps are never silently overwritten.

## Privacy Note

Tier 1 passes `store: false` on `@google/genai` (`>= 2.31.0`). Note that `store: false` only controls paid-tier request logs and **does not override free-tier data-use terms**. Avoid pasting passwords or sensitive private information, or toggle **Local-Only** to skip `/api/synthesize` and `/api/transcribe` completely (zero network calls).

## v1 Launch & Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Optional: copy `.env.example` to `.env` and set your Gemini API key:
   ```env
   GEMINI_API_KEY="your-gemini-api-key"
   ```
   *(The app runs out of the box without a key by falling back cleanly to the local clusterer.)*
3. Start the full-stack development server (Express + Vite middleware on port 3000):
   ```bash
   npm run dev
   ```
4. Build and run in production mode:
   ```bash
   npm run build
   npm start
   ```

## Deploying

### Cloud Run
Deploy with `npm run build` as the build command and `npm start` (`node server.js`) as the start command. Configure `GEMINI_API_KEY` as a runtime secret and let Cloud Run manage `PORT` (defaults to `3000`). `app.set("trust proxy", 1)` is already enabled for accurate client IP rate limiting.

### Vercel
Deploy the frontend via Vite (`npm run build`, output directory `dist`) and expose `POST /api/synthesize` (and optionally `POST /api/transcribe`) as serverless functions reusing `shared/schema.ts` and the logic in `server/index.ts`. Set `GEMINI_API_KEY` in the project's Environment Variables panel.

## Controls

- **Desktop**: Move cursor to sweep the light · `V` switches Map/List · `C` toggles Connect mode · `F` fullscreen · `L` floodlight · Double-click empty space to add or organize · Scroll/trackpad to pan & zoom.
- **Mobile**: Use the bottom bar (`Map`, `List`, `+ Add`, `More`), pinch to zoom, drag with one finger to pan, and tap any card to open its bottom sheet for editing, linking, sub-tasks, and Focus 15m.
