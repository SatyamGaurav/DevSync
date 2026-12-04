import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const require = process.env.ROTSAC_TEST_DEPS ? createRequire(process.env.ROTSAC_TEST_DEPS) : createRequire(import.meta.url);
const {initializeTestEnvironment, assertFails, assertSucceeds} = require('@firebase/rules-unit-testing');
const {collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, serverTimestamp} = require('firebase/firestore');

const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const env = await initializeTestEnvironment({projectId: 'demo-rotsac', firestore: {
  host, port: Number(port), rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8')
}});
const context = uid => env.authenticatedContext(uid, {email: `${uid}@test.invalid`, firebase: {sign_in_provider: 'password'}}).firestore();
const project = 'projects/rules-test';
const node = project + '/nodes/main';
const draft = project + '/drafts/editor/files/main';
const review = project + '/reviews/review1';
const presence = project + '/presenceSessions';
const notice = 'users/editor/notifications/notice1';
const owner = context('owner');
const editor = context('editor');
const peer = context('peer');
const viewer = context('viewer');
const outsider = context('outsider');
const now = new Date();

try {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, project), {ownerId: 'owner', name: 'Demo', description: '', status: 'active'});
    for (const [uid, role] of [['owner', 'author'], ['editor', 'editor'], ['peer', 'editor'], ['viewer', 'viewer']]) {
      await setDoc(doc(db, project + '/members/' + uid), {userId: uid, role});
      await setDoc(doc(db, 'emailAccess/' + uid), {email: `${uid}@test.invalid`});
    }
    await setDoc(doc(db, node), {
      createdAt: now, updatedAt: now, createdBy: 'owner', updatedBy: 'owner',
      name: 'main.cpp', parentId: 'root', type: 'file', language: 'cpp', trashed: false, revision: 1, content: 'before'
    });
    await setDoc(doc(db, notice), {read: false, title: 'Test notice'});
  });

  const unverified = env.authenticatedContext('editor', {email: 'different@test.invalid',
    email_verified: true, firebase: {sign_in_provider: 'password'}}).firestore();
  await assertFails(getDoc(doc(unverified, node)));
  await assertFails(setDoc(doc(unverified, 'emailAccess/editor'), {email: 'different@test.invalid'}));
  const verifiedGoogle = env.authenticatedContext('editor', {email: 'google@test.invalid',
    email_verified: true, firebase: {sign_in_provider: 'google.com'}}).firestore();
  await assertFails(getDoc(doc(verifiedGoogle, node)));
  await assertFails(setDoc(doc(verifiedGoogle, 'users/editor'), {email: 'google@test.invalid', displayName: 'editor', createdAt: serverTimestamp()}));
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'users/editor'), {email: 'google@test.invalid'}));
  await assertSucceeds(getDoc(doc(verifiedGoogle, node)));

  await assertFails(updateDoc(doc(editor, node), {content: 'unauthorized', updatedBy: 'editor'}));
  await assertFails(updateDoc(doc(editor, node), {trashed: true, updatedBy: 'editor'}));
  await assertFails(updateDoc(doc(editor, project), {reviewRequired: false}));
  await assertSucceeds(updateDoc(doc(owner, node), {content: 'owner edit', updatedBy: 'owner'}));
  await assertFails(setDoc(doc(editor, node + '/versions/unauthorized'), {
    content: 'revision bypass', message: 'Unauthorized', revision: 2, createdAt: serverTimestamp(), createdBy: 'editor'
  }));

  const changed = {content: 'after', baseRevision: 1, baseContent: 'owner edit', updatedAt: serverTimestamp()};
  await assertSucceeds(setDoc(doc(editor, draft), changed));
  await assertSucceeds(getDoc(doc(owner, draft)));
  await assertSucceeds(getDoc(doc(viewer, draft)));
  await assertSucceeds(getDocs(collection(peer, project + '/drafts/editor/files')));
  await assertFails(getDoc(doc(outsider, draft)));
  await assertFails(setDoc(doc(peer, draft), changed));
  await assertFails(setDoc(doc(viewer, project + '/drafts/viewer/files/main'), changed));

  const proposal = {
    fileId: 'main', filename: 'main.cpp', contributorId: 'editor',
    baseRevision: 1, before: 'owner edit', after: 'after', status: 'pending', createdAt: serverTimestamp()
  };
  await assertFails(setDoc(doc(viewer, review), {...proposal, contributorId: 'viewer'}));
  await assertFails(setDoc(doc(editor, review), {...proposal, before: 'forged'}));
  await assertSucceeds(setDoc(doc(editor, review), proposal));
  await assertSucceeds(setDoc(doc(editor, draft), {...changed, content: 'edited after submission'}));
  assert.equal((await getDoc(doc(owner, review))).data().after, 'after');
  assert.equal((await getDoc(doc(owner, node))).data().content, 'owner edit');
  await assertFails(getDoc(doc(peer, review)));
  await assertFails(updateDoc(doc(editor, review), {after: 'mutable'}));
  await assertFails(updateDoc(doc(owner, review), {status: 'approved'}));

  const session = {
    uid: 'editor', workspaceUid: 'editor', userName: 'Editor', memberId: 'editor_123456',
    fileId: 'main', filename: 'main.cpp', cursor: {line: 0, ch: 5},
    selection: {from: {line: 0, ch: 0}, to: {line: 0, ch: 5}},
    isTyping: true, idle: false, updatedAt: serverTimestamp()
  };
  await assertSucceeds(setDoc(doc(editor, presence + '/tab-a'), session));
  await assertSucceeds(setDoc(doc(editor, presence + '/tab-b'), session));
  assert.equal((await assertSucceeds(getDocs(collection(peer, presence)))).size, 2);
  await assertFails(getDocs(collection(outsider, presence)));
  await assertFails(setDoc(doc(peer, presence + '/tab-a'), {...session, uid: 'peer', workspaceUid: 'peer'}));
  await assertFails(setDoc(doc(peer, presence + '/forged'), session));
  await assertSucceeds(deleteDoc(doc(editor, presence + '/tab-a')));
  assert.equal((await getDocs(collection(owner, presence))).size, 1);

  await assertSucceeds(getDoc(doc(editor, notice)));
  await assertFails(getDoc(doc(peer, notice)));
  await assertFails(updateDoc(doc(editor, notice), {title: 'forged'}));
  await assertSucceeds(updateDoc(doc(editor, notice), {read: true}));

  await assertSucceeds(deleteDoc(doc(owner, project + '/members/viewer')));
  await assertFails(getDoc(doc(viewer, draft)));
  await assertFails(getDocs(collection(viewer, presence)));
  console.log('PASS approval required for existing projects, owner direct save, shared draft isolation, immutable review, per-tab presence, notifications, and revocation');
} finally {
  await env.cleanup();
}
