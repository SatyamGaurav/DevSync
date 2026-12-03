import {createRequire} from 'node:module';
import assert from 'node:assert/strict';

assert.equal(process.env.GCLOUD_PROJECT, 'demo-rotsac');
assert.ok(process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.FIRESTORE_EMULATOR_HOST);
process.env.FIREBASE_PROJECT_ID = 'demo-rotsac';
const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const {db} = require('./src/config/firebase');

const project = db.doc('projects/browser-test');
for (const [name, role] of [['owner', 'author'], ['editor', 'editor'], ['peer', 'editor'], ['viewer', 'viewer']]) {
  const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email: `${name}@browser.test`, password: 'test-only-password', returnSecureToken: true})
  });
  assert.equal(response.status, 200);
  const {localId} = await response.json();
  await db.doc(`emailAccess/${localId}`).set({email: `${name}@browser.test`});
  await db.doc(`users/${localId}`).set({displayName: name, email: `${name}@browser.test`, memberId: `${name}_123456`});
  if (role === 'author') {
    await project.set({
      ownerId: localId, name: 'Browser review', description: '', status: 'active', language: 'javascript'
    });
    const files = {
      main: {name: 'main.js', content: 'console.log(Number(prompt()) - Number(prompt()));'},
      second: {name: 'second.js', content: 'console.log("second file");'}
    };
    for (const [id, file] of Object.entries(files)) {
      await project.collection('nodes').doc(id).set({
        ...file, type: 'file', parentId: 'root', trashed: false, language: 'javascript', revision: 0,
        createdBy: localId, updatedBy: localId, createdAt: new Date(), updatedAt: new Date()
      });
    }
  }
  await project.collection('members').doc(localId).set({userId: localId, role});
  if (name === 'editor') {
    await project.collection('reviews').doc('large-diff').set({
      title: 'Large diff fixture', contributorId: localId, fileId: 'second',
      filename: 'second.js', status: 'changes_requested', baseRevision: 0,
      description: 'A long review description. '.repeat(80),
      before: Array.from({length: 610}, (_, i) => `const old${i} = ${i};`).join('\n'),
      after: Array.from({length: 610}, (_, i) => `const next${i} = ${i};`).join('\n'),
      createdAt: new Date(2025, 0, 1), reviewedAt: new Date(2025, 0, 2),
      comment: 'Please add a test.'
    });
  }
}
await db.terminate();
