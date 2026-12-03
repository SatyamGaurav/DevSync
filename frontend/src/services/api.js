// API client for RotSac Express Backend
import { auth } from './firebase';

const backendOrigin = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export const apiUrl = path => `${backendOrigin}${path}`;

export async function getAuthHeaders(includeJson = false) {
  const user = auth?.currentUser;
  let token = 'guest-dev-token';
  if (user) {
    try {
      token = await user.getIdToken();
    } catch {}
  }

  let localMemberId = '';
  let localUid = '';
  try {
    const raw = localStorage.getItem('rotsac-dev-user');
    if (raw) {
      const parsed = JSON.parse(raw);
      localMemberId = parsed.memberId || '';
      localUid = parsed.uid || '';
    }
  } catch {}

  return {
    'Authorization': `Bearer ${token}`,
    'x-member-id': localMemberId,
    'x-user-uid': localUid,
    ...(includeJson ? { 'Content-Type': 'application/json' } : {})
  };
}

export async function apiFetch(path, { method = 'GET', body, timeout = 25000 } = {}) {
  const headers = await getAuthHeaders(body !== undefined);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(apiUrl(path), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `Server returned HTTP ${response.status}.`);
    }
    return data;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('The Node backend request timed out.');
    }
    if (error instanceof TypeError) {
      throw new Error('RotSac API is unreachable. Check the API URL and backend service.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function getMyMemberId() {
  try {
    const data = await apiFetch('/api/me');
    return data.memberId;
  } catch {
    return null;
  }
}

export async function getReceivedInvitations() {
  try {
    const data = await apiFetch('/api/invitations');
    return data.invitations || [];
  } catch {
    return [];
  }
}

export async function respondToInvitation(projectId, action) {
  return apiFetch(`/api/invitations/${encodeURIComponent(projectId)}/respond`, {
    method: 'POST',
    body: { action }
  });
}

export async function getMemberIdentities(projectId) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/member-identities`);
}

export async function getMemberInvitations(projectId) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/member-invitations`);
}

export async function sendMemberInvitation(projectId, memberId, role, projectName) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/member-invitations`, {
    method: 'POST',
    body: { memberId, role, projectName }
  });
}

export async function revokeMemberInvitation(projectId, recipientId) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/member-invitations/${encodeURIComponent(recipientId)}/revoke`, {
    method: 'POST'
  });
}

export async function syncProjectFiles(projectId, project, nodes) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/sync`, {
    method: 'POST',
    body: { project, nodes }
  });
}

export async function fetchProjectSync(projectId) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/sync`);
}

export async function renameRemoteProject(projectId, name) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'PATCH',
    body: { name }
  });
}

export async function deleteRemoteProject(projectId) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'DELETE'
  });
}

export async function executeRemoteCode({ lang, name, code, stdin, projectId, signal }) {
  const user = auth?.currentUser;
  const token = user ? await user.getIdToken() : 'dev-guest-token';

  const response = await fetch(apiUrl('/api/execute'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({ lang, name, code, stdin, projectId }),
    signal
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Node runner rejected request (${response.status})`);
  }
  return data;
}

export async function startExecuteSession({ lang, code, stdin = '', projectId, closeStdinAfterInitial = false }) {
  return apiFetch('/api/execute/session', {
    method: 'POST',
    body: { lang, code, stdin, projectId, closeStdinAfterInitial }
  });
}

export async function startTerminalSession(projectId, { command, nodes, cwd = '', gitUser, githubToken }) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/terminal/session`, {
    method: 'POST',
    body: { command, nodes, cwd, gitUser, githubToken }
  });
}

export async function sendSessionStdin(sessionId, data = '', eof = false) {
  return apiFetch(`/api/execute/session/${encodeURIComponent(sessionId)}/stdin`, {
    method: 'POST',
    body: { data, eof }
  });
}

export async function stopExecuteSession(sessionId) {
  return apiFetch(`/api/execute/session/${encodeURIComponent(sessionId)}/stop`, {
    method: 'POST'
  });
}

export async function streamExecuteSession(sessionId, { onEvent, signal } = {}) {
  const headers = await getAuthHeaders(false);
  const response = await fetch(apiUrl(`/api/execute/session/${encodeURIComponent(sessionId)}/stream`), {
    method: 'GET',
    headers,
    signal
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `Stream failed (${response.status})`);
  }
  if (!response.body) throw new Error('Streaming is not supported by this browser.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep;
    while ((sep = buffer.indexOf('\n\n')) !== -1) {
      const rawEvent = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const dataLines = rawEvent
        .split(/\r?\n/)
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart());
      if (dataLines.length === 0) continue;
      try {
        const parsed = JSON.parse(dataLines.join('\n'));
        onEvent?.(parsed);
      } catch {}
    }
  }
}

// Git Version Control API
export async function gitStatus(projectId, nodes) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/git/status`, {
    method: 'POST',
    body: { nodes }
  });
}

export async function gitInit(projectId, { branch = 'main', nodes, gitUser } = {}) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/git/init`, {
    method: 'POST',
    body: { branch, nodes, gitUser }
  });
}

export async function gitStage(projectId, { files = ['.'], nodes } = {}) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/git/stage`, {
    method: 'POST',
    body: { files, nodes }
  });
}

export async function gitUnstage(projectId, { files = ['.'], nodes } = {}) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/git/unstage`, {
    method: 'POST',
    body: { files, nodes }
  });
}

export async function gitCommit(projectId, { message, stageAll = false, nodes, gitUser } = {}) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/git/commit`, {
    method: 'POST',
    body: { message, stageAll, nodes, gitUser }
  });
}

export async function gitBranch(projectId, { name, action = 'create', checkout = true, force = false, nodes } = {}) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/git/branch`, {
    method: 'POST',
    body: { name, action, checkout, force, nodes }
  });
}

export async function gitCheckout(projectId, { name, nodes } = {}) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/git/checkout`, {
    method: 'POST',
    body: { name, nodes }
  });
}

export async function gitMerge(projectId, { sourceBranch, nodes, gitUser } = {}) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/git/merge`, {
    method: 'POST',
    body: { sourceBranch, nodes, gitUser }
  });
}

export async function gitSetRemote(projectId, { name = 'origin', url } = {}) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/git/remote`, {
    method: 'POST',
    body: { name, url }
  });
}

export async function gitPush(projectId, { remote = 'origin', branch, setUpstream = true, githubToken, nodes } = {}) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/git/push`, {
    method: 'POST',
    body: { remote, branch, setUpstream, githubToken, nodes },
    timeout: 60000
  });
}

export async function gitPull(projectId, { remote = 'origin', branch, githubToken, nodes, gitUser } = {}) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/git/pull`, {
    method: 'POST',
    body: { remote, branch, githubToken, nodes, gitUser },
    timeout: 60000
  });
}

export async function gitDiff(projectId, { filePath, staged = false, nodes } = {}) {
  return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/git/diff`, {
    method: 'POST',
    body: { filePath, staged, nodes }
  });
}
