# Local run notes

Run: `npm start` (or `node server.mjs`) -> http://localhost:3100  (`PORT=8080 npm start` to change).
Routes like `/new`, `/chat/<id>`, `/projects` all serve the captured `page.html`.
Original captured files are never modified; host rewriting happens in memory only.

## Works (verified with headless Chromium, `npm run probe -- <url>`)
- The real Claude UI shell boots from the captured JS/CSS/fonts/SVGs: sidebar, nav, composer ("You're here!" screen).
- No requests leave the machine: asset hosts, `a.claude.ai`, and Datadog are all redirected/blocked locally.

## Backend (backend.mjs) - added after the first version of these notes
Reads `.env` (ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN / ANTHROPIC_MODEL; never committed).

### Dynamic model discovery
The model catalog is probed from the upstream instead of being fixed: on startup (never blocking)
and hourly, `refreshModelCatalog()` first tries `GET <base>/v1/models` (the relay exposes an
Anthropic-shaped `{data:[{id,display_name}],has_more,last_id}` listing); if that route 404s it falls
back to tiny `max_tokens:1` per-model probe completions (concurrency 4, 8s timeout). 400/404/422 =
model unavailable, 401/403 = auth (abort), 429/408/5xx/network = transient (never removes a model).
Results cache to `data/model-probe.json` so restarts/offline starts serve the last known list; total
failure falls back to the static catalog. Upstream models missing from the static spec list (e.g.
`swe-2`, `minimax-m4`) are auto-added as overflow entries with generated names, observed effort
options, and correct wire suffixing (`bare` ids never get an effort suffix). If the selected model
is unavailable, completion resolution falls back to the configured default/first available model
without erasing the persisted selection. Status + a Refresh button live in Settings > Models
(`POST /_local/api/settings/models/refresh`).
- `/edge-api/bootstrap[/<org>/app_start]` returns a fixed local account -> app boots logged in ("Local - Free").
- `POST /api/organizations/<org>/chat_conversations/<id>/completion` calls `<BASE_URL>/v1/messages` (streaming),
  translates it to claude.ai-style SSE, keeps history in `data/conversations.json` (git-ignored).
- Conversation list / get / rename / delete / title are implemented. Verified against the real relay and with a fake upstream (`tools/mock-upstream.mjs`).
- Upstream errors (e.g. 429) are passed through to the UI.

## The relay requirement (important)
Some Anthropic-compatible relays require requests whose `system` prompt is a **list** whose first block is the
Claude Agent SDK identity. Without it such relays may
answer 429 `rate_limit_error` / 503 "Session account unavailable" even with a valid token. `backend.mjs` sends that block (+ a persona block) on every relay call.
If you switch to a normal Anthropic endpoint this block is omitted automatically.

## Missing chunks - resolved (with your approval)
The capture lacked ~236 lazy-loaded files (message list etc.). They were downloaded from the official public asset host
into `assets-extra/` (mirrors the URL path; original captured files are untouched and always win). Re-run
`node tools/fetch-missing.mjs` if the app logs new misses in `logs/missing-assets.log`.
Chat rendering is verified end-to-end (user bubble, streamed markdown reply, history in sidebar).
Still 404 (harmless): `/cdn-cgi/challenge-platform/.../main.js` (Cloudflare), `/isolated-segment.html` (analytics).

## Known gaps
- `/settings/*` and `/code` (cloud container environments) are not implemented; temporary chat (`is_temporary`) is skipped.
- Now implemented in `server.mjs` + `backend.mjs` + `artifact-sandbox.html`:
  - Model selector, Effort levels (`low`/`medium`/`high`/`xhigh`/`max`), `-fast` / `-alt` / Gemini 4 unified relay models (`https://fishapi.kdns.fr`), `.env` hot-reloading (`npm run set-key`).
  - Live Artifacts preview (`artifacts` tool + local cross-origin sandbox on `http://localhost:3101` supporting HTML, React/JSX, SVG, Mermaid, Markdown, Code) AND `/artifacts` gallery populated from local conversations.
  - File & Image uploads (`/api/:org/upload`, `/convert_document`, `/api/:org/files/:id/preview`, stored in `data/uploads/`, sent multimodally to `/v1/messages`).
  - Live Web Search & Web Fetch (`web_search` via Bing RSS + `web_fetch`, native expandable source cards).
  - Full local Projects (`/projects`, `/project/:id`, custom `prompt_template` instructions, project docs & uploaded files persisted in `data/projects.json` and injected into system prompt on project chats).
  - View all (`/recents`) with search, filtering, pagination, and bulk delete; Customize (`/customize`) with clean local stubs.
  - English-only UI (`en-US` forced; Language switcher and View all plans / Upgrade items hidden).
  - Thinking blocks streaming, `retry_completion`, and real `AbortController` on `/stop_response`.

## Skipped (not rebuilt) - needs a backend, or was never captured
1. **Backend API (the main blocker).** The UI calls these, which only exist on claude.ai; the server answers 501:
   - `GET /edge-api/bootstrap?...`  (account, org, feature flags, chat list) -> sidebar stays a loading skeleton
   - `GET /edge-api/client-health/check?...`
   - Chat/completion endpoints (sending a message currently ends on "Can't reach Claude").
   - Telemetry (`/api/event_logging/v2/batch`, Datadog RUM) is answered with 204 and dropped.
   Every unhandled call is logged to `logs/api-requests.log` - that is the spec for the future API layer.
2. **45 lazy-loaded files never captured** (they were not loaded during the original capture), so they 404.
   Full list: `logs/missing-unique.txt` (regenerate by browsing; see `logs/missing-assets.log`). Includes:
   - ~42 feature chunks `/claude-ai/v2/assets/v1/c*.js` (loaded on demand by features not opened at capture time)
   - `/claude-ai/v2/assets/rumEncoder.worker-*.js` (telemetry worker, harmless)
   - `/cdn-cgi/challenge-platform/scripts/jsd/main.js` (Cloudflare bot script, harmless)
   - `/isolated-segment.html` (analytics iframe, harmless)
   Features behind the ~42 chunks will not open until those files are supplied.
3. Raw captured HTML (`page.html`) and `layout.json` are git-ignored; the packaged app uses the sanitized `local/app-shell.html`.

## Housekeeping
- `page.html`/`layout.json` contain account-specific data from the capture; they are untracked - review before committing/sharing.
