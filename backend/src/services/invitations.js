'use strict';
const {randomInt} = require('node:crypto');

function slugForMember(name) {
  const clean = String(name || 'member').normalize('NFKD').toLowerCase()
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '').slice(0, 24).replace(/_+$/g, '');
  return clean.length >= 2 ? clean : 'member';
}
function isMemberId(value) { return /^[a-z0-9][a-z0-9_]{1,23}_[0-9]{6}$/.test(String(value || '')); }
function validProjectId(id) { return /^[A-Za-z0-9_-]{3,100}$/.test(String(id || '')); }
function badRequest(status, message) { const error=new Error(message); error.status=status; return error; }

/** Each human-readable ID has a globally unique directory record. Creating both
 * the directory entry and the profile field in one transaction avoids collisions. */
async function ensureMemberId(db, uid, fallbackName) {
  const userRef = db.doc(`users/${uid}`);
  const existing = await userRef.get();
  if (!existing.exists) throw badRequest(403, 'Finish RotSac signup before using member IDs.');
  if (existing.data().memberId) return existing.data().memberId;
  const slug = slugForMember(existing.data().displayName || fallbackName);
  for (let attempt=0; attempt < 12; attempt++) {
    const id = `${slug}_${String(randomInt(0,1000000)).padStart(6,'0')}`;
    const directoryRef = db.doc(`memberIds/${id}`);
    const result = await db.runTransaction(async tx => {
      const [me, directory] = await Promise.all([tx.get(userRef), tx.get(directoryRef)]);
      if (!me.exists) throw badRequest(403, 'Finish RotSac signup first.');
      if (me.data().memberId) return me.data().memberId;
      if (directory.exists) return null;
      tx.create(directoryRef, {uid, createdAt: new Date()});
      tx.update(userRef, {memberId:id});
      return id;
    });
    if (result) return result;
  }
  throw badRequest(503, 'Could not allocate a unique member ID. Try again.');
}

async function sendMemberInvite(db, authorUid, projectId, memberId, role) {
  if (!validProjectId(projectId) || !isMemberId(memberId) || !['editor','viewer'].includes(role))
    throw badRequest(400,'Enter a valid member ID and select Editor or Viewer.');
  const projectRef = db.doc(`projects/${projectId}`);
  const directoryRef = db.doc(`memberIds/${memberId}`);
  const [project, directory] = await Promise.all([projectRef.get(), directoryRef.get()]);
  if (!project.exists || project.data().ownerId !== authorUid) throw badRequest(403,'Only the project author can send invitations.');
  if (!directory.exists) throw badRequest(404,'No member found with that ID.');
  const targetUid=directory.data().uid;
  if (targetUid===authorUid) throw badRequest(400,'You are already the author of this project.');
  const member = await db.doc(`projects/${projectId}/members/${targetUid}`).get();
  if (member.exists) throw badRequest(409,'This person already belongs to the project. Change their role in Team & access.');
  const projectInvite=db.doc(`projects/${projectId}/memberInvites/${targetUid}`);
  const recipientInvite=db.doc(`users/${targetUid}/invitations/${projectId}`);
  const result=await db.runTransaction(async tx=>{
    const [p,dir,m,prev] = await Promise.all([
      tx.get(projectRef), tx.get(directoryRef), tx.get(db.doc(`projects/${projectId}/members/${targetUid}`)), tx.get(projectInvite)
    ]);
    if (!p.exists || p.data().ownerId!==authorUid) throw badRequest(403,'You are no longer the project author.');
    if (!dir.exists || dir.data().uid!==targetUid) throw badRequest(409,'The member ID has changed.');
    if (m.exists) throw badRequest(409,'This member is already in the project.');
    if (prev.exists && prev.data().status==='pending') throw badRequest(409,'An invitation is already pending for this member.');
    const now=new Date();
    const invite={projectId,projectName:p.data().name,authorId:authorUid,recipientId:targetUid,
      recipientMemberId:memberId,role,status:'pending',createdAt:now,updatedAt:now,respondedAt:null};
    tx.set(projectInvite,invite);
    tx.set(recipientInvite,invite);
    return invite;
  });
  return result;
}
async function respondToInvite(db, recipientUid, projectId, response) {
  if (!validProjectId(projectId) || !['accept','decline'].includes(response)) throw badRequest(400,'Invalid invitation response.');
  const inbox = db.doc(`users/${recipientUid}/invitations/${projectId}`);
  const authorCopy = db.doc(`projects/${projectId}/memberInvites/${recipientUid}`);
  const projectRef = db.doc(`projects/${projectId}`);
  const memberRef = db.doc(`projects/${projectId}/members/${recipientUid}`);
  const projectListRef = db.doc(`users/${recipientUid}/projectRefs/${projectId}`);
  return db.runTransaction(async tx => {
    const [invite, copied, project, member] = await Promise.all([
      tx.get(inbox),tx.get(authorCopy),tx.get(projectRef),tx.get(memberRef)
    ]);
    if (!invite.exists || !copied.exists || !project.exists)
      throw badRequest(404,'Invitation no longer exists.');
    const data=invite.data(), twin=copied.data();
    if (data.status!=='pending' || twin.status!=='pending') throw badRequest(409,'This invitation has already been handled.');
    if (data.recipientId!==recipientUid || twin.recipientId!==recipientUid || data.authorId!==project.data().ownerId)
      throw badRequest(403,'This invitation is no longer valid.');
    const status=response==='accept'?'accepted':'declined';
    const updates={status,updatedAt:new Date(),respondedAt:new Date()};
    tx.update(inbox,updates);tx.update(authorCopy,updates);
    if (response==='accept') {
      if (member.exists) throw badRequest(409,'You are already a project member.');
      tx.create(memberRef,{userId:recipientUid,role:data.role,inviteId:`member:${recipientUid}`,joinedAt:new Date()});
      tx.set(projectListRef,{projectId,joinedAt:new Date()});
    }
    return {status,role:data.role,projectId};
  });
}
async function revokeMemberInvite(db, authorUid, projectId, recipientUid) {
  if (!validProjectId(projectId) || !/^[A-Za-z0-9_-]{1,200}$/.test(recipientUid)) throw badRequest(400,'Invalid project or recipient.');
  const projectRef=db.doc(`projects/${projectId}`), authorCopy=db.doc(`projects/${projectId}/memberInvites/${recipientUid}`), inbox=db.doc(`users/${recipientUid}/invitations/${projectId}`);
  return db.runTransaction(async tx=>{
    const [project,invite]=await Promise.all([tx.get(projectRef),tx.get(authorCopy)]);
    if(!project.exists||project.data().ownerId!==authorUid)throw badRequest(403,'Only the author can revoke an invitation.');
    if(!invite.exists||invite.data().status!=='pending')throw badRequest(409,'No pending invitation found.');
    const update={status:'revoked',updatedAt:new Date(),respondedAt:new Date()};
    tx.update(authorCopy,update);tx.update(inbox,update);
    return {status:'revoked'};
  });
}
module.exports={slugForMember,isMemberId,validProjectId,ensureMemberId,sendMemberInvite,respondToInvite,revokeMemberInvite};
