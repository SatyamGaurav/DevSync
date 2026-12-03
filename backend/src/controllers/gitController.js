'use strict';
const {db, production} = require('../config/firebase');
const authorizeProject = require('../models/projectAccess');
const {localInvitations, localNodes, localProjects} = require('../models/localStore');
const {broadcastProjectCollab} = require('../services/collaboration');
const gitService = require('../services/gitService');
const {createTerminalSession} = require('../services/terminalSession');

async function authorizeAndResolve(req, {requireWrite = false} = {}) {
  if (production) {
    throw Object.assign(new Error('Workspace Git/Terminal operations are disabled in production.'), {status: 503});
  }
  const pid = req.params.projectId;
  if (!db) {
    const currentMemberId = (req.user?.memberId || req.headers['x-member-id'] || '').trim().toLowerCase();
    if (currentMemberId) {
      const isRevoked = Array.from(localInvitations.values()).some(
        inv => inv.projectId === pid &&
          inv.recipientMemberId.toLowerCase() === currentMemberId &&
          inv.status === 'revoked'
      );
      if (isRevoked) {
        throw Object.assign(new Error('Your access to this workspace was revoked by the author.'), {status: 403});
      }
    }
    return {role: 'author'};
  }
  const access = await authorizeProject(req);
  if (requireWrite && access.role === 'viewer') {
    throw Object.assign(new Error('Viewers cannot modify repository state.'), {status: 403});
  }
  return access;
}

function resolveNodes(req) {
  const pid = req.params.projectId;
  const bodyNodes = req.body?.nodes;
  if (Array.isArray(bodyNodes) && bodyNodes.length > 0) {
    if (!db) localNodes.set(pid, bodyNodes);
    return bodyNodes;
  }
  return localNodes.get(pid) || null;
}

function resolveGitUser(req) {
  const name = (req.body?.gitUser?.name || req.user?.name || 'RotSac Developer').trim();
  const email = (req.body?.gitUser?.email || req.user?.email || 'developer@rotsac.local').trim();
  return {name, email};
}

function resolveGithubToken(req) {
  return String(req.headers['x-github-token'] || req.body?.githubToken || '').trim();
}

function broadcastSyncedNodes(req, syncedNodes) {
  const pid = req.params.projectId;
  if (!db && Array.isArray(syncedNodes)) {
    localNodes.set(pid, syncedNodes);
    broadcastProjectCollab(pid, {
      type: 'files_sync',
      projectId: pid,
      nodes: syncedNodes,
      project: localProjects.get(pid),
      senderId: req.user?.uid || req.headers['x-user-id']
    }, req.user?.uid || req.headers['x-user-id']);
  }
}

async function status(req, res) {
  await authorizeAndResolve(req);
  const nodes = resolveNodes(req);
  const data = gitService.getGitStatus(req.params.projectId, nodes);
  res.json(data);
}

async function init(req, res) {
  await authorizeAndResolve(req, {requireWrite: true});
  const nodes = resolveNodes(req);
  const data = gitService.initRepo(req.params.projectId, {
    defaultBranch: req.body?.branch || 'main',
    nodes,
    gitUser: resolveGitUser(req)
  });
  res.json(data);
}

async function stage(req, res) {
  await authorizeAndResolve(req, {requireWrite: true});
  const nodes = resolveNodes(req);
  const data = gitService.stageFiles(req.params.projectId, {
    files: req.body?.files || ['.'],
    nodes
  });
  res.json(data);
}

async function unstage(req, res) {
  await authorizeAndResolve(req, {requireWrite: true});
  const nodes = resolveNodes(req);
  const data = gitService.unstageFiles(req.params.projectId, {
    files: req.body?.files || ['.'],
    nodes
  });
  res.json(data);
}

async function commit(req, res) {
  await authorizeAndResolve(req, {requireWrite: true});
  const nodes = resolveNodes(req);
  const data = gitService.commitChanges(req.params.projectId, {
    message: req.body?.message,
    stageAll: Boolean(req.body?.stageAll),
    nodes,
    gitUser: resolveGitUser(req)
  });
  res.json(data);
}

async function branch(req, res) {
  await authorizeAndResolve(req, {requireWrite: true});
  const nodes = resolveNodes(req);
  const action = req.body?.action || 'create';
  if (action === 'delete') {
    const data = gitService.deleteBranch(req.params.projectId, {
      name: req.body?.name,
      force: Boolean(req.body?.force)
    });
    return res.json(data);
  }
  const data = gitService.createBranch(req.params.projectId, {
    name: req.body?.name,
    checkout: req.body?.checkout !== false,
    nodes
  });
  res.json(data);
}

async function checkout(req, res) {
  await authorizeAndResolve(req, {requireWrite: true});
  const nodes = resolveNodes(req);
  const data = gitService.checkoutBranch(req.params.projectId, {
    name: req.body?.name,
    nodes
  });
  broadcastSyncedNodes(req, data.syncedNodes);
  res.json(data);
}

async function merge(req, res) {
  await authorizeAndResolve(req, {requireWrite: true});
  const nodes = resolveNodes(req);
  const data = gitService.mergeBranch(req.params.projectId, {
    sourceBranch: req.body?.sourceBranch,
    nodes,
    gitUser: resolveGitUser(req)
  });
  broadcastSyncedNodes(req, data.syncedNodes);
  res.json(data);
}

async function setRemote(req, res) {
  await authorizeAndResolve(req, {requireWrite: true});
  const data = gitService.setRemote(req.params.projectId, {
    name: req.body?.name || 'origin',
    url: req.body?.url
  });
  res.json(data);
}

async function push(req, res) {
  await authorizeAndResolve(req, {requireWrite: true});
  const nodes = resolveNodes(req);
  const data = await gitService.pushRemote(req.params.projectId, {
    remote: req.body?.remote || 'origin',
    branch: req.body?.branch,
    setUpstream: req.body?.setUpstream !== false,
    githubToken: resolveGithubToken(req),
    nodes
  });
  res.json(data);
}

async function pull(req, res) {
  await authorizeAndResolve(req, {requireWrite: true});
  const nodes = resolveNodes(req);
  const data = await gitService.pullRemote(req.params.projectId, {
    remote: req.body?.remote || 'origin',
    branch: req.body?.branch,
    githubToken: resolveGithubToken(req),
    nodes,
    gitUser: resolveGitUser(req)
  });
  broadcastSyncedNodes(req, data.syncedNodes);
  res.json(data);
}

async function diff(req, res) {
  await authorizeAndResolve(req);
  const nodes = resolveNodes(req);
  const data = gitService.getDiff(req.params.projectId, {
    filePath: req.body?.filePath || req.query?.filePath,
    staged: Boolean(req.body?.staged ?? (req.query?.staged === 'true')),
    nodes
  });
  res.json(data);
}

async function startTerminalSession(req, res) {
  await authorizeAndResolve(req, {requireWrite: true});
  const nodes = resolveNodes(req);
  const session = createTerminalSession({
    uid: req.user.uid,
    projectId: req.params.projectId,
    command: req.body?.command || '',
    nodes,
    cwdRel: req.body?.cwd || '',
    gitUser: resolveGitUser(req),
    githubToken: resolveGithubToken(req),
    useLocalStore: !db
  });
  res.json({sessionId: session.id});
}

module.exports = {
  status,
  init,
  stage,
  unstage,
  commit,
  branch,
  checkout,
  merge,
  setRemote,
  push,
  pull,
  diff,
  startTerminalSession
};
