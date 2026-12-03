#!/usr/bin/env bash
set -euo pipefail
node firebase/tests/browser-fixtures.mjs
logs=$(mktemp -d)

FIREBASE_PROJECT_ID=demo-rotsac HOST=127.0.0.1 PORT=3000 node backend/src/index.js > "$logs/api.log" 2>&1 &
backend_pid=$!
VITE_FIREBASE_API_KEY=demo-key VITE_FIREBASE_AUTH_DOMAIN=demo-rotsac.invalid VITE_FIREBASE_PROJECT_ID=demo-rotsac VITE_FIREBASE_APP_ID=demo-app npm --prefix frontend run dev -- --host 127.0.0.1 --strictPort > "$logs/frontend.log" 2>&1 &
frontend_pid=$!
trap 'status=$?; kill "$backend_pid" "$frontend_pid" 2>/dev/null || true; if (( status != 0 )); then cat "$logs/api.log" "$logs/frontend.log"; fi' EXIT
for server in http://127.0.0.1:5173/ http://127.0.0.1:3000/api/health; do
  for attempt in {1..30}; do
    if curl --noproxy '*' -fsS "$server" >/dev/null 2>&1; then break; fi
    sleep .3
  done
  curl --noproxy '*' -fsS "$server" >/dev/null
done
python frontend/tests/test_browser_collaboration.py
