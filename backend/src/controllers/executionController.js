'use strict';
const {production} = require('../config/firebase');
const {executeCode, validateRun} = require('../services/runner');
const {createCodeSession, attachStream, sendInput, stopSession} = require('../services/terminalSession');
const authorizeProject = require('../models/projectAccess');
const activeRuns = new Map();

async function execute(req, res) {
  if (production) return res.status(503).json({error:'Remote compilation disabled until a dedicated isolated execution service is configured.'});
  const input = validateRun(req.body);
  req.params.projectId = req.body?.projectId;
  await authorizeProject(req);

  const count = activeRuns.get(req.user.uid) || 0;
  if (count >= 5) return res.status(429).json({error: 'Finish an existing execution before starting another.'});
  activeRuns.set(req.user.uid, count + 1);

  const controller = new AbortController();
  const onClose = () => { if (!res.writableEnded) controller.abort(); };
  res.on('close', onClose);

  try {
    const result = await executeCode(input, {signal: controller.signal});
    if (!res.headersSent && !res.destroyed) res.json(result);
  } finally {
    res.off('close', onClose);
    const remaining = (activeRuns.get(req.user.uid) || 1) - 1;
    if (remaining > 0) activeRuns.set(req.user.uid, remaining);
    else activeRuns.delete(req.user.uid);
  }
}

async function startSession(req, res) {
  if (production) return res.status(503).json({error: 'Interactive execution disabled in production.'});
  const input = validateRun(req.body);
  req.params.projectId = req.body?.projectId;
  await authorizeProject(req);
  const uid = req.user.uid;
  const count = activeRuns.get(uid) || 0;
  if (count >= 5) return res.status(429).json({error: 'Finish an existing execution first.'});
  activeRuns.set(uid, count + 1);
  const session = createCodeSession({uid, projectId: req.params.projectId, input});
  session.onFinish = () => {
    const remaining = activeRuns.get(uid) - 1;
    if (remaining) activeRuns.set(uid, remaining);
    else activeRuns.delete(uid);
  };
  res.json({sessionId: session.id});
}

function streamSession(req, res) {
  if (production) return res.status(503).json({error: 'Interactive execution disabled in production.'});
  const result = attachStream(req.params.sessionId, req.user.uid, res);
  if (result.error) {
    return res.status(result.status || 404).json({error: result.error});
  }
}

function sendSessionInput(req, res) {
  if (production) return res.status(503).json({error: 'Interactive execution disabled in production.'});
  const data = typeof req.body?.data === 'string' ? req.body.data : '';
  const eof = Boolean(req.body?.eof);
  const result = sendInput(req.params.sessionId, req.user.uid, data, eof);
  res.json(result);
}

function killSession(req, res) {
  if (production) return res.status(503).json({error: 'Interactive execution disabled in production.'});
  const result = stopSession(req.params.sessionId, req.user.uid);
  res.json(result);
}

module.exports = {execute, startSession, streamSession, sendSessionInput, killSession};
