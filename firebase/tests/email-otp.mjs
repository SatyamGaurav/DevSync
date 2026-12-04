import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRequire} from 'node:module';

assert.equal(process.env.GCLOUD_PROJECT, 'demo-rotsac');
assert.ok(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST);
process.env.FIREBASE_PROJECT_ID = 'demo-rotsac';
process.env.ROTSAC_OTP_SECRET = 'isolated-emulator-test-secret-only-1234567890';
process.env.RESEND_API_KEY = 'test-only';
process.env.ROTSAC_OTP_FROM = 'RotSac <otp@example.test>';

const actualFetch = globalThis.fetch;
const deliveries = [];
globalThis.fetch = async (url, settings) => {
  if (String(url) !== 'https://api.resend.com/emails') return actualFetch(url, settings);
  const message = JSON.parse(settings.body);
  deliveries.push({email: message.to[0], code: message.text.match(/\b\d{6}\b/)[0]});
  return new Response('{"id":"test-delivery"}', {status: 200});
};

const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const {admin, db} = require('./src/config/firebase');
const {createEmailOtp} = require('./src/services/emailOtp');
const server = require('./src/app').listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}/api`;

try {
  const email = 'otp@example.test';
  const register = () => fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, password: 'test-only-password', returnSecureToken: true})
  });
  const signup = await register();
  assert.equal((await register()).status, 400);
  assert.equal(signup.status, 200);
  const {idToken, localId: uid} = await signup.json();
  await db.doc(`users/${uid}`).set({email, displayName: 'OTP test'});
  const call = (path, body, token = idToken) => fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
    body: body ? JSON.stringify(body) : undefined
  });
  assert.equal((await call('/me')).status, 403);
  assert.equal((await call('/email-verification/send', {}, 'invalid')).status, 401);
  const sent = await call('/email-verification/send', {});
  assert.equal(sent.status, 200);
  assert.deepEqual(await sent.json(), {verificationRequired: true});
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].email, email);
  assert.equal((await call('/email-verification/send', {})).status, 429);
  assert.equal((await db.doc(`emailOtpChallenges/${uid}`).get()).data().code, undefined);
  const code = deliveries[0].code;
  const attempts = await Promise.all([
    call('/email-verification/verify', {code}), call('/email-verification/verify', {code})
  ]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 400]);
  assert.equal((await call('/email-verification/verify', {code})).status, 400);
  assert.equal((await call('/me')).status, 200);

  await admin.auth().deleteUser(uid);
  assert.equal((await call('/me')).status, 401);
  const replacement = await register();
  assert.equal(replacement.status, 200);
  const newAccount = await replacement.json();
  assert.notEqual(newAccount.localId, uid);
  assert.equal((await call('/me', undefined, newAccount.idToken)).status, 403);
  assert.equal((await call('/email-verification/verify', {code}, newAccount.idToken)).status, 400);

  let now = Date.now();
  let newestCode;
  const service = createEmailOtp({database: db, secret: process.env.ROTSAC_OTP_SECRET, clock: () => now,
    sendEmail: async ({code: value}) => { newestCode = value; }});
  const user = {uid: 'expiry-test', email: 'expiry@example.test'};
  const failing = createEmailOtp({database: db, secret: process.env.ROTSAC_OTP_SECRET,
    sendEmail: async () => { throw new Error('Delivery unavailable'); }});
  await assert.rejects(failing.send({uid: 'delivery-test', email}, 'source'), /Delivery unavailable/);
  assert.equal((await db.doc('emailOtpChallenges/delivery-test').get()).exists, false);
  await service.send(user, 'source');
  now += 300_000;
  await assert.rejects(service.verify(user, 'source', newestCode), /expired/i);
  await service.send(user, 'source');
  const incorrect = newestCode === '000000' ? '000001' : '000000';
  for (let index = 0; index < 5; index++) await assert.rejects(service.verify(user, 'source', incorrect), /incorrect/i);
  await assert.rejects(service.verify(user, 'source', newestCode), /too many/i);
  for (let index = 0; index < 8; index++) {
    now += 60_000;
    await service.send(user, 'source');
  }
  now += 60_000;
  await assert.rejects(service.send(user, 'source'), /limit/i);
  console.log('PASS OTP delivery request, expiry, resend, attempt limit, rate limit, atomic replay protection and API gating');
} finally {
  globalThis.fetch = actualFetch;
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await db.terminate();
}
