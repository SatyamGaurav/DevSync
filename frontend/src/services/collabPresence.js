import {apiUrl} from './api';
// RotSac Live Collaborative Presence & Cursor Tracking Engine
// Supports multi-tier sync: BroadcastChannel (local tabs/windows) + SSE/HTTP (Node server) + Firestore (Cloud)

import { db, isFirebaseConfigured, doc, collection, setDoc, deleteDoc, onSnapshot, serverTimestamp } from './firebase';

export const COLLAB_COLORS = [
  { name: 'Blue', hex: '#3b82f6', bg: 'rgba(59, 130, 246, 0.22)' },
  { name: 'Emerald', hex: '#10b981', bg: 'rgba(16, 185, 129, 0.22)' },
  { name: 'Purple', hex: '#8b5cf6', bg: 'rgba(139, 92, 246, 0.22)' },
  { name: 'Amber', hex: '#f59e0b', bg: 'rgba(245, 158, 11, 0.22)' },
  { name: 'Pink', hex: '#ec4899', bg: 'rgba(236, 72, 153, 0.22)' },
  { name: 'Cyan', hex: '#06b6d4', bg: 'rgba(6, 182, 212, 0.22)' },
  { name: 'Rose', hex: '#f43f5e', bg: 'rgba(244, 63, 94, 0.22)' },
  { name: 'Indigo', hex: '#6366f1', bg: 'rgba(99, 102, 241, 0.22)' }
];

export function getUserColor(id) {
  if (!id) return COLLAB_COLORS[0];
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i);
    hash |= 0;
  }
  const index = Math.abs(hash) % COLLAB_COLORS.length;
  return COLLAB_COLORS[index];
}

function getCollabHeaders(memberId, userId) {
  let token = 'guest-dev-token';
  try {
    token = localStorage.getItem('rotsac-auth-token') || 'guest-dev-token';
  } catch {}
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${token}`,
    'x-member-id': memberId || '',
    'x-user-id': userId || ''
  };
}

export class CollabPresenceManager {
  constructor(projectId, user, memberId, onError) {
    this.projectId = projectId;
    this.user = user;
    this.memberId = memberId || (user?.email ? user.email.split('@')[0] : 'dev');
    
    // Assign a unique session client suffix so separate tabs or incognito windows are always distinct active participants
    const sessionToken = globalThis.crypto.randomUUID();
    this.userId = sessionToken;
    this.onError = onError;
    this.lastInteraction = Date.now();
    this.userName = user?.displayName || this.memberId;
    this.color = getUserColor(user?.uid || this.userId);

    this.remoteUsers = new Map(); // userId -> userData
    this.listeners = new Set();
    this.editListeners = new Set();
    this.fileSyncListeners = new Set();
    this.permissionRevokedListeners = new Set();
    this.projectDeletedListeners = new Set();

    this.currentFileId = null;
    this.currentFilename = null;
    this.currentCursor = { line: 0, ch: 0 };
    this.currentSelection = null;
    this.isTyping = false;

    this.throttleTimer = null;
    this.typingTimeout = null;

    if (!isFirebaseConfigured) { this.initBroadcastChannel(); this.initSSE(); }
    this.initFirestore();

    // Send initial join presence
    this.broadcastPresence();

    // Heartbeat to keep presence active
    this.heartbeatInterval = setInterval(() => {
      this.cleanStaleUsers();
      this.broadcastPresence(true);
    }, 20000);

    // Unload handler
    this.onUnload = () => this.destroy();
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', this.onUnload);
    }
  }

  initBroadcastChannel() {
    if (typeof window === 'undefined' || !window.BroadcastChannel) return;
    try {
      this.channel = new BroadcastChannel(`rotsac-collab-${this.projectId}`);
      this.channel.onmessage = (event) => {
        this.handleIncomingEvent(event.data);
      };
    } catch {}
  }

  initSSE() {
    if (typeof window === 'undefined' || !window.EventSource) return;
    try {
      const token = typeof localStorage !== 'undefined' ? (localStorage.getItem('rotsac-auth-token') || 'guest-dev-token') : 'guest-dev-token';
      const sseUrl = apiUrl(`/api/projects/${encodeURIComponent(this.projectId)}/collab-stream?userId=${encodeURIComponent(this.userId)}&userName=${encodeURIComponent(this.userName)}&memberId=${encodeURIComponent(this.memberId)}&token=${encodeURIComponent(token)}`);
      this.eventSource = new EventSource(sseUrl);

      this.eventSource.onmessage = (e) => {
        try {
          const payload = JSON.parse(e.data);
          if (payload.type === 'sync_users' && Array.isArray(payload.users)) {
            for (const u of payload.users) {
              if (u.userId !== this.userId) {
                this.remoteUsers.set(u.userId, { ...u, color: getUserColor(u.userId) });
              }
            }
            this.notify();
          } else {
            this.handleIncomingEvent(payload);
          }
        } catch {}
      };

      this.eventSource.onerror = () => {
        // SSE reconnects automatically
      };
    } catch {}
  }

  initFirestore() {
    if (!isFirebaseConfigured || !db || !this.user) return;
    try {
      const presCol = collection(db, 'projects', this.projectId, 'presenceSessions');
      this.unsubFirestore = onSnapshot(presCol, (snap) => {
        const now = Date.now();
        snap.docChanges().forEach((change) => {
          const data = change.doc.data();
          const uid = change.doc.id;
          if (uid === this.userId) return;

          if (change.type === 'removed') {
            this.remoteUsers.delete(uid);
          } else if (data?.updatedAt?.toMillis && now - data.updatedAt.toMillis() < 65000) {
            this.remoteUsers.set(uid, {
              ...data,
              userId: uid,
              color: getUserColor(data.uid),
              lastActive: data.updatedAt.toMillis()
            });
          }
        });
        this.notify();
      }, error => this.onError?.(error));
    } catch (error) { this.onError?.(error); }
  }

  handleIncomingEvent(data) {
    if (!data || data.userId === this.userId) return;

    if (data.type === 'leave' || data.type === 'user_left') {
      this.remoteUsers.delete(data.userId);
      this.notify();
      return;
    }

    if (data.type === 'files_sync') {
      for (const listener of this.fileSyncListeners) {
        try { listener(data); } catch {}
      }
      return;
    }

    if (data.type === 'permission_revoked') {
      const myMemberId = (this.memberId || '').trim().toLowerCase();
      const myUid = (this.user?.uid || '').trim().toLowerCase();
      const targetMember = (data.recipientMemberId || data.targetId || '').trim().toLowerCase();

      const isTarget = targetMember && (
        myMemberId === targetMember ||
        targetMember.includes(myMemberId) ||
        myMemberId.includes(targetMember) ||
        myUid === targetMember
      );

      if (isTarget) {
        for (const listener of this.permissionRevokedListeners) {
          try { listener(data); } catch {}
        }
      }
      return;
    }

    if (data.type === 'project_deleted') {
      for (const listener of this.projectDeletedListeners) {
        try { listener(data); } catch {}
      }
      return;
    }

    if (data.type === 'edit') {
      // Remote keystroke / edit event
      for (const listener of this.editListeners) {
        try { listener(data); } catch {}
      }
    }

    // Update user cursor and presence state
    const existing = this.remoteUsers.get(data.userId) || {};
    this.remoteUsers.set(data.userId, {
      ...existing,
      ...data,
      color: getUserColor(data.userId),
      lastActive: Date.now()
    });

    this.notify();
  }

  cleanStaleUsers() {
    const now = Date.now();
    let changed = false;
    for (const [uid, user] of this.remoteUsers.entries()) {
      if (now - (user.lastActive || 0) > 65000) {
        this.remoteUsers.delete(uid);
        changed = true;
      }
    }
    if (changed) this.notify();
  }

  notify() {
    const usersList = Array.from(this.remoteUsers.values());
    for (const listener of this.listeners) {
      try { listener(usersList); } catch {}
    }
  }

  subscribe(callback) {
    this.listeners.add(callback);
    callback(Array.from(this.remoteUsers.values()));
    return () => this.listeners.delete(callback);
  }

  onEdit(callback) {
    this.editListeners.add(callback);
    return () => this.editListeners.delete(callback);
  }

  onFileSync(callback) {
    this.fileSyncListeners.add(callback);
    return () => this.fileSyncListeners.delete(callback);
  }

  onPermissionRevoked(callback) {
    this.permissionRevokedListeners.add(callback);
    return () => this.permissionRevokedListeners.delete(callback);
  }

  onProjectDeleted(callback) {
    this.projectDeletedListeners.add(callback);
    return () => this.projectDeletedListeners.delete(callback);
  }

  updateCursor({ fileId, filename, cursor, selection }) {
    const position = ({line, ch}) => ({line, ch});
    this.lastInteraction = Date.now();
    this.currentCursor = cursor ? position(cursor) : fileId === this.currentFileId ? this.currentCursor : {line: 0, ch: 0};
    if (fileId !== this.currentFileId) {
      this.isTyping = false;
      clearTimeout(this.typingTimeout);
    }
    this.currentFileId = fileId;
    this.currentFilename = filename;
    this.currentSelection = selection ? {from: position(selection.from), to: position(selection.to)} : null;

    if (!this.throttleTimer) {
      this.broadcastPresence();
      this.throttleTimer = setTimeout(() => {
        this.throttleTimer = null;
        this.broadcastPresence();
      }, isFirebaseConfigured ? 350 : 80);
    }
  }

  markTyping() {
    this.isTyping = true;
    this.updateCursor({ fileId: this.currentFileId, filename: this.currentFilename, selection: this.currentSelection });
    clearTimeout(this.typingTimeout);
    this.typingTimeout = setTimeout(() => {
      this.isTyping = false;
      this.broadcastPresence();
    }, 1500);
  }

  broadcastEdit({ fileId, content, cursor }) {
    this.markTyping();
    const payload = {
      type: 'edit',
      userId: this.userId,
      userName: this.userName,
      memberId: this.memberId,
      fileId,
      content,
      cursor: cursor || this.currentCursor,
      timestamp: Date.now()
    };

    // Broadcast through channel
    try { this.channel?.postMessage(payload); } catch {}

    // Post to server SSE relay
    try {
      if (!isFirebaseConfigured) fetch(apiUrl(`/api/projects/${encodeURIComponent(this.projectId)}/collab-event`), {
        method: 'POST',
        headers: getCollabHeaders(this.memberId, this.userId),
        body: JSON.stringify(payload)
      }).catch(() => {});
    } catch {}
  }

  broadcastPresence(heartbeat = false) {
    if (this.destroyed) return;
    const payload = {
      type: 'presence',
      userId: this.userId,
      userName: this.userName,
      memberId: this.memberId,
      fileId: this.currentFileId,
      filename: this.currentFilename,
      cursor: this.currentCursor,
      selection: this.currentSelection,
      isTyping: this.isTyping,
      idle: Date.now() - this.lastInteraction > 60000,
      lastActive: Date.now()
    };

    const { lastActive, ...position } = payload;
    const fingerprint = JSON.stringify([position, this.workspaceUid]);
    if (!heartbeat && this.lastPresence === fingerprint) return;
    this.lastPresence = fingerprint;

    // 1. BroadcastChannel (local tabs/windows)
    try { this.channel?.postMessage(payload); } catch {}

    // 2. Server SSE relay (network)
    try {
      if (!isFirebaseConfigured) fetch(apiUrl(`/api/projects/${encodeURIComponent(this.projectId)}/collab-event`), {
        method: 'POST',
        headers: getCollabHeaders(this.memberId, this.userId),
        body: JSON.stringify(payload)
      }).catch(() => {});
    } catch {}

    // 3. Firestore presence doc (cloud)
    if (isFirebaseConfigured && db && this.user) {
      try {
        const pDoc = doc(db, 'projects', this.projectId, 'presenceSessions', this.userId);
        setDoc(pDoc, {
          uid: this.user.uid,
          workspaceUid: this.workspaceUid || '',
          userName: this.userName.slice(0, 80),
          memberId: this.memberId.slice(0, 80),
          fileId: this.currentFileId || '',
          filename: this.currentFilename || '',
          cursor: this.currentCursor,
          selection: this.currentSelection || null,
          isTyping: this.isTyping,
          idle: payload.idle,
          updatedAt: serverTimestamp()
        }).then(() => {
          if (this.hadWriteError && !this.destroyed) this.onError?.(null);
          this.hadWriteError = false;
        }).catch(error => {
          if (this.destroyed) return;
          this.hadWriteError = true;
          this.lastPresence = null;
          this.onError?.(error);
        });
      } catch (error) { this.onError?.(error); }
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearInterval(this.heartbeatInterval);
    clearTimeout(this.throttleTimer);
    clearTimeout(this.typingTimeout);

    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', this.onUnload);
    }

    const leavePayload = { type: 'leave', userId: this.userId };
    try { this.channel?.postMessage(leavePayload); } catch {}
    try {
      if (!isFirebaseConfigured) fetch(apiUrl(`/api/projects/${encodeURIComponent(this.projectId)}/collab-event`), {
        method: 'POST',
        headers: getCollabHeaders(this.memberId, this.userId),
        body: JSON.stringify(leavePayload),
        keepalive: true
      }).catch(() => {});
    } catch {}

    if (this.channel) {
      try { this.channel.close(); } catch {}
    }

    if (this.eventSource) {
      try { this.eventSource.close(); } catch {}
    }

    if (this.unsubFirestore) {
      try { this.unsubFirestore(); } catch {}
    }

    if (isFirebaseConfigured && db && this.user) {
      try {
        const pDoc = doc(db, 'projects', this.projectId, 'presenceSessions', this.userId);
        deleteDoc(pDoc).catch(() => {});
      } catch {}
    }

    this.remoteUsers.clear();
    this.listeners.clear();
    this.editListeners.clear();
    this.fileSyncListeners.clear();
    this.permissionRevokedListeners.clear();
    this.projectDeletedListeners.clear();
  }
}
