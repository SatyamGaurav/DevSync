# RotSac | React + Firebase + Express (MVC-style backend)

Single Git repository, two independently deployable applications. The previous vanilla HTML/JS implementation and unused runner-sandbox.html have been removed. Active React styles, CodeMirror assets, autocomplete, Firebase rules and application behavior are retained.

## Layout
- `frontend/` — React/Vite, editor, browser execution, Firebase Web SDK; Netlify publishes `frontend/dist/`.
- `backend/` — Express API, Firebase Admin SDK, invitations, local compiler, Node tests. API-only, no static site serving.
- `firebase/firestore.rules` — unchanged rules from the Firebase Fixes revision; `firebase.json` points to them.
- `netlify.toml` — root deployment settings for frontend.

## Backend architecture

```text
backend/src/
  index.js           Server startup (port and host)
  app.js             Express application and middleware registration
  config/            Firebase Admin initialization
  routes/            API routing by feature
  controllers/       Request handlers: health, users, projects, invitations,
                     execution and collaboration
  middleware/        Auth, CORS, security headers, rate limits, async/errors
  models/            Local development store and project authorization lookup
  services/          Invitation transactions, SSE relay, code runner and Python helper
  views/             JSON health/error response presenters (no server-rendered HTML)
  utils/             Recursive syntax checker
```

Request path: /api → verified identity → feature route → controller → service → Firestore or JSON/SSE.

## 1. Migrate your existing Firebase setup
Use your existing Firebase project (e.g. rotsac-39634). Copy your old `.env.local` into `frontend/.env.local`, and old `.env` plus `service-account.json` into `backend/`. Keep private credentials out of Git and the frontend. If starting from scratch, copy each folder's `.env.example` to its corresponding file. Enable Email/Password and Google in Firebase Authentication and add localhost and the eventual Netlify domain to Authorized domains. Use the existing Cloud Firestore database. If you have not already published the latest fixed rules, review and publish `firebase/firestore.rules` in the console; do not replace with test-mode rules. No database migration is required by the folder restructure.

## 2. Local development (Node 24.12+)
Run these commands from the repository root in separate terminals:

```sh
cd backend
npm ci
npm start
```

```sh
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173 and http://127.0.0.1:3000/api/health (expect `firebase: true`). Keep `VITE_API_BASE_URL=` blank in frontend/.env.local; Vite proxies `/api` to 127.0.0.1:3000. Backend `.env` should contain:

```dotenv
FIREBASE_PROJECT_ID=YOUR_PROJECT_ID
FIREBASE_SERVICE_ACCOUNT_PATH=./service-account.json
PORT=3000
HOST=127.0.0.1
ALLOWED_ORIGINS=http://localhost:5173
```

The frontend `.env.local` contains the six `VITE_FIREBASE_*` public web configuration values and `VITE_API_BASE_URL`. See each folder's `.env.example`.

## 3. Deploy backend (Render or equivalent Node host)
Push the repository to GitHub after confirming that no `.env`, `.env.local` or private key files are tracked. Create a Render Web Service with Root Directory `backend`, build `npm ci`, start `npm start`, Node 24.12+ and health check `/api/health`. Set these host-only environment variables:

```dotenv
NODE_ENV=production
HOST=0.0.0.0
FIREBASE_PROJECT_ID=YOUR_PROJECT_ID
FIREBASE_SERVICE_ACCOUNT_JSON=YOUR_PRIVATE_JSON_CONTENT
ALLOWED_ORIGINS=https://YOUR_SITE.netlify.app
```

Use the host-assigned PORT. Prefer managed credentials if available. Copy the actual HTTPS backend origin (no `/api` suffix) after deployment. Do not put the Admin key on Netlify or in `VITE_` variables.

## 4. Deploy frontend (Netlify)
Import the same Git repository. Root `netlify.toml` specifies base `frontend`, build `npm run build`, publish `dist` relative to base, Node 24.12.0 and SPA rewrite. Set the six public `VITE_FIREBASE_*` environment variables plus `VITE_API_BASE_URL=https://YOUR_BACKEND_HOST` in Netlify. Deploy. Authorize the actual Netlify hostname in Firebase Authentication and set the backend's `ALLOWED_ORIGINS` to the site's HTTPS origin. Redeploy after env changes.

## 5. Verification and limitations
- From `backend/`: `npm run check` and `npm test` (execution tests require a running Docker engine with the images listed in backend/src/services/runner.js already pulled). Some collaboration tests model payloads rather than exercise live Firebase.
- From `frontend/`: `npm run build`; optional `python tests/test_browser_autocomplete.py` requires Playwright and Chromium at the configured path.
- Manually verify Google/email signup, member ID, project creation, rename, save/reload, delete/modal close, invitations with two accounts, role enforcement, revocation, presence and file revisions.
- The hosted IDE runs JavaScript and Python in a fresh worker inside a sandboxed iframe. Python loads a pinned Pyodide WebAssembly distribution. HTML preview uses a separate iframe.
- In the hosted IDE, Run code sends the active source buffer and standard input for C, C++, Java, Go, and Rust to Compiler Explorer’s public API. RotSac opts out of diagnostic source retention. Compiler Explorer has its own availability and [privacy policy](https://godbolt.org/#privacy). The hosted IDE runs single files with standard libraries. The Render API keeps its native execution route disabled in production.
- Netlify Deploy Previews call the backend origin in `VITE_API_BASE_URL` directly. Set it to `https://devsync-mcm0.onrender.com` for RotSac in each applicable Netlify build context. On Render, include `https://rotsac-vgit.netlify.app` in `ALLOWED_ORIGINS` to allow that site and its numbered preview aliases and deploy permalinks. Google OAuth also requires an authorized Firebase domain.
- Cloud collaboration uses saved-file synchronization and presence; not a CRDT or true concurrent keystroke editing. No security audit or live cloud integration test is implied by restructuring.

## Collaboration and owner approval

Contributors draft edits to existing files in all projects. Save for Review and the editor save shortcut open the submission form. The owner manages the approved tree and can save directly or approve a contributor submission. The workspace autosaves each draft separately. Live Collaboration shows project members, active files and read-only draft previews. Presence uses a Firestore document per browser tab and hides a session after its heartbeat expires.

| Firestore path | Purpose |
| --- | --- |
| `projects/{projectId}/nodes/{fileId}` | Approved files and folders |
| `projects/{projectId}/drafts/{uid}/files/{fileId}` | Draft content, base content and base revision |
| `projects/{projectId}/presenceSessions/{sessionId}` | Tab, active file, cursor and selection |
| `projects/{projectId}/reviews/{reviewId}` | Immutable single-file submission and review status |
| `projects/{projectId}/reviews/{reviewId}/runs/{runId}` | Owner-only output results associated with the review and exact input |
| `users/{uid}/notifications/{id}` | Recipient-only decisions and read state |

The author can run either submitted version or both with the same input. The comparison uses the same runtimes as the workspace Run action. Elapsed time includes startup and provider latency. The runner does not report memory usage. The exporter supports one existing file at a time. Draft file tree operations and multi-file execution are pending.

`POST /api/projects/:projectId/reviews/:reviewId/decision` accepts a verified Firebase ID token and `{decision, comment}`. The transaction verifies ownership and the current approved revision, then records the new file revision, review decision and recipient notification. A stale base returns HTTP 409. The review screen shows the current approved file beside the submission. Rejection and requests for changes require a reason.

## Isolated verification

Use Node 24.12 or later, Firebase CLI, Java and the frontend and backend npm dependencies. The emulator configuration uses Firestore port 8086 and Auth port 9099. Install `firebase` and `@firebase/rules-unit-testing` for the rules test. If installed in a tooling directory, set `ROTSAC_TEST_DEPS` to that directory’s absolute `package.json` path. The browser test uses Python Playwright and Chromium. Set `CHROMIUM_PATH` to the browser executable when needed.

```sh
firebase --config firebase.emulators.json emulators:exec --only firestore,auth --project demo-rotsac \
  'node firebase/tests/review-rules.mjs && node firebase/tests/review-api.mjs && bash firebase/tests/run-browser.sh'
```

The suite uses disposable accounts and projects. Before a release, verify the existing Netlify and Render deploys independently, since they can serve different commits. Verify a frontend preview against an isolated Firebase project and compatible API. Release the backend and compatible rules before publishing the frontend. To roll back, restore the verified deploys and compatible rules while preserving existing draft and revision data.

For isolated local execution, set `VITE_LOCAL_CONTAINER_RUNNER=true` and select the Docker runtime for JavaScript or Python. Leave the input field empty to type into the terminal after starting the program. Use EOF for programs that read until the input stream closes. Pre-filled input runs as a batch. Docker runs with network access disabled, a read-only root filesystem and resource limits. Set `ROTSAC_DOCKER_BIN` and `DOCKER_HOST` in the backend environment when using a dedicated VM. The hosted compiler and browser runtimes remain available.

Go recompiles its standard library in each fresh container unless you build the optional local cache image. Build it with `docker build -t rotsac-go-runner:1.23 -f backend/docker/go-runner.Dockerfile backend/docker`, then set `ROTSAC_GO_IMAGE=rotsac-go-runner:1.23` in the backend environment. Each run copies the trusted cache into its own temporary filesystem.

## Architecture document
See `docs/RotSac_MVC_Architecture.pdf` for topology, module inventory, REST API, Firestore schema, workflows, deployment and verification.

### Email verification rollout

Email/password sign-in requires an `emailAccess/{uid}` record matching the signed-in email.
The API creates it after consuming a five-minute OTP in a Firestore transaction. Google sign-in requires a verified Google token and an existing RotSac user document. Explicit Google signup creates that document through the Admin API. The OTP verifier,
rate buckets and access records are server-owned. No production setting is changed by the
migration script unless explicitly run with `--apply`.

For staging, verify a sender domain you already control in Resend and set
`RESEND_API_KEY` (sending permission), `ROTSAC_OTP_FROM` (a sender at that domain),
and `ROTSAC_OTP_SECRET` (an independent random secret of at least 32 bytes) on the
staging backend. Keep these settings server-side. Test real delivery and entry with a
dedicated inbox before promoting. The emulator suites intercept delivery locally.

Before deploying the stricter API and rules to an existing installation, audit and
migrate existing active password users with RotSac profiles. From `backend`, with
the intended Firebase Admin environment selected and `ROTSAC_LEGACY_ACCOUNT_CUTOFF`
set to the approved UTC cutover timestamp, run `node scripts/grant-existing-email-access.js`
to report eligible accounts. After verifying the project and cutoff, rerun with
`--apply`. Users created after that cutoff verify through OTP. Take a copy of the
current Firestore rules and published deploy references before rollout. Configure
Firestore TTL on `expiresAt` for `emailOtpChallenges` and `emailOtpRates` where supported.
Expiration is enforced by the API even when Firestore TTL cleanup is disabled.
