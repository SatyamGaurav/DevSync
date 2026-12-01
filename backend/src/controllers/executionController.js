'use strict';
const {db, production} = require('../config/firebase');
const {validProjectId} = require('../services/invitations');
const {executeCode, validateRun} = require('../services/runner');
const authorizeProject = require('../models/projectAccess');
const activeRuns = new Map();

async function execute(req, res) {
  if (production) return res.status(503).json({error:'Remote compilation disabled until a dedicated isolated execution service is configured.'});
  const input = validateRun(req.body);
  let projectId = String(req.body?.projectId || '').trim();
  if (!projectId || projectId === 'null' || projectId === 'undefined' || !validProjectId(projectId)) {
    projectId = 'default_project';
  }
  req.params.projectId = projectId;
  if (db && projectId !== 'default_project' && projectId !== 'rotsac-default') {
    try {
      await authorizeProject(req);
    } catch (err) {
      if (err.status !== 403 && err.status !== 404) {
        throw err;
      }
    }
  }

  const count = activeRuns.get(req.user.uid) || 0;
  if (count >= 5) return res.status(429).json({error: 'Finish an existing execution before starting another.'});
  activeRuns.set(req.user.uid, count + 1);

  const controller = new AbortController();
  const onClose = () => { if (!res.writableEnded) controller.abort(); };
  res.on('close', onClose);

  try {
    // Uses ultra-fast native execution with automatic docker fallback/selection
    const result = await executeCode(input, {signal: controller.signal});
    if (!res.headersSent && !res.destroyed) res.json(result);
  } finally {
    res.off('close', onClose);
    const remaining = (activeRuns.get(req.user.uid) || 1) - 1;
    if (remaining > 0) activeRuns.set(req.user.uid, remaining);
    else activeRuns.delete(req.user.uid);
  }
}

module.exports = {execute};
