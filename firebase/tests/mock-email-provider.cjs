'use strict';

const {writeFileSync} = require('node:fs');

if (!process.env.FIREBASE_AUTH_EMULATOR_HOST || !process.env.FIRESTORE_EMULATOR_HOST ||
    process.env.FIREBASE_PROJECT_ID !== 'demo-rotsac' || !process.env.ROTSAC_TEST_MAIL) {
  throw new Error('Mock email must run under the isolated Firebase emulators.');
}

const fetchNetwork = globalThis.fetch;
globalThis.fetch = (url, options) => {
  if (url !== 'https://api.resend.com/emails') return fetchNetwork(url, options);
  const message = JSON.parse(options.body);
  writeFileSync(process.env.ROTSAC_TEST_MAIL, JSON.stringify(message), {mode: 0o600});
  return Promise.resolve(new Response(JSON.stringify({id: 'test-message'}), {status: 200}));
};
