import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {once} from 'node:events';

assert.equal(process.env.GCLOUD_PROJECT, 'demo-rotsac');
assert.ok(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST);
process.env.FIREBASE_PROJECT_ID = 'demo-rotsac';
const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const {db} = require('./src/config/firebase');
const server = require('./src/app').listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const provider = 'http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const result = await fetch(provider + '/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo-key', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({requestUri:'http://localhost', returnSecureToken:true, postBody:new URLSearchParams({
      providerId:'google.com', id_token:JSON.stringify({sub:'google-registration-test', email:'google@example.test', email_verified:true})
    }).toString()})
  });
  assert.equal(result.status, 200);
  const {idToken, localId} = await result.json();
  const request = (path, method) => fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
    method, headers:{Authorization:'Bearer ' + idToken}
  });
  assert.equal((await request('me')).status, 403);
  assert.equal((await request('google-registration','POST')).status, 200);
  assert.equal((await request('google-registration','POST')).status, 200);
  assert.equal((await request('me')).status, 200);
  assert.equal((await db.doc('emailAccess/' + localId).get()).exists, false);
  console.log('PASS Google registration, repeat signup, registered login and separate email OTP grants');
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await db.terminate();
}
