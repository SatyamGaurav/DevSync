'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {slugForMember,isMemberId,ensureMemberId,sendMemberInvite,respondToInvite,revokeMemberInvite}=require('../src/services/invitations');
const {validateRun,buildScript,LANGS}=require('../src/services/runner');
function makeDB(initial={}){
 const data=new Map(Object.entries(initial));
 const ref=path=>({path,async get(){return snapshot(path);}});
 function snapshot(path){return {exists:data.has(path),data:()=>structuredClone(data.get(path)),id:path.split('/').pop()};}
 const transaction=async callback=>callback({
  get:async r=>snapshot(r.path),
  create:(r,value)=>{if(data.has(r.path))throw Error('already exists');data.set(r.path,structuredClone(value))},
  set:(r,value)=>data.set(r.path,structuredClone(value)),
  update:(r,fields)=>{if(!data.has(r.path))throw Error('missing document');data.set(r.path,{...data.get(r.path),...structuredClone(fields)})}
 });
 return {doc:ref,runTransaction:transaction,data};
}
const p='projectID123456';
test('human IDs are canonical and easy to share',()=>{
 assert.equal(slugForMember('Alex B. Kumar'),'alex_b_kumar');
 assert.equal(slugForMember('x'),'member');
 assert.ok(isMemberId('alex_b_kumar_000123'));
 assert.ok(!isMemberId('a/../b_000123'));
});
test('new member ID is backed by a globally unique directory record',async()=>{
 const db=makeDB({'users/alex123':{displayName:'Alex Kumar'}});
 const id=await ensureMemberId(db,'alex123','ignored');
 assert.match(id,/^alex_kumar_[0-9]{6}$/);
 assert.equal(db.data.get('users/alex123').memberId,id);
 assert.equal(db.data.get(`memberIds/${id}`).uid,'alex123');
 assert.equal(await ensureMemberId(db,'alex123','ignored'),id);
});
test('only an author can invite, recipient must explicitly accept before membership exists',async()=>{
 const db=makeDB({
  [`projects/${p}`]:{name:'Code Together',ownerId:'author'},
  'memberIds/alex_000123':{uid:'alex'},
  'users/alex':{displayName:'Alex',memberId:'alex_000123'}
 });
 await assert.rejects(sendMemberInvite(db,'stranger',p,'alex_000123','editor'),{status:403});
 const inv=await sendMemberInvite(db,'author',p,'alex_000123','editor');
 assert.equal(inv.status,'pending');
 assert.equal(db.data.has(`projects/${p}/members/alex`),false);
 assert.equal(db.data.get(`users/alex/invitations/${p}`).status,'pending');
 await assert.rejects(sendMemberInvite(db,'author',p,'alex_000123','editor'),{status:409});
 const accepted=await respondToInvite(db,'alex',p,'accept');
 assert.deepEqual(accepted,{status:'accepted',role:'editor',projectId:p});
 assert.equal(db.data.get(`projects/${p}/members/alex`).role,'editor');
 assert.equal(db.data.get(`users/alex/projectRefs/${p}`).projectId,p);
 assert.equal(db.data.get(`users/alex/invitations/${p}`).status,'accepted');
 await assert.rejects(respondToInvite(db,'alex',p,'accept'),{status:409});
});
test('declining or revoking an invitation grants no member access',async()=>{
 const initial={[`projects/${p}`]:{name:'Test',ownerId:'author'},'memberIds/sam_123456':{uid:'sam'},'users/sam':{displayName:'Sam'}};
 const decline=makeDB(initial);await sendMemberInvite(decline,'author',p,'sam_123456','viewer');
 await respondToInvite(decline,'sam',p,'decline');
 assert.equal(decline.data.has(`projects/${p}/members/sam`),false);
 const revoked=makeDB(initial);await sendMemberInvite(revoked,'author',p,'sam_123456','editor');
 await revokeMemberInvite(revoked,'author',p,'sam');
 assert.equal(revoked.data.get(`users/sam/invitations/${p}`).status,'revoked');
 await assert.rejects(respondToInvite(revoked,'sam',p,'accept'),{status:409});
});
test('sandbox requests reject arbitrary languages, oversize code and unsafe shell interpolation',()=>{
 assert.ok(LANGS.cpp.image.startsWith('gcc:'));
 assert.throws(()=>validateRun({lang:'bash',code:'echo pwn'}),{status:400});
 assert.throws(()=>validateRun({lang:'python',code:'x'.repeat(90000)}),{status:400});
 const attack="print('hello'); $(touch /tmp/host-pwn)";
 const sh=buildScript(validateRun({lang:'python',code:attack,stdin:'Bob\n'}));
 assert.ok(sh.includes(Buffer.from(attack).toString('base64')));
 assert.ok(!sh.includes('touch /tmp/host-pwn'));
 assert.ok(sh.includes('python3 -u /tmp/main.py'));
});
