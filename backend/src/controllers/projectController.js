'use strict';
const {admin, db} = require('../config/firebase');
const {validProjectId} = require('../services/invitations');
const {localInvitations, localProjects, localNodes, localProjectMembers} = require('../models/localStore');
const authorizeProject = require('../models/projectAccess');
const {broadcastProjectCollab} = require('../services/collaboration');

async function memberIdentities(req, res) {
  await authorizeProject(req);
  if (!db) return res.json({members: [{uid: req.user.uid, memberId: req.user.memberId || 'dev_000001', displayName: req.user.name || 'Developer'}]});
  const snap = await db.collection(`projects/${req.params.projectId}/members`).get();
  const members = await Promise.all(snap.docs.slice(0, 100).map(async m => {
    const u = await db.doc(`users/${m.id}`).get();
    return {
      uid: m.id,
      memberId: u.exists ? (u.data().memberId || null) : null,
      displayName: u.exists ? (u.data().displayName || 'Member') : 'Member'
    };
  }));
  res.json({members});
}

async function getSync(req, res) {
  const pid = req.params.projectId;
  const currentMemberId = (req.user?.memberId || req.headers['x-member-id'] || '').trim().toLowerCase();

  if (!db) {
    // If this member's permission was revoked by the author, deny access
    if (currentMemberId) {
      const isRevoked = Array.from(localInvitations.values()).some(
        inv => inv.projectId === pid &&
               inv.recipientMemberId.toLowerCase() === currentMemberId &&
               inv.status === 'revoked'
      );
      if (isRevoked) {
        return res.status(403).json({
          error: 'Your access to this workspace was revoked by the author.',
          revoked: true,
          projectId: pid
        });
      }
    }

    const proj = localProjects.get(pid) || null;
    const nodes = localNodes.get(pid) || [];
    return res.json({ ok: true, project: proj, nodes });
  }
  await authorizeProject(req);
  try {
    const projDoc = await db.doc(`projects/${pid}`).get();
    if (!projDoc.exists) return res.status(404).json({ error: 'Project not found' });
    const nodesSnap = await db.collection(`projects/${pid}/nodes`).get();
    const nodes = nodesSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    return res.json({ ok: true, project: { id: pid, ...projDoc.data() }, nodes });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}

async function postSync(req, res) {
  const pid = req.params.projectId;
  const { project, nodes } = req.body || {};

  if (!db) {
    if (project) {
      const existing = localProjects.get(pid) || {};
      localProjects.set(pid, { ...existing, ...project, id: pid, updatedAt: new Date().toISOString() });
    }
    if (Array.isArray(nodes) && nodes.length > 0) {
      localNodes.set(pid, nodes);
      // Broadcast file sync to all other connected collaborators on this project
      broadcastProjectCollab(pid, {
        type: 'files_sync',
        projectId: pid,
        nodes,
        project: localProjects.get(pid),
        senderId: req.user?.uid || req.headers['x-user-id']
      }, req.user?.uid || req.headers['x-user-id']);
    }
    return res.json({ ok: true, project: localProjects.get(pid), nodesCount: localNodes.get(pid)?.length || 0 });
  }
  res.json({ ok: true });
}

async function rename(req, res) {
  const pid = req.params.projectId;
  const { name, description } = req.body || {};
  if (!db) {
    const proj = localProjects.get(pid) || { id: pid, language: 'javascript' };
    if (name) proj.name = name;
    if (description !== undefined) proj.description = description;
    proj.updatedAt = new Date().toISOString();
    localProjects.set(pid, proj);
    broadcastProjectCollab(pid, { type: 'project_renamed', projectId: pid, name: proj.name });
    return res.json({ ok: true, project: proj });
  }
  const {project} = await authorizeProject(req);
  if (project.ownerId !== req.user.uid) return res.status(403).json({error:'Only the owner can rename the project.'});
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 90) return res.status(400).json({error:'Invalid project name.'});
  await db.doc(`projects/${pid}`).update({ name: name.trim(), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  res.json({ ok: true });
}

async function remove(req, res) {
  const pid = req.params.projectId;
  const callerUid = req.user?.uid;
  if (!validProjectId(pid)) return res.status(400).json({ error: 'Invalid project.' });

  if (!db) {
    const proj = localProjects.get(pid);
    const projectName = proj?.name || 'Project';
    // Broadcast project deletion to all connected collaborators
    broadcastProjectCollab(pid, { type: 'project_deleted', projectId: pid, projectName });
    localProjects.delete(pid);
    localNodes.delete(pid);
    localProjectMembers.delete(pid);
    // Purge associated invitations
    for (const [key, inv] of localInvitations.entries()) {
      if (inv.projectId === pid) {
        localInvitations.delete(key);
      }
    }
    return res.json({ ok: true, deleted: true, firebase: false });
  }

  // Firestore mode: verify ownership and cascade delete for all members
  const projRef = db.doc(`projects/${pid}`);
  const snap = await projRef.get();
  if (snap.exists) {
    const data = snap.data() || {};
    if (!callerUid || data.ownerId !== callerUid) {
      return res.status(403).json({ error: 'Only the project owner can delete this project.' });
    }
    const projectName = data.name || 'Project';
    broadcastProjectCollab(pid, { type: 'project_deleted', projectId: pid, projectName });

    // Cascade delete member projectRefs
    const membersSnap = await db.collection(`projects/${pid}/members`).get();
    const batch = db.batch();
    for (const mDoc of membersSnap.docs) {
      const memUid = mDoc.id;
      batch.delete(db.doc(`users/${memUid}/projectRefs/${pid}`));
      batch.delete(mDoc.ref);
    }
    // Also remove invitations for this project
    const invSnap = await db.collection('invitations').where('projectId', '==', pid).get();
    for (const invDoc of invSnap.docs) {
      batch.delete(invDoc.ref);
    }
    batch.delete(projRef);
    await batch.commit();
  }
  res.json({ ok: true, deleted: true, firebase: true });
}

module.exports = {memberIdentities, getSync, postSync, rename, remove};
