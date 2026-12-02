import {initializeTestEnvironment, assertFails, assertSucceeds} from '@firebase/rules-unit-testing';
import {doc, setDoc, getDoc, updateDoc, serverTimestamp, writeBatch} from 'firebase/firestore';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const env = await initializeTestEnvironment({projectId:'demo-rotsac',firestore:{
  host, port:Number(port), rules:readFileSync(process.env.ROTSAC_RULES,'utf8')
}});
const context = id => env.authenticatedContext(id).firestore();
const p = 'projects/example';
const node = p+'/nodes/main';
const rev = p+'/reviews/rev123';
const stale = p+'/reviews/stale1';
const rejected = p+'/reviews/rev124';
const viewer = context('viewer');
const editor = context('editor');
const owner = context('owner');
const now = new Date();
try {
  await env.withSecurityRulesDisabled(async ctx => {
    const db=ctx.firestore();
    await setDoc(doc(db,p),{ownerId:'owner',name:'Demo',description:'',status:'active'});
    for (const [id,role] of [['owner','author'],['editor','editor'],['viewer','viewer']])
      await setDoc(doc(db,p+'/members/'+id),{userId:id,role});
    await setDoc(doc(db,node),{createdAt:now,updatedAt:now,createdBy:'owner',updatedBy:'owner',name:'main.cpp',parentId:'root',type:'file',language:'cpp',trashed:false,revision:1,content:'before'});
  });
  await assertSucceeds(updateDoc(doc(editor,node),{content:'legacy',updatedBy:'editor'}));
  await assertFails(updateDoc(doc(editor,p),{reviewRequired:true}));
  await assertSucceeds(updateDoc(doc(owner,p),{reviewRequired:true}));
  await assertFails(updateDoc(doc(owner,p),{reviewRequired:false}));
  await assertFails(updateDoc(doc(editor,node),{content:'unauthorized',updatedBy:'editor'}));
  const draft = doc(editor,p+'/drafts/editor/files/main');
  await assertSucceeds(setDoc(draft,{content:'after',baseRevision:1,baseContent:'legacy',updatedAt:serverTimestamp()}));
  await assertFails(getDoc(doc(owner,p+'/drafts/editor/files/main')));
  await assertFails(getDoc(doc(viewer,p+'/drafts/editor/files/main')));
  const proposal={fileId:'main',filename:'main.cpp',contributorId:'editor',baseRevision:1,before:'legacy',after:'after',status:'pending',createdAt:serverTimestamp()};
  await assertFails(setDoc(doc(viewer,rev),{...proposal,contributorId:'viewer'}));
  await assertFails(setDoc(doc(editor,rev),{...proposal,before:'forged'}));
  await assertSucceeds(setDoc(doc(editor,rev),proposal));
  await assertSucceeds(setDoc(doc(editor,stale),proposal));
  await assertSucceeds(setDoc(doc(editor,rejected),proposal));
  await assertFails(updateDoc(doc(editor,rev),{status:'approved'}));
  await assertFails(updateDoc(doc(owner,rev),{status:'approved',reviewerId:'owner',reviewedAt:serverTimestamp(),comment:''}));
  const batch=writeBatch(owner);
  batch.update(doc(owner,rev),{status:'approved',reviewerId:'owner',reviewedAt:serverTimestamp(),comment:''});
  batch.update(doc(owner,node),{content:'after',revision:2,updatedBy:'owner',updatedAt:serverTimestamp()});
  batch.set(doc(owner,node+'/versions/review_rev123'),{content:'after',revision:2,message:'Approved',createdBy:'owner',createdAt:serverTimestamp()});
  await assertSucceeds(batch.commit());
  assert.equal((await getDoc(doc(owner,node))).data().content,'after');
  const conflict=writeBatch(owner);
  conflict.update(doc(owner,stale),{status:'approved',reviewerId:'owner',reviewedAt:serverTimestamp(),comment:''});
  conflict.update(doc(owner,node),{content:'after',revision:2,updatedBy:'owner',updatedAt:serverTimestamp()});
  await assertFails(conflict.commit());
  await assertSucceeds(updateDoc(doc(owner,rejected),{status:'changes_requested',reviewerId:'owner',reviewedAt:serverTimestamp(),comment:'Please add a test.'}));
  assert.equal((await getDoc(doc(editor,rejected))).data().comment,'Please add a test.');
  console.log('PASS legacy editors, opt-in owner, private draft, viewer denial, forged base denial, owner atomic approval, stale approval rejection and request changes');
} finally { await env.cleanup(); }
