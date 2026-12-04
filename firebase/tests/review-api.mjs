import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {once} from 'node:events';

assert.ok(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST, 'Run against the local emulators.');
assert.equal(process.env.GCLOUD_PROJECT, 'demo-rotsac');
process.env.FIREBASE_PROJECT_ID = 'demo-rotsac';

const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const {db} = require('./src/config/firebase');
const app = require('./src/app');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = `http://127.0.0.1:${server.address().port}`;

async function register(name) {
  const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email: `${name}@example.test`, password: 'test-only-password', returnSecureToken: true})
  });
  assert.equal(response.status, 200);
  const {idToken, localId} = await response.json();
  await db.doc(`emailAccess/${localId}`).set({email: `${name}@example.test`});
  await db.doc(`users/${localId}`).set({displayName: name});
  return {token: idToken, uid: localId};
}

try {
  const [owner, editor, viewer, peer] = await Promise.all(['owner', 'editor', 'viewer', 'peer'].map(register));
  const project = db.doc('projects/api-test');
  await project.set({ownerId: owner.uid, name: 'API test'});
  await Promise.all([
    project.collection('members').doc(editor.uid).set({role: 'editor'}),
    project.collection('members').doc(viewer.uid).set({role: 'viewer'}),
    project.collection('members').doc(peer.uid).set({role: 'editor'})
  ]);
  let expectedNotices = 0;
  for (const [language, filename] of Object.entries({python:'main.py', c:'main.c', cpp:'main.cpp', java:'Main.java', javascript:'index.js', rust:'main.rs', html:'index.html'})) {
    const node = project.collection('nodes').doc(language);
    const review = project.collection('reviews');
    const before = {
      status: 'pending', contributorId: editor.uid, fileId: language,
      filename: filename, before: 'before', after: 'after', baseRevision: 1
    };
    await node.set({type: 'file', trashed: false, name: filename, content: 'before', revision: 1});
    await Promise.all(['approve', 'reject', 'conflict'].map(id => review.doc(language + id).set(before)));

    const decide = (token, id, decision, comment) => fetch(`${address}/api/projects/api-test/reviews/${language}${id}/decision`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
      body: JSON.stringify({decision, comment})
    });
    assert.equal((await decide(null, 'approve', 'approved')).status, 401);
    assert.equal((await decide('invalid-token', 'approve', 'approved')).status, 401);
    for (const member of [editor, viewer, peer]) {
      assert.equal((await decide(member.token, 'approve', 'approved')).status, 403);
    }
    assert.equal((await decide(owner.token, 'reject', 'rejected')).status, 400);
    assert.equal((await decide(owner.token, 'reject', 'rejected', 'Incorrect output.')).status, 200);
    assert.equal((await node.get()).data().content, 'before');

    const responses = await Promise.all([
      decide(owner.token, 'approve', 'approved'), decide(owner.token, 'approve', 'approved')
    ]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
    assert.equal((await node.get()).data().content, 'after');
    assert.equal((await node.get()).data().revision, 2);
    assert.equal((await node.collection('versions').doc('review_' + language + 'approve').get()).data().contributorId, editor.uid);
    assert.equal((await decide(owner.token, 'conflict', 'approved')).status, 409);
    assert.equal((await review.doc(language + 'conflict').get()).data().status, 'pending');
    const notices = await db.collection(`users/${editor.uid}/notifications`).get();
    assert.equal(notices.size, expectedNotices += 2);
    assert.ok(notices.docs.some(notice => notice.data().comment === 'Incorrect output.'));
    assert.equal((await db.collection(`users/${viewer.uid}/notifications`).get()).size, 0);
  }
  console.log('PASS authenticated review API, role enforcement, concurrent approval, revision history, and recipient notifications');
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await db.terminate();
}
