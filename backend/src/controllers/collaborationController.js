'use strict';
const {projectClients, projectPresence, broadcastProjectCollab} = require('../services/collaboration');

function stream(req, res) {
  const projectId = req.params.projectId;
  const userId = req.query.userId || req.headers['x-user-id'] || 'guest_' + Math.random().toString(36).slice(2, 8);
  const userName = req.query.userName || req.user?.name || 'Collaborator';
  const memberId = req.query.memberId || req.user?.memberId || 'member';

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(': connected\n\n');

  res.userId = userId;
  if (!projectClients.has(projectId)) projectClients.set(projectId, new Set());
  projectClients.get(projectId).add(res);

  if (!projectPresence.has(projectId)) projectPresence.set(projectId, new Map());
  const presMap = projectPresence.get(projectId);

  // Register this user's initial presence
  const initialUserData = {
    userId,
    userName,
    memberId,
    lastActive: Date.now()
  };
  presMap.set(userId, initialUserData);

  // Send current active collaborators (including existing users) to this newly connected client
  const activeList = Array.from(presMap.values()).filter(p => Date.now() - (p.lastActive || 0) < 45000);
  res.write(`data: ${JSON.stringify({ type: 'sync_users', users: activeList })}\n\n`);

  // Broadcast to other clients that a collaborator has joined/is active
  broadcastProjectCollab(projectId, { type: 'presence', ...initialUserData }, userId);

  const interval = setInterval(() => {
    if (!res.destroyed && !res.writableEnded) res.write(': ping\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(interval);
    const clients = projectClients.get(projectId);
    if (clients) {
      clients.delete(res);
      if (clients.size === 0) projectClients.delete(projectId);
    }
    const currentPresMap = projectPresence.get(projectId);
    if (currentPresMap && currentPresMap.has(userId)) {
      currentPresMap.delete(userId);
      broadcastProjectCollab(projectId, { type: 'user_left', userId }, userId);
    }
  });
}

function event(req, res) {
  const projectId = req.params.projectId;
  const payload = req.body;
  if (!payload || !payload.userId) return res.status(400).json({ error: 'Missing userId' });

  payload.lastActive = Date.now();

  if (!projectPresence.has(projectId)) projectPresence.set(projectId, new Map());
  const presMap = projectPresence.get(projectId);

  if (payload.type === 'leave') {
    presMap.delete(payload.userId);
    broadcastProjectCollab(projectId, { type: 'user_left', userId: payload.userId }, payload.userId);
  } else {
    const existing = presMap.get(payload.userId) || {};
    presMap.set(payload.userId, { ...existing, ...payload });
    broadcastProjectCollab(projectId, payload, payload.userId);
  }

  res.json({ ok: true });
}

module.exports = {stream, event};
