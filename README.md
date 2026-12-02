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

Request path: `/api` -> routes and shared middleware -> controller -> services/models or Firestore -> JSON/SSE response. React continues to own all page views. Some existing Firestore operations remain in controllers to preserve their behavior. All API paths, Firebase rules and deployment settings are unchanged. `backend/tests/api_smoke.test.js` starts a separate credential-free API process to exercise HTTP routing and local project CRUD; run it with installed dependencies using `node --test tests/api_smoke.test.js` from backend. The 15 existing selected unit/model tests passed; HTTP smoke testing could not run in the packaging environment because dependencies are unavailable offline and Node 22 is installed instead of Node 24.12+.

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
- From `backend/`: `npm run check` and `npm test` (native language tests require installed runtimes and compilers; run trusted code only). Some collaboration tests model payloads rather than exercise live Firebase.
- From `frontend/`: `npm run build`; optional `python tests/test_browser_autocomplete.py` requires Playwright and Chromium at the configured path.
- Manually verify Google/email signup, member ID, project creation, rename, save/reload, delete/modal close, invitations with two accounts, role enforcement, revocation, presence and file revisions.
- The hosted IDE runs JavaScript and Python in a fresh worker inside a sandboxed iframe. Python loads a pinned Pyodide WebAssembly distribution. HTML preview uses a separate iframe.
- In the hosted IDE, Run code sends the active source buffer and standard input for C, C++, Java, Go, and Rust to Compiler Explorer’s public API. RotSac opts out of diagnostic source retention. Compiler Explorer has its own availability and [privacy policy](https://godbolt.org/#privacy). The hosted IDE runs single files with standard libraries. The Render API keeps its native execution route disabled in production.
- Netlify Deploy Previews proxy authenticated API calls to the configured Render origin. Set the Firebase variables and VITE_API_BASE_URL in the preview build context. Google OAuth also requires an authorized Firebase domain.
- Cloud collaboration uses saved-file synchronization and presence; not a CRDT or true concurrent keystroke editing. No security audit or live cloud integration test is implied by restructuring.
- Package lockfiles were regenerated offline from the supplied lockfile. The packaging environment uses Node 22, not the required Node 24.12+; full npm installation/build and live Firebase testing require your machine.

## Owner approval

Publish the matching Firestore rules before rolling out the review UI. Existing projects retain their permissions until their owner turns on review in the workspace. Activation is one-way, so an old client or a collaborator cannot turn reviews off and write directly to approved files. Owners can still edit files directly and restore a previous version through History. Editors in a protected project can save private drafts and submit changes to existing files. Owners manage the approved file tree.

The review screen lists pending contributions in the workspace and compares code and real execution results using the same input. Times are end-to-end measurements. Memory is unavailable from the current runner. Approval writes the new file revision, immutable history and review decision in one Firestore transaction. Rules reject a stale proposal.

Local rule tests require Firebase CLI, the Firestore emulator, and the Firebase SDK plus `@firebase/rules-unit-testing`. Use project ID `demo-rotsac` and point `ROTSAC_RULES` to `firebase/firestore.rules` when running `firebase/tests/review-rules.mjs`. The development app connects to local emulators for the same demo project (Auth on 9099 and Firestore on 8086).

## Architecture document
See `docs/RotSac_MVC_Architecture.pdf` for topology, module inventory, REST API, Firestore schema, workflows, deployment and verification.
