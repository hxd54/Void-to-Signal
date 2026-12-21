# Void → Signal (by HXD)

An interactive spatial brain-dump organizer. Sweep a glowing cursor flashlight across scattered thoughts in the dark, then ignite the canvas to snap chaos into a wired constellation of clusters, nodes, and actionable next steps.

## Key Architecture

- **Zero API calls on load**: The flashlight beam, scattered fragments, physics layout, dragging, pan/zoom, filtering, caching, and exports (Markdown, JSON, high-DPI PNG) all run 100% client-side.
- **3-tier zero-failure synthesis waterfall (`POST /api/synthesize`)**:
  1. **Tier 1 (`gemini-3.5-flash-lite`)** — Fast structured JSON via `@google/genai` Interactions API (`thinking_level: "minimal"`, `store: false`, 9s timeout).
  2. **Tier 2 (`gemma-4-26b-a4b-it`)** — Automatic fallback via `generateContent` with defensive JSON fence-stripping and outer `{ ... }` extraction (12s timeout, no tight `maxOutputTokens` cap so thinking tokens never truncate output).
  3. **Tier 3 (Local Deterministic Clusterer)** — Offline heuristic engine running in the browser with zero network calls whenever `Local-Only (No AI)` is toggled, the user is offline, `GEMINI_API_KEY` is unset, or AI quotas are resting.
- **Safeguards & Resilience**:
  - `app.set("trust proxy", 1)` for accurate per-IP rate limiting behind Cloud Run / reverse proxies (max 6 requests/minute/IP).
  - `express.json({ limit: "32kb" })` body limit and strict `zod` validation on both requests and AI responses (`min(1)` cluster / `min(1)` node floor for short inputs; truncation, caps, and invalid-edge filtering in post-processing).
  - Missing `GEMINI_API_KEY` never crashes startup — returns HTTP 200 `{ fallback: true, reason: "no_key" }` so the client falls back cleanly.
  - 60-second in-memory per-model circuit breaker after any HTTP `429` plus abort-safe timeout handling.
  - Client-side SHA-256 hash caching (up to 15 maps) and automatic `localStorage` persistence of layouts and checked-off actions.

## Privacy Note

Tier 1 passes `store: false` on `@google/genai` (`>= 2.31.0`). Note that `store: false` only controls paid-tier request logs and **does not override free-tier data-use terms**. Avoid pasting passwords or sensitive private information, or toggle **Local-Only (No AI)** to skip `/api/synthesize` completely.

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Optional: create a `.env` file based on `.env.example` and add your Gemini API key:
   ```env
   GEMINI_API_KEY="your-gemini-api-key"
   ```
   *(The app works immediately even without a key by falling back cleanly to the local clusterer.)*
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
Deploy with `npm run build` as the build command and `npm start` (`node server.js`) as the start command. Set `GEMINI_API_KEY` as a runtime secret and keep `PORT` managed by Cloud Run (`3000` default). The server enables `app.set("trust proxy", 1)` for accurate client IP rate limiting behind Cloud Run's proxy.

### Vercel
Deploy the frontend via Vite (`npm run build`, output directory `dist`) and expose `POST /api/synthesize` as a serverless function reusing `shared/schema.ts` and the Tier 1 → Tier 2 logic from `server/index.ts`. Set `GEMINI_API_KEY` in the project's Environment Variables panel.

## Keyboard & Touch Controls

- **Desktop**: Move mouse to sweep the flashlight · Press `L` to toggle Floodlight · Double-click empty space to Ignite · Drag nodes or background to pan · Scroll to zoom.
- **Mobile**: Drag to sweep the flashlight (single-tap moves beam only so you never misfire) · Tap **Ignite & Organize** to synthesize · Pinch/zoom buttons to navigate the constellation.
