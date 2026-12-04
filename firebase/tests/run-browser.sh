#!/usr/bin/env bash
set -euo pipefail
frontend_port=${ROTSAC_TEST_FRONTEND_PORT:-5173}
api_port=${ROTSAC_TEST_API_PORT:-3000}
export ROTSAC_TEST_FRONTEND="http://127.0.0.1:$frontend_port"
export ROTSAC_TEST_API="http://127.0.0.1:$api_port"
node firebase/tests/browser-fixtures.mjs
logs=$(mktemp -d)

export ROTSAC_TEST_MAIL="$logs/email.json"
ALLOWED_ORIGINS="$ROTSAC_TEST_FRONTEND" FIREBASE_PROJECT_ID=demo-rotsac HOST=127.0.0.1 PORT="$api_port" \
  ROTSAC_OTP_SECRET=isolated-test-only-otp-secret-1234567890 RESEND_API_KEY=test-only \
  ROTSAC_OTP_FROM=otp@example.test node -r ./firebase/tests/mock-email-provider.cjs backend/src/index.js > "$logs/api.log" 2>&1 &
backend_pid=$!
VITE_API_BASE_URL="$ROTSAC_TEST_API" VITE_FIREBASE_API_KEY=demo-key VITE_FIREBASE_AUTH_DOMAIN=demo-rotsac.invalid VITE_FIREBASE_PROJECT_ID=demo-rotsac VITE_FIREBASE_APP_ID=demo-app npm --prefix frontend run dev -- --host 127.0.0.1 --port "$frontend_port" --strictPort > "$logs/frontend.log" 2>&1 &
frontend_pid=$!
trap 'status=$?; kill "$backend_pid" "$frontend_pid" 2>/dev/null || true; if (( status != 0 )); then cat "$logs/api.log" "$logs/frontend.log"; fi; rm -rf "$logs"' EXIT
for server in "$ROTSAC_TEST_FRONTEND/" "$ROTSAC_TEST_API/api/health"; do
  for attempt in {1..30}; do
    if curl --noproxy '*' -fsS "$server" >/dev/null 2>&1; then break; fi
    sleep .3
  done
  curl --noproxy '*' -fsS "$server" >/dev/null
done
python frontend/tests/test_browser_collaboration.py
