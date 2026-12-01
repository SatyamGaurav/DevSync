'use strict';
const {db} = require('../config/firebase');
const {validProjectId} = require('../services/invitations');

async function authorizeProject(req, readOnly = true) {
  const pid = req.params.projectId;
  if (!validProjectId(pid)) throw Object.assign(new Error('Invalid project.'), {status: 400});
  if (!db) return {project: {id: pid, name: 'Local Project', ownerId: req.user.uid}, role: 'author'};
  const [project, member] = await Promise.all([
    db.doc(`projects/${pid}`).get(),
    db.doc(`projects/${pid}/members/${req.user.uid}`).get()
  ]);
  if (!project.exists || !member.exists) throw Object.assign(new Error('You do not belong to this project.'), {status: 403});
  if (!readOnly && !['editor', 'author'].includes(member.data().role)) throw Object.assign(new Error('Only editors and authors can perform this action.'), {status: 403});
  return {project: project.data(), role: member.data().role};
}
module.exports = authorizeProject;
