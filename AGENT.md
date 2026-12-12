# Fish AI Client — Mandatory Agent Workflow & Verification Rules

Every AI coding agent modifying this repository **MUST** follow the checklist below before finishing any feature, bug fix, or release build.

---

## 1. Mandatory Pre-Check: Syntax Validation

After editing any JavaScript/ESM file, always run:

```bash
node --check backend.mjs && node --check local.mjs && node --check sdk-agent.mjs && node --check server.mjs && node --check electron/main.mjs && node --check local/bridge.js
```

Zero syntax errors are required before starting the server or running E2E tests.

---

## 2. Mandatory Full-Matrix E2E Test (3 Modes × 4 Formats)

Whenever you change **any** backend, bridge UI, upload/document parser, mode routing, model handling, or agent logic—and **always** before committing or cutting a release—you **MUST** start/restart the local server (`npm start` on `http://localhost:3100`) and run the full 12-cell end-to-end verification matrix:

```bash
npm run test:matrix
npm run test:read-image
```

(`scripts/test-modes-matrix.mjs` + `scripts/test-read-image-e2e.mjs` — verifies both user-upload 3×4 matrix AND Claude Agent SDK `Read`-tool local image delivery across Main Agent, Sub-agent, parallel Reads, and Session Resume)

### What the Matrix Must Verify (All 12 Cells Must Pass)

| Mode | Text (`TXT-6102`) | Image PNG (`IMG-7429`) | PDF (`PDF-8314 / Ocr`) | Word `.docx` (`DOCX-9527 / 48600`) |
|---|---|---|---|---|
| **Chat (`对话`, default, no working dir)** | Upload N/A + accurate read | HTTP 200 upload + accurate visual read | HTTP 200 upload + accurate text/PDF read | HTTP 200 upload/convert + accurate DOCX read |
| **Work (`工作`, folder + Claude Agent SDK)** | `x-code-mode: 1` + accurate read | HTTP 200 upload + multimodal image read | HTTP 200 upload + PDF read | HTTP 200 upload/convert + DOCX read |
| **Design (`设计`, live Artifacts preview)** | `x-design-mode: 1` + live Artifact iframe | Upload + read + live Artifact iframe | Upload + read + live Artifact iframe | Upload + read + live Artifact iframe |

### Strict Pass Criteria
- **12 / 12 PASSED**
- **`pageErrors = 0`**
- All temporary test conversations created by the script are automatically deleted at the end of the run.
- If **any** cell fails, diagnose and fix the root cause, restart the server, and re-run `npm run test:matrix` until all 12/12 pass.

---

## 3. Sub-Agents & Pro Quota Invariants

Whenever touching sub-agents, `/v1/balance`, `/agent/plan`, or mode prompts, also verify:

1. **Chat Mode Agentic Ability (No Working Directory)**:
   - Default `对话` (Chat) mode must remain fully agentic (`web_search`, `web_fetch`, `artifacts`, parallel `spawn_subagent`) without requiring a local working directory.
   - Fish School (`鱼群`) status strip above the composer and the click-to-inspect Sub-agent Detail Modal must work in **both** Chat and Work modes.
2. **Work Mode Non-Blocking Sub-Agents**:
   - Sub-agents launched in Work mode run in the background without blocking discussion with the main agent.
3. **Balance-Verified Pro Tier (`> ¥100 RMB` Rule)**:
   - Standard users (`<= ¥100 RMB` cumulative recharge): **max 2** parallel sub-agents.
   - Pro users (`> ¥100 RMB` cumulative recharge, converted at `1 USD = 7.2 RMB`, i.e., `credit_limit_usd > $13.89`, or explicit RMB field `> 100`, or `billing_mode === 'unlimited'`): **max 5** parallel sub-agents.
   - **Never allow client-side spoofing**: `POST /_local/api/agent/plan` must only re-verify against `/v1/balance` and must never accept a manual override.

---

## 4. Mandatory Bilingual Tutorial & UI Sync

Whenever you add, change, or remove user-facing features, modes, quotas, shortcuts, or settings:

1. **Update `local/tutorial.html`** (both **中文** [default] and **English** sections) so the in-app User Guide always reflects the exact current behavior.
2. **Maintain ZH/EN Bilingual Parity** across `local/bridge.js`, `local/settings.html`, `local/usage.html`, `local/announcements.html`, and `local/tutorial.html` (default language: **`zh`**).
3. **Never write unconditional DOM text/attribute mutations inside `MutationObserver`** in `local/bridge.js` — always guard with equality checks (`!== target`) to prevent infinite observer loops / UI freezes.

---

## 5. Packaging, Git & Release Hygiene

- **Never commit** `.env`, `data/`, `logs/`, `.claude/`, `page.html`, `layout.json`, or API keys.
- **Check runtime dependencies**: Any package imported at runtime by `server.mjs`, `backend.mjs`, `local.mjs`, `sdk-agent.mjs`, or `electron/main.mjs` **MUST** be listed in `package.json` `"dependencies"` (not just `devDependencies`) so packaged `.dmg` / `.exe` builds never crash with `ERR_MODULE_NOT_FOUND`.
- **Mainland China GitHub Release Mirrors**: Prefer clean, non-throttled mirrors (`https://edgeone.gh-proxy.org/`, `https://hk.gh-proxy.org/`, `https://v4.gh-proxy.org/`, `https://gh-proxy.com/`, `https://github.ihnic.com/`). Do **not** use `ghfast.top`.
