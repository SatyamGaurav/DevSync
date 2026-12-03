// API client for RotSac Express Backend
import { auth } from './firebase';

const backendOrigin = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export const apiUrl = path => `${backendOrigin}${path}`;

export async function apiFetch(path, { method = 'GET', body, timeout = 25000 } = {}) {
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

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(apiUrl(path), {
      method,
      headers: {
        'Authorization': `Bearer ${token}`,
        'x-member-id': localMemberId,
        'x-user-uid': localUid,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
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
