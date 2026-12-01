'use strict';
const {db} = require('../config/firebase');
const {sendMemberInvite, respondToInvite, revokeMemberInvite} = require('../services/invitations');
const {localInvitations, localProjects, localNodes} = require('../models/localStore');
const authorizeProject = require('../models/projectAccess');
const {broadcastProjectCollab} = require('../services/collaboration');

async function list(req, res) {
  if (!db) {
    const currentMemberId = (req.user.memberId || req.headers['x-member-id'] || '').trim().toLowerCase();
    const currentUid = req.user.uid;
    const all = Array.from(localInvitations.values())
      .filter(x => {
        const target = (x.recipientMemberId || '').trim().toLowerCase();
        return (currentMemberId && target === currentMemberId) ||
               (target === currentUid) ||
               (currentMemberId && target && (currentMemberId.includes(target) || target.includes(currentMemberId)));
      });

    const list = all.filter(x => x.status === 'pending')
      .map(x => ({
        id: x.id,
        projectId: x.projectId,
        projectName: x.projectName,
        language: x.language || localProjects.get(x.projectId)?.language || 'javascript',
        role: x.role,
        from: x.from,
        memberId: x.recipientMemberId
      }));

    const revoked = all.filter(x => x.status === 'revoked')
      .map(x => ({
        id: x.id,
        projectId: x.projectId,
        projectName: x.projectName,
        memberId: x.recipientMemberId
      }));

    return res.json({ invitations: list, revokedInvitations: revoked });
  }
  const snap = await db.collection(`users/${req.user.uid}/invitations`).get();
  res.json({
    invitations: snap.docs.map(d => ({id: d.id, ...d.data()})).filter(x => x.status === 'pending')
      .map(x => ({
        projectId: x.projectId,
        projectName: x.projectName,
        language: x.language || 'javascript',
        role: x.role,
        from: x.authorId,
        memberId: x.recipientMemberId
      })),
    revokedInvitations: snap.docs.map(d => ({id: d.id, ...d.data()})).filter(x => x.status === 'revoked')
      .map(x => ({
        id: x.id,
        projectId: x.projectId,
        projectName: x.projectName,
        memberId: x.recipientMemberId
      }))
  });
}

async function respond(req, res) {
  if (!db) {
    const action = req.body?.action === 'accept' ? 'accepted' : 'declined';
    const currentMemberId = (req.user.memberId || req.headers['x-member-id'] || '').trim().toLowerCase();
    for (const [id, inv] of localInvitations.entries()) {
      if (inv.projectId === req.params.projectId &&
          (inv.recipientMemberId.toLowerCase() === currentMemberId || !currentMemberId)) {
        inv.status = action;
      }
    }
    const proj = localProjects.get(req.params.projectId) || null;
    const nodes = localNodes.get(req.params.projectId) || [];
    return res.json({ status: action, projectId: req.params.projectId, project: proj, nodes });
  }
  const result = await respondToInvite(db, req.user.uid, req.params.projectId, req.body?.action);
  res.json(result);
}

async function listForProject(req, res) {
  if (!db) {
    const list = Array.from(localInvitations.values())
      .filter(x => x.projectId === req.params.projectId)
      .map(d => ({
        recipientId: d.id,
        memberId: d.recipientMemberId,
        role: d.role,
        status: d.status
      }));
    return res.json({ invitations: list });
  }
  const {project} = await authorizeProject(req);
  if (project.ownerId !== req.user.uid) return res.status(403).json({error: 'Only the author can view invitations.'});
  const docs = await db.collection(`projects/${req.params.projectId}/memberInvites`).get();
  res.json({
    invitations: docs.docs.map(d => ({
      recipientId: d.id,
      memberId: d.data().recipientMemberId,
      role: d.data().role,
      status: d.data().status
    }))
  });
}

async function send(req, res) {
  if (!db) {
    const targetMemberId = String(req.body?.memberId || '').trim().toLowerCase();
    if (!targetMemberId) return res.status(400).json({ error: 'Valid recipient Member ID is required.' });
    const role = req.body?.role || 'editor';
    const inviteId = `inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const invite = {
      id: inviteId,
      projectId: req.params.projectId,
      projectName: req.body?.projectName || localProjects.get(req.params.projectId)?.name || 'Project Workspace',
      language: req.body?.language || localProjects.get(req.params.projectId)?.language || 'javascript',
      from: req.user.name || req.user.memberId || 'Project Author',
      authorId: req.user.uid,
      recipientMemberId: targetMemberId,
      role,
      status: 'pending',
      createdAt: new Date().toISOString()
    };
    localInvitations.set(inviteId, invite);
    return res.status(201).json({ status: 'pending', memberId: targetMemberId, role });
  }
  const result = await sendMemberInvite(db, req.user.uid, req.params.projectId, req.body?.memberId, req.body?.role);
  res.status(201).json({status: result.status, memberId: result.recipientMemberId, role: result.role});
}

async function revoke(req, res) {
  const pid = req.params.projectId;
  const targetId = String(req.params.recipientUid || '').trim().toLowerCase();
  let revokedRecipientMemberId = '';
  let targetProjectName = localProjects.get(pid)?.name || 'Project Workspace';

  if (!db) {
    for (const [id, inv] of localInvitations.entries()) {
      const invMemId = (inv.recipientMemberId || '').trim().toLowerCase();
      const invId = (inv.id || '').trim().toLowerCase();
      if (inv.projectId === pid && (invMemId === targetId || invId === targetId || invMemId.includes(targetId) || targetId.includes(invMemId))) {
        inv.status = 'revoked';
        revokedRecipientMemberId = inv.recipientMemberId;
        if (inv.projectName) targetProjectName = inv.projectName;
      }
    }

    if (!revokedRecipientMemberId) {
      revokedRecipientMemberId = targetId;
    }

    // Broadcast permission_revoked to all connected collaborators on this project via SSE stream
    broadcastProjectCollab(pid, {
      type: 'permission_revoked',
      projectId: pid,
      projectName: targetProjectName,
      recipientMemberId: revokedRecipientMemberId,
      targetId: req.params.recipientUid,
      revokedBy: req.user.name || req.user.memberId || 'Project Author'
    });

    return res.json({ status: 'revoked', projectId: pid, recipientMemberId: revokedRecipientMemberId });
  }

  const result = await revokeMemberInvite(db, req.user.uid, pid, req.params.recipientUid);
  broadcastProjectCollab(pid, {
    type: 'permission_revoked',
    projectId: pid,
    recipientMemberId: req.params.recipientUid,
    revokedBy: req.user.name || req.user.memberId || 'Project Author'
  });
  res.json(result);
}

module.exports = {list, respond, listForProject, send, revoke};
