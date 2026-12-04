import {Icon} from '../components/Icon';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useTheme } from '../context/ThemeContext';
import { CodeEditor } from '../components/CodeEditor';
import { DraftAutosave } from '../services/draftAutosave';
import { LiveCollaboration } from '../components/LiveCollaboration';
import { ReviewSubmission } from '../components/ReviewSubmission';
import { ReviewNotifications } from '../components/ReviewNotifications';
import { ContributionReview, Diff } from '../components/ContributionReview';
import {loadDraft, saveDraft, submitReview} from '../services/reviews';
import { CodeRunner, detectLanguage } from '../runner/codeRunner';
import { GitPanel } from '../components/GitPanel';
import { CollabPresenceManager } from '../services/collabPresence';
import {
  db,
  isFirebaseConfigured,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  serverTimestamp,
  Timestamp,
  writeBatch,
  runTransaction,
  onSnapshot,
  projectRef,
  memberRef,
  filesRef,
  membersRef,
  invitesRef,
  activityRef,
  versionsRef,
  nodeRef,
  initials,
  niceDate,
  relativeDate,
  safeFilename,
  languageOptions,
  errorMessage
} from '../services/firebase';
import {
  getMemberIdentities,
  getMemberInvitations,
  sendMemberInvitation,
  revokeMemberInvitation,
  syncProjectFiles,
  fetchProjectSync,
  renameRemoteProject,
  deleteRemoteProject,
  gitStatus,
  startTerminalSession,
  streamExecuteSession,
  sendSessionStdin,
  stopExecuteSession
} from '../services/api';

const LOCAL_PROJECTS_KEY = 'rotsac-local-projects';

function getFileIcon(name = '') {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const map = {
    js: 'JS', jsx: 'JS', mjs: 'JS', ts: 'TS', tsx: 'TS',
    py: 'PY', cpp: '〈〉', cc: '〈〉', c: '〈〉', java: '☕',
    css: '#', html: '<>', md: '↓', json: '{}',
    go: 'GO', rs: 'RS'
  };
  return map[ext] || '▤';
}

export function WorkspaceView({ projectId, onNavigate }) {
  const { user, memberId } = useAuth();
  const effectiveMemberId = memberId || (user?.email ? user.email.split('@')[0] : 'creator_000001');
  const { toast } = useToast();
  const { theme, isDark, toggleTheme } = useTheme();

  const [project, setProject] = useState(null);
  const [nodes, setNodes] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [focusedId, setFocusedId] = useState(null);
  const [myRole, setMyRole] = useState('author'); // author | editor | viewer
  const [closedFolders, setClosedFolders] = useState(new Set());
  const [loading, setLoading] = useState(true);

  // Editor State
  const [editorContent, setEditorContent] = useState('');
  const [loadedContent, setLoadedContent] = useState('');
  const [loadedRevision, setLoadedRevision] = useState(0);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [editorMeta, setEditorMeta] = useState({ lines: 1, characters: 0 });

  // Terminal / Run Panel State
  const [runPanelOpen, setRunPanelOpen] = useState(false);
  const [runStatus, setRunStatus] = useState('READY');
  const [isRunning, setIsRunning] = useState(false);
  const [runOutputs, setRunOutputs] = useState([]);
  const [stdinValue, setStdinValue] = useState('');
  const [expectedOutput, setExpectedOutput] = useState('');
  const [pythonRuntime, setPythonRuntime] = useState(import.meta.env.VITE_LOCAL_CONTAINER_RUNNER === 'true' ? 'node' : 'browser');
  const [jsRuntime, setJsRuntime] = useState(() => (!import.meta.env.PROD ? 'node' : 'browser')); // 'node' | 'browser'
  const [htmlPreviewDoc, setHtmlPreviewDoc] = useState('');
  const [terminalExpanded, setTerminalExpanded] = useState(false);
  const [terminalTab, setTerminalTab] = useState('terminal');
  const [terminalInput, setTerminalInput] = useState('');
  const [terminalHistory, setTerminalHistory] = useState([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [terminalCwd, setTerminalCwd] = useState('');
  const [terminalCmdRunning, setTerminalCmdRunning] = useState(false);
  const [problemsList, setProblemsList] = useState([]);

  // Git Version Control State
  const [gitState, setGitState] = useState(null);
  const [githubToken, setGithubToken] = useState(() => {
    try { return sessionStorage.getItem('rotsac-gh-token') || ''; } catch { return ''; }
  });

  // Right Pane State
  const [rightPaneOpen, setRightPaneOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('history'); // 'history' | 'team' | 'details' | 'trash'
  const [revisions, setRevisions] = useState([]);
  const [saveMessage, setSaveMessage] = useState('');
  const [previewRevision, setPreviewRevision] = useState(null);

  // Team Panel State
  const [members, setMembers] = useState([]);
  const [memberIdentities, setMemberIdentities] = useState([]);
  const [memberInvites, setMemberInvites] = useState([]);
  const [inviteMemberId, setInviteMemberId] = useState('');
  const [inviteMemberRole, setInviteMemberRole] = useState('editor');
  const [sendingInvite, setSendingInvite] = useState(false);
  const [shareableInvites, setShareableInvites] = useState([]);
  const [newInviteRole, setNewInviteRole] = useState('editor');
  const [createdShareLink, setCreatedShareLink] = useState('');

  // Modals
  const [fileModalOpen, setFileModalOpen] = useState(false);
  const [fileModalMode, setFileModalMode] = useState('file'); // 'file' | 'folder' | 'rename'
  const [fileModalName, setFileModalName] = useState('');
  const [fileModalParent, setFileModalParent] = useState('root');
  const [editingNode, setEditingNode] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [confirmDeleteProjectOpen, setConfirmDeleteProjectOpen] = useState(false);
  const [isDeletingProject, setIsDeletingProject] = useState(false);
  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [renameNewName, setRenameNewName] = useState('');
  const [isRenamingProject, setIsRenamingProject] = useState(false);

  // Revoke Access Confirmation & Notification Modals
  const [confirmRevokeModalOpen, setConfirmRevokeModalOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [isRevoking, setIsRevoking] = useState(false);
  const [revokedModalOpen, setRevokedModalOpen] = useState(false);
  const [revokedMessage, setRevokedMessage] = useState('');
  const [deletedByOwnerModalOpen, setDeletedByOwnerModalOpen] = useState(false);
  const [deletedByOwnerMessage, setDeletedByOwnerMessage] = useState('');

  // Live Collaborative Cursors & Presence
  const [collabUsers, setCollabUsers] = useState([]);
  const [presenceError, setPresenceError] = useState('');
  const [submission, setSubmission] = useState(null);
  const [loadedDraftId, setLoadedDraftId] = useState(null);
  const collabManagerRef = useRef(null);
  const selectedIdRef = useRef(selectedId);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  // Initialize Live Collaboration Manager (Real-time Cursors & Presence)
  useEffect(() => {
    if (!projectId || (isFirebaseConfigured && !user)) return;

    setPresenceError('');
    const manager = new CollabPresenceManager(projectId, user, effectiveMemberId, error => {
      setPresenceError(error ? errorMessage(error) : '');
    });
    collabManagerRef.current = manager;

    const unsubPresence = manager.subscribe((users) => {
      setCollabUsers(users);
    });

    const unsubEdits = manager.onEdit((editData) => {
      if (editData.fileId && editData.fileId === selectedIdRef.current) {
        setEditorContent(editData.content);
        setNodes(prev => prev.map(n => n.id === editData.fileId ? { ...n, content: editData.content } : n));
      } else if (editData.fileId) {
        setNodes(prev => prev.map(n => n.id === editData.fileId ? { ...n, content: editData.content } : n));
      }
    });

    const unsubFileSync = manager.onFileSync((syncData) => {
      if (Array.isArray(syncData.nodes) && syncData.nodes.length > 0) {
        setNodes(syncData.nodes);
        try {
          localStorage.setItem(`rotsac-nodes-${projectId}`, JSON.stringify(syncData.nodes));
        } catch {}
        if (selectedIdRef.current) {
          const currentFile = syncData.nodes.find(n => n.id === selectedIdRef.current);
          if (currentFile && currentFile.content !== undefined) {
            setEditorContent(currentFile.content);
            setLoadedContent(currentFile.content);
            setLoadedRevision(currentFile.revision || 0);
          }
        }
      }
      if (syncData.project) {
        setProject(prev => ({ ...prev, ...syncData.project }));
      }
    });

    const unsubRevoked = manager.onPermissionRevoked((data) => {
      // 1. Permanently delete project from this user's local projects & cache
      try {
        const localProjects = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
        const filtered = localProjects.filter(p => p.id !== projectId);
        localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(filtered));
        localStorage.removeItem(`rotsac-nodes-${projectId}`);
        localStorage.removeItem(`rotsac-revs-${projectId}`);
      } catch {}

      // 2. Open Access Revoked Modal
      setRevokedMessage(
        `Your permission to work on "${project?.name || data?.projectName || 'this workspace'}" was revoked by the author (${data?.revokedBy || 'Project Creator'}). You can no longer view or edit this project.`
      );
      setRevokedModalOpen(true);
      toast('Your access to this workspace was revoked by the author.', 'error');
    });

    const unsubProjectDeleted = manager.onProjectDeleted((data) => {
      // 1. Permanently delete project from this user's local projects & cache
      try {
        const localProjects = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
        const filtered = localProjects.filter(p => p.id !== projectId);
        localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(filtered));
        localStorage.removeItem(`rotsac-nodes-${projectId}`);
        localStorage.removeItem(`rotsac-revs-${projectId}`);
      } catch {}

      // 2. Open Project Deleted Modal
      setDeletedByOwnerMessage(
        `Workspace "${project?.name || data?.projectName || 'this project'}" was permanently deleted by the owner. It has been removed from your workspace.`
      );
      setDeletedByOwnerModalOpen(true);
      toast('This workspace was permanently deleted by the owner.', 'info');
    });

    return () => {
      unsubPresence();
      unsubEdits();
      unsubFileSync();
      unsubRevoked();
      unsubProjectDeleted();
      manager.destroy();
      collabManagerRef.current = null;
    };
  }, [projectId, user, effectiveMemberId]);

  // Runner Reference
  const terminalRef = useRef(null);
  const terminalInputRef = useRef(null);
  const terminalSessionRef = useRef(null);
  const stdinRef = useRef(null);
  const expectedRef = useRef(expectedOutput);
  const unsavedFiles = useRef(new Map());
  useEffect(() => { expectedRef.current = expectedOutput; }, [expectedOutput]);
  const codeRunnerRef = useRef(null);

  const handleGithubTokenChange = useCallback((token) => {
    setGithubToken(token);
    try {
      if (token) sessionStorage.setItem('rotsac-gh-token', token);
      else sessionStorage.removeItem('rotsac-gh-token');
    } catch {}
  }, []);

  const isAuthor = isFirebaseConfigured ? Boolean(user && project?.ownerId === user.uid) : myRole === 'author';
  const canEdit = isAuthor || myRole === 'editor';
  const isDraftEditor = Boolean(isFirebaseConfigured && user && project && !isAuthor && myRole === 'editor');
  const canEditMain = canEdit && !isDraftEditor;

  const autosave = useMemo(() => new DraftAutosave(
    (fileId, draft) => saveDraft(projectId, user.uid, fileId, draft.content, draft.baseRevision, draft.baseContent),
    error => toast(errorMessage(error), 'error')
  ), [projectId, user?.uid, toast]);

  useEffect(() => () => autosave.flushAll(), [autosave]);

  const appendTerminalOutput = useCallback((text, kind = 'stdout') => {
    setRunOutputs(prev => [...prev, { text, kind, id: Math.random().toString(36).slice(2) }]);
    requestAnimationFrame(() => {
      if (terminalRef.current) {
        terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
      }
    });
  }, []);

  // Initialize CodeRunner
  useEffect(() => {
    codeRunnerRef.current = new CodeRunner({
      onOutput: (text, kind) => {
        if (kind === 'stdin_wait') {
          requestAnimationFrame(() => terminalInputRef.current?.focus());
          return;
        }
        appendTerminalOutput(text, kind);
      },
      onStatusChange: (statusText, running) => {
        setRunStatus(statusText);
        setIsRunning(Boolean(running));
        if (running) {
          requestAnimationFrame(() => terminalInputRef.current?.focus());
        }
      },
      onDiagnostics: (diag) => {
        if (diag?.compileOutput) {
          setProblemsList(diag.compileOutput.split(/\r?\n/).filter(Boolean));
        } else if (diag?.exitCode === 0) {
          setProblemsList([]);
        }
      },
      getExpectedOutput: () => expectedRef.current
    });

    return () => {
      codeRunnerRef.current?.stop(true);
      if (terminalSessionRef.current) {
        terminalSessionRef.current.controller?.abort();
        stopExecuteSession(terminalSessionRef.current.sessionId).catch(() => {});
        terminalSessionRef.current = null;
      }
    };
  }, [projectId, appendTerminalOutput]);

  // Load Project & Files
  useEffect(() => {
    if (!projectId || !user) return;
    setLoading(true);

    if (isFirebaseConfigured && db) {
      // 1. Fetch Project & Member
      const initLoad = async () => {
        try {
          const [projSnap, memSnap] = await Promise.all([
            getDoc(projectRef(projectId)),
            getDoc(memberRef(projectId, user.uid))
          ]);

          if (!projSnap.exists()) {
            toast('Project not found or was deleted.', 'error');
            onNavigate('dashboard');
            return;
          }

          setProject({ id: projectId, ...projSnap.data() });
          setMyRole(memSnap.exists() ? memSnap.data().role : 'viewer');
        } catch (err) {
          toast(errorMessage(err), 'error');
        }
      };

      initLoad();

      // 2. Realtime Project Updates
      const unsubProject = onSnapshot(projectRef(projectId), snap => {
        if (snap.exists()) setProject({ id: projectId, ...snap.data() });
      });

      // 3. Realtime Member Updates
      const unsubMembers = onSnapshot(membersRef(projectId), snap => {
        const mems = snap.docs.map(d => d.data());
        setMembers(mems);
        const me = mems.find(m => m.userId === user.uid);
        if (me) setMyRole(me.role);
      });

      // 4. Realtime Files Tree Updates
      const unsubFiles = onSnapshot(filesRef(projectId), snap => {
        const fileList = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        setNodes(fileList);
        setLoading(false);
      });

      return () => {
        unsubProject();
        unsubMembers();
        unsubFiles();
      };
    } else {
      // Local development / multi-window offline mode
      const loadLocalOrBackend = async () => {
        let syncedProject = null;
        let syncedNodes = null;

        try {
          const syncData = await fetchProjectSync(projectId);
          if (syncData?.project) syncedProject = syncData.project;
          if (Array.isArray(syncData?.nodes) && syncData.nodes.length > 0) {
            syncedNodes = syncData.nodes;
          }
        } catch (err) {
          if (err.message && (err.message.toLowerCase().includes('revoked') || err.message.includes('403'))) {
            try {
              const localProjects = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
              const filtered = localProjects.filter(p => p.id !== projectId);
              localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(filtered));
              localStorage.removeItem(`rotsac-nodes-${projectId}`);
              localStorage.removeItem(`rotsac-revs-${projectId}`);
            } catch {}
            setRevokedMessage('Your permission to access this workspace was revoked by the project author. You can no longer work on this project.');
            setRevokedModalOpen(true);
            setLoading(false);
            return;
          }
        }

        const localProjects = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
        const cachedProj = localProjects.find(p => p.id === projectId);
        const resolvedProj = syncedProject || cachedProj || {
          id: projectId,
          name: 'Workspace Playground',
          description: 'Local workspace environment',
          language: 'javascript',
          status: 'active',
          myRole: 'author'
        };

        setProject(resolvedProj);
        setMyRole(resolvedProj.myRole || (resolvedProj.ownerId === user?.uid ? 'author' : 'editor'));

        const localNodes = JSON.parse(localStorage.getItem(`rotsac-nodes-${projectId}`) || '[]');
        let finalNodes = syncedNodes || (localNodes.length > 0 ? localNodes : null);

        if (!finalNodes || finalNodes.length === 0) {
          // If no files exist anywhere, generate the starter file matching this project's language (e.g. main.cpp, script.py, etc.)
          const [filePath, starterContent] = starterFile(resolvedProj.language || 'javascript');
          const basename = filePath.split('/').pop();
          const folderId = 'node_src_' + projectId;
          const fileId = 'node_file_' + projectId;
          finalNodes = [
            {
              id: folderId,
              name: 'src',
              parentId: 'root',
              type: 'folder',
              content: '',
              revision: 0,
              trashed: false
            },
            {
              id: fileId,
              name: basename,
              parentId: folderId,
              type: 'file',
              content: starterContent,
              revision: 1,
              trashed: false
            }
          ];
        }

        // Cache files in this window's local storage and set state
        localStorage.setItem(`rotsac-nodes-${projectId}`, JSON.stringify(finalNodes));
        setNodes(finalNodes);
        setLoading(false);

        // If backend didn't have these nodes yet, sync them to backend so collaborators get them!
        if (!syncedNodes && finalNodes.length > 0) {
          try {
            await syncProjectFiles(projectId, resolvedProj, finalNodes);
          } catch {}
        }
      };

      loadLocalOrBackend();
    }
  }, [projectId, user, onNavigate, toast]);

  // Find currently active node
  const activeNode = useMemo(() => {
    return nodes.find(n => n.id === selectedId) || null;
  }, [nodes, selectedId]);

  useEffect(() => {
    if (!isFirebaseConfigured || !activeNode || isSaving || activeNode.revision <= loadedRevision) return;
    if (isDirty && (!isDraftEditor || editorContent !== activeNode.content)) return;
    unsavedFiles.current.delete(activeNode.id);
    setIsDirty(false);
    setEditorContent(activeNode.content);
    setLoadedContent(activeNode.content);
    setLoadedRevision(activeNode.revision);
  }, [activeNode, editorContent, isDraftEditor, isDirty, isSaving, loadedRevision]);

  // Select first file if none selected
  useEffect(() => {
    if (!selectedId && nodes.length > 0) {
      const first = nodes.find(n => n.type === 'file' && !n.trashed);
      if (first) {
        setSelectedId(first.id);
        setFocusedId(first.id);
        setEditorContent(first.content || '');
        setLoadedContent(first.content || '');
        setLoadedRevision(first.revision || 0);
        setIsDirty(false);
      }
    }
  }, [nodes, selectedId]);

  const recoveryKey = user?.uid && selectedId ? JSON.stringify(['rotsac-buffer', user.uid, projectId, selectedId]) : null;
  useEffect(() => {
    if (!canEdit || !recoveryKey || !activeNode || unsavedFiles.current.has(selectedId)) return;
    try {
      const draft = JSON.parse(sessionStorage.getItem(recoveryKey));
      if (!draft || typeof draft.content !== 'string' || typeof draft.baseContent !== 'string' ||
          !Number.isInteger(draft.baseRevision)) return;
      if (draft.content === activeNode.content) {
        sessionStorage.removeItem(recoveryKey);
        return;
      }
      unsavedFiles.current.set(selectedId, draft);
      setLoadedRevision(draft.baseRevision);
      setLoadedContent(draft.baseContent);
      setEditorContent(draft.content);
      setIsDirty(true);
    } catch (error) {
      toast('Could not restore this tab’s unsaved buffer.', 'error');
    }
  }, [activeNode, canEdit, recoveryKey, selectedId, toast]);

  useEffect(() => {
    if (!isDraftEditor || !selectedId || !user?.uid) return;
    let active = true;
    loadDraft(projectId, user.uid, selectedId).then(draft => {
      if (!active) return;
      setLoadedDraftId(selectedId);
      if (!draft || draft.content === draft.baseContent || draft.content === activeNode?.content || unsavedFiles.current.has(selectedId)) return;
      unsavedFiles.current.set(selectedId, draft);
      setEditorContent(draft.content);
      setLoadedContent(draft.baseContent);
      setLoadedRevision(draft.baseRevision);
      setIsDirty(draft.content !== draft.baseContent);
    }).catch(error => { if (active) toast(error.message, 'error'); });
    return () => { active = false; };
  }, [isDraftEditor, selectedId, projectId, user?.uid, toast, activeNode?.content]);

  useEffect(() => {
    const manager = collabManagerRef.current;
    if (!manager) return;
    manager.workspaceUid = isDraftEditor ? user.uid : '';
    manager.updateCursor({fileId: activeNode?.id, filename: activeNode?.name, selection: null});
  }, [activeNode?.id, activeNode?.name, isDraftEditor, projectId, user, effectiveMemberId]);

  // File selection
  const handleSelectNode = (node) => {
    if (!node) return;
    setFocusedId(node.id);

    if (node.type === 'folder') {
      setClosedFolders(prev => {
        const next = new Set(prev);
        if (next.has(node.id)) next.delete(node.id);
        else next.add(node.id);
        return next;
      });
      return;
    }

    if (isSaving || node.id === selectedId) return;
    const draft = unsavedFiles.current.get(node.id);
    setLoadedDraftId(null);
    setSelectedId(node.id);
    setEditorContent(draft?.content ?? node.content ?? '');
    setLoadedContent(draft?.baseContent ?? node.content ?? '');
    setLoadedRevision(draft?.baseRevision ?? node.revision ?? 0);
    setIsDirty(Boolean(draft && draft.content !== draft.baseContent));
  };

  // Revisions history
  const historyRequest = useRef(0);
  const loadRevisions = useCallback(async () => {
    const request = ++historyRequest.current;
    if (!activeNode || activeNode.type !== 'file') {
      setRevisions([]);
      return;
    }

    if (isFirebaseConfigured && db) {
      try {
        const snap = await getDocs(
          query(versionsRef(projectId, activeNode.id), orderBy('revision', 'desc'))
        );
        if (request === historyRequest.current) setRevisions(snap.docs.map(d => ({ id: d.id, fileId: activeNode.id, ...d.data() })));
      } catch (err) {
        console.warn('Could not load revisions:', err);
      }
    } else {
      // Local demo revisions
      const stored = JSON.parse(localStorage.getItem(`rotsac-revs-${projectId}-${activeNode.id}`) || '[]');
      if (stored.length === 0) {
        const initRev = [
          {
            id: 'rev_0',
            revision: 0,
            message: 'Initial file creation',
            content: activeNode.content || '',
            createdAt: new Date()
          }
        ];
        setRevisions(initRev);
      } else {
        setRevisions(stored);
      }
    }
  }, [activeNode, projectId]);

  useEffect(() => {
    if (rightPaneOpen && activeTab === 'history') {
      loadRevisions();
    }
  }, [rightPaneOpen, activeTab, loadRevisions]);

  // Save Revision
  const handleSave = async (restoreContent) => {
    if (!activeNode || !canEdit || isSaving || (isDraftEditor && loadedDraftId !== activeNode.id)) return;

    const contentToSave = restoreContent !== undefined ? restoreContent : editorContent;
    if (contentToSave.length > 150000) {
      toast('File exceeds 150,000 character limit.', 'error');
      return;
    }

    if (isDraftEditor) {
      if (submission || activeNode.type !== 'file' || activeNode.trashed) return;
      if (activeNode.revision !== loadedRevision || activeNode.content !== loadedContent) {
        toast('The approved file changed. Update the draft base before submitting.', 'error');
        return;
      }
      if (contentToSave === loadedContent) {
        toast('There are no changes to submit.', 'info');
        return;
      }
      setSubmission({file: activeNode, before: loadedContent, after: contentToSave, baseRevision: loadedRevision});
      return;
    }
    if (!canEditMain) return;

    const note = restoreContent !== undefined
      ? `Restored revision`
      : (saveMessage.trim() || 'Saved changes');

    setIsSaving(true);

    try {
      if (isFirebaseConfigured && db) {
        const versionRef = doc(versionsRef(projectId, activeNode.id));
        const actRef = doc(activityRef(projectId));

        const newRev = await runTransaction(db, async tx => {
          const fresh = await tx.get(nodeRef(projectId, activeNode.id));
          if (!fresh.exists()) throw new Error('File no longer exists.');
          const data = fresh.data();
          if (data.trashed || data.type !== 'file' || data.revision !== loadedRevision || data.content !== loadedContent) {
            throw new Error('Another collaborator saved this file first. Please copy your changes and refresh.');
          }
          const nextRevision = (data.revision || 0) + 1;
          const now = serverTimestamp();

          tx.update(nodeRef(projectId, activeNode.id), {
            content: contentToSave,
            revision: nextRevision,
            updatedAt: now,
            updatedBy: user.uid
          });
          tx.set(versionRef, {
            content: contentToSave,
            message: note.slice(0, 200),
            revision: nextRevision,
            createdAt: now,
            createdBy: user.uid
          });
          tx.set(actRef, {
            actorId: user.uid,
            action: 'save',
            detail: `Saved ${activeNode.name} · r${nextRevision}`,
            createdAt: now
          });
          tx.update(projectRef(projectId), { updatedAt: now });

          return nextRevision;
        });

        try { if (recoveryKey) sessionStorage.removeItem(recoveryKey); } catch {}
        unsavedFiles.current.delete(activeNode.id);
        setLoadedRevision(newRev);
        setLoadedContent(contentToSave);
        setEditorContent(contentToSave);
        setIsDirty(false);
        setSaveMessage('');
        toast(`Revision r${newRev} saved.`, 'success');
        if (rightPaneOpen && activeTab === 'history') loadRevisions();
        if (!import.meta.env.PROD) {
          gitStatus(projectId).then(setGitState).catch(() => {});
        }
      } else {
        // Local save
        const nextRev = loadedRevision + 1;
        const updatedNodes = nodes.map(n =>
          n.id === activeNode.id ? { ...n, content: contentToSave, revision: nextRev } : n
        );
        localStorage.setItem(`rotsac-nodes-${projectId}`, JSON.stringify(updatedNodes));
        setNodes(updatedNodes);

        // Sync to backend and broadcast to collaborators
        try {
          syncProjectFiles(projectId, project, updatedNodes).catch(() => {});
        } catch {}

        const revItem = {
          id: 'rev_' + nextRev,
          revision: nextRev,
          message: note,
          content: contentToSave,
          createdAt: new Date()
        };
        const prevRevs = JSON.parse(localStorage.getItem(`rotsac-revs-${projectId}-${activeNode.id}`) || '[]');
        localStorage.setItem(`rotsac-revs-${projectId}-${activeNode.id}`, JSON.stringify([revItem, ...prevRevs]));
        setRevisions([revItem, ...prevRevs]);

        unsavedFiles.current.delete(activeNode.id);
        setLoadedRevision(nextRev);
        setLoadedContent(contentToSave);
        setEditorContent(contentToSave);
        setIsDirty(false);
        setSaveMessage('');
        toast(`Revision r${nextRev} saved.`, 'success');
        if (!import.meta.env.PROD) {
          gitStatus(projectId, updatedNodes).then(setGitState).catch(() => {});
        }
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Sync project nodes back from Git checkout / pull / terminal file mutations
  const applySyncedNodesFromGit = useCallback((syncedNodes) => {
    if (!Array.isArray(syncedNodes)) return;
    setNodes(syncedNodes);
    try {
      localStorage.setItem(`rotsac-nodes-${projectId}`, JSON.stringify(syncedNodes));
    } catch {}
    const currentId = selectedIdRef.current;
    if (currentId) {
      const updatedFile = syncedNodes.find(n => n.id === currentId && !n.trashed && n.type === 'file');
      if (updatedFile) {
        setEditorContent(updatedFile.content || '');
        setLoadedContent(updatedFile.content || '');
        setLoadedRevision(updatedFile.revision || 0);
        setIsDirty(false);
        unsavedFiles.current.delete(currentId);
      } else {
        const first = syncedNodes.find(n => n.type === 'file' && !n.trashed);
        setSelectedId(first ? first.id : null);
        setFocusedId(first ? first.id : null);
        setEditorContent(first ? (first.content || '') : '');
        setLoadedContent(first ? (first.content || '') : '');
        setLoadedRevision(first ? (first.revision || 0) : 0);
        setIsDirty(false);
      }
    }
    if (!isFirebaseConfigured && syncedNodes.length > 0) {
      syncProjectFiles(projectId, project, syncedNodes).catch(() => {});
    }
  }, [projectId, project]);

  // Refresh Git status when workspace loads
  useEffect(() => {
    if (!projectId || loading || import.meta.env.PROD) return;
    gitStatus(projectId, isAuthor ? nodes : undefined).then(setGitState).catch(() => {});
  }, [projectId, loading, isAuthor]);

  // Run Code
  const handleRun = useCallback(() => {
    if (!activeNode || activeNode.type !== 'file' || activeNode.trashed) {
      toast('Open a file before running code.', 'info');
      return;
    }

    setRunPanelOpen(true);
    setTerminalTab('terminal');
    const lang = detectLanguage(activeNode.name);
    setRunOutputs([]);
    setProblemsList([]);

    if (lang === 'html' || lang === 'css') {
      // Live HTML/CSS preview
      const previewCode = activeNode.name.endsWith('.css')
        ? `<!doctype html><style>${editorContent}</style><h1>CSS Live Preview</h1><p>RotSac Workspace</p><button>Example Button</button>`
        : editorContent;
      setHtmlPreviewDoc(previewCode);
    } else {
      setHtmlPreviewDoc('');
    }

    codeRunnerRef.current?.run({
      name: activeNode.name,
      code: editorContent,
      stdin: stdinValue,
      projectId,
      pythonRuntime,
      jsRuntime
    });
    requestAnimationFrame(() => terminalInputRef.current?.focus());
  }, [activeNode, editorContent, stdinValue, projectId, pythonRuntime, jsRuntime, toast]);

  // Execute interactive CLI / Git command in Terminal
  const executeTerminalCommand = useCallback(async (rawCommand) => {
    const cmd = String(rawCommand || '').trim();
    if (!cmd) return;

    setRunPanelOpen(true);
    setTerminalTab('terminal');
    setTerminalHistory(prev => (prev.at(-1) === cmd ? prev : [...prev.slice(-49), cmd]));
    setHistoryIndex(-1);

    const branchTag = gitState?.initialized && gitState?.branch ? ` (${gitState.branch})` : '';
    const cwdTag = terminalCwd ? `/${terminalCwd}` : '';
    appendTerminalOutput(`rotsac@workspace:${cwdTag || '~'}${branchTag} ➜ ${cmd}\n`, 'prompt');

    if (cmd === 'clear' || cmd === 'cls') {
      setRunOutputs([]);
      return;
    }

    if (cmd === 'run' || cmd.startsWith('run ')) {
      handleRun();
      return;
    }

    if (terminalSessionRef.current) {
      terminalSessionRef.current.controller?.abort();
      stopExecuteSession(terminalSessionRef.current.sessionId).catch(() => {});
      terminalSessionRef.current = null;
    }

    const controller = new AbortController();
    setTerminalCmdRunning(true);
    setRunStatus('RUNNING');

    // Include latest unsaved editor buffer when syncing workspace files if active file exists
    const effectiveNodes = activeNode && activeNode.type === 'file'
      ? nodes.map(n => (n.id === activeNode.id ? { ...n, content: editorContent } : n))
      : nodes;

    try {
      const { sessionId } = await startTerminalSession(projectId, {
        command: cmd,
        nodes: effectiveNodes,
        cwd: terminalCwd,
        gitUser: {
          name: user?.displayName || 'RotSac Developer',
          email: user?.email || 'developer@rotsac.local'
        },
        githubToken
      });

      terminalSessionRef.current = { sessionId, controller };

      await streamExecuteSession(sessionId, {
        signal: controller.signal,
        onEvent: (ev) => {
          if (ev.type === 'clear') {
            setRunOutputs([]);
          } else if (ev.type === 'cwd') {
            setTerminalCwd(ev.cwd || '');
          } else if (ev.type === 'stdout' || ev.type === 'stderr' || ev.type === 'info') {
            appendTerminalOutput(ev.text, ev.type);
          } else if (ev.type === 'nodes_sync' && Array.isArray(ev.syncedNodes)) {
            applySyncedNodesFromGit(ev.syncedNodes);
          } else if (ev.type === 'git_sync') {
            if (ev.git) setGitState(ev.git);
            if (Array.isArray(ev.syncedNodes)) applySyncedNodesFromGit(ev.syncedNodes);
          } else if (ev.type === 'exit') {
            setRunStatus(ev.exitCode === 0 ? 'FINISHED' : 'ERROR');
          }
        }
      });
    } catch (err) {
      if (err.name !== 'AbortError') {
        appendTerminalOutput(`${err.message || 'Terminal command failed.'}\n`, 'stderr');
        setRunStatus('ERROR');
      }
    } finally {
      terminalSessionRef.current = null;
      setTerminalCmdRunning(false);
      requestAnimationFrame(() => terminalInputRef.current?.focus());
    }
  }, [
    projectId,
    nodes,
    activeNode,
    editorContent,
    terminalCwd,
    gitState,
    user,
    githubToken,
    handleRun,
    appendTerminalOutput,
    applySyncedNodesFromGit
  ]);

  const handleTerminalSubmit = async (e) => {
    e?.preventDefault();
    const text = terminalInput;

    // 1. Running code session -> send interactive stdin
    if (isRunning && codeRunnerRef.current?.isRunning()) {
      try {
        if (!await codeRunnerRef.current.sendStdin(text + '\n')) return;
        setTerminalInput('');
        appendTerminalOutput(text + '\n', 'stdin');
      } catch (err) {
        appendTerminalOutput(`Failed to send input: ${err.message}\n`, 'stderr');
      }
      return;
    }

    // 2. Running terminal CLI session -> send stdin
    if (terminalCmdRunning && terminalSessionRef.current?.sessionId) {
      setTerminalInput('');
      appendTerminalOutput(text + '\n', 'stdin');
      try {
        await sendSessionStdin(terminalSessionRef.current.sessionId, text + '\n');
      } catch (err) {
        appendTerminalOutput(`Failed to send input: ${err.message}\n`, 'stderr');
      }
      return;
    }

    // 3. Idle -> run terminal command (git init, git commit, git push, ls, python, etc.)
    if (!text.trim()) return;
    setTerminalInput('');
    await executeTerminalCommand(text);
  };

  // Create or Rename File/Folder
  const handleFileSubmit = async (e) => {
    e.preventDefault();
    if (!canEditMain) return;
    const name = fileModalName.trim();
    if (!safeFilename(name)) {
      toast('Use 1–80 characters without slashes or illegal characters.', 'error');
      return;
    }

    const renaming = fileModalMode === 'rename' && editingNode;
    const parentId = renaming ? editingNode.parentId : fileModalParent;
    const siblings = nodes.filter(
      n => n.parentId === parentId && !n.trashed && (!renaming || n.id !== editingNode.id)
    );
    if (siblings.some(n => n.name.toLowerCase() === name.toLowerCase())) {
      toast('Another file or folder already has this name.', 'error');
      return;
    }

    try {
      if (fileModalMode === 'rename' && editingNode) {
        if (isFirebaseConfigured && db) {
          const batch = writeBatch(db);
          batch.update(nodeRef(projectId, editingNode.id), {
            name,
            language: editingNode.type === 'folder' ? '' : (detectLanguage(name) || 'other'),
            updatedAt: serverTimestamp(),
            updatedBy: user.uid
          });
          await batch.commit();
        } else {
          const updated = nodes.map(n => n.id === editingNode.id ? { ...n, name, language: n.type === 'folder' ? '' : (detectLanguage(name) || 'other') } : n);
          localStorage.setItem(`rotsac-nodes-${projectId}`, JSON.stringify(updated));
          setNodes(updated);
          syncProjectFiles(projectId, project, updated).catch(() => {});
        }
        toast('Renamed successfully.', 'success');
      } else {
        const isFolder = fileModalMode === 'folder';
        const newId = 'node_' + Math.random().toString(36).slice(2, 10);
        const newNode = {
          name,
          parentId: fileModalParent,
          type: isFolder ? 'folder' : 'file',
          content: '',
          language: isFolder ? '' : (detectLanguage(name) || 'other'),
          revision: 0,
          trashed: false
        };

        if (isFirebaseConfigured && db) {
          const nodeDoc = nodeRef(projectId, newId);
          const batch = writeBatch(db);
          const now = serverTimestamp();
          batch.set(nodeDoc, {
            ...newNode,
            createdBy: user.uid,
            updatedBy: user.uid,
            createdAt: now,
            updatedAt: now
          });
          if (!isFolder) {
            batch.set(doc(versionsRef(projectId, nodeDoc.id)), {
              content: '',
              message: 'Created file',
              revision: 0,
              createdAt: now,
              createdBy: user.uid
            });
          }
          await batch.commit();
        } else {
          const updated = [...nodes, { id: newId, ...newNode }];
          localStorage.setItem(`rotsac-nodes-${projectId}`, JSON.stringify(updated));
          setNodes(updated);
          syncProjectFiles(projectId, project, updated).catch(() => {});
        }

        if (!isFolder) {
          setSelectedId(newId);
          setFocusedId(newId);
          setEditorContent('');
          setLoadedContent('');
          setLoadedRevision(0);
          setIsDirty(false);
        }

        toast(`${isFolder ? 'Folder' : 'File'} created.`, 'success');
      }

      setFileModalOpen(false);
      setFileModalName('');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  // Move to trash or restore
  const handleTrashToggle = async (node, trashed) => {
    if (!node || !canEditMain) return;

    if (trashed && !window.confirm(`Move "${node.name}" to trash? Revision history is preserved.`)) {
      return;
    }

    try {
      if (isFirebaseConfigured && db) {
        await updateDoc(nodeRef(projectId, node.id), {
          trashed,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid
        });
      } else {
        const updated = nodes.map(n => n.id === node.id ? { ...n, trashed } : n);
        localStorage.setItem(`rotsac-nodes-${projectId}`, JSON.stringify(updated));
        setNodes(updated);
        syncProjectFiles(projectId, project, updated).catch(() => {});
      }

      if (trashed && selectedId === node.id) {
        setSelectedId(null);
        setEditorContent('');
        setLoadedContent('');
      }

      toast(trashed ? 'Moved to trash.' : 'Restored from trash.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  // Delete entire project (Author only)
  const handleDeleteWorkspace = async () => {
    setIsDeletingProject(true);
    try {
      // 1. Remote backend deletion & SSE broadcast
      try {
        await deleteRemoteProject(projectId);
      } catch {}

      // 2. Broadcast deletion across all browser windows and tabs
      try {
        const bcCollab = new BroadcastChannel(`rotsac-collab-${projectId}`);
        bcCollab.postMessage({ type: 'project_deleted', projectId, projectName: project?.name || 'Project' });
        bcCollab.close();
      } catch {}
      try {
        const bcInvites = new BroadcastChannel('rotsac-invites-sync');
        bcInvites.postMessage({ type: 'project_deleted', projectId, projectName: project?.name || 'Project' });
        bcInvites.close();
      } catch {}

      // 3. Firestore deletion cascade
      if (isFirebaseConfigured && db && user) {
        const batch = writeBatch(db);
        batch.delete(projectRef(projectId));
        batch.delete(doc(db, 'users', user.uid, 'projectRefs', projectId));
        batch.delete(memberRef(projectId, user.uid));

        // Cascade delete member projectRefs
        try {
          const membersSnap = await getDocs(collection(db, 'projects', projectId, 'members'));
          membersSnap.docs.forEach(mDoc => {
            batch.delete(doc(db, 'users', mDoc.id, 'projectRefs', projectId));
            batch.delete(mDoc.ref);
          });
        } catch {}

        await batch.commit();
      }

      // 4. Local storage cleanup
      try {
        const stored = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
        const filtered = stored.filter(p => p.id !== projectId);
        localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(filtered));
        localStorage.removeItem(`rotsac-nodes-${projectId}`);
        localStorage.removeItem(`rotsac-revs-${projectId}`);
      } catch {}

      toast(`Workspace "${project?.name || 'Project'}" deleted permanently for all members.`, 'info');
      setConfirmDeleteProjectOpen(false);
      onNavigate?.('dashboard');
    } catch (err) {
      toast(`Failed to delete project: ${err.message}`, 'error');
    } finally {
      setIsDeletingProject(false);
    }
  };

  // Rename Workspace
  const handleRenameWorkspace = async (e) => {
    e?.preventDefault();
    const trimmed = renameNewName.trim();
    if (!trimmed) {
      toast('Workspace name cannot be empty.', 'error');
      return;
    }

    setIsRenamingProject(true);
    try {
      if (isFirebaseConfigured && db && user) {
        const batch = writeBatch(db);
        batch.update(projectRef(projectId), { name: trimmed, updatedAt: serverTimestamp() });
        batch.update(doc(db, 'users', user.uid, 'projectRefs', projectId), { name: trimmed, updatedAt: serverTimestamp() });
        await batch.commit();
      }

      // Update in local storage
      try {
        const stored = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
        const updated = stored.map(p => p.id === projectId ? { ...p, name: trimmed, updatedAt: new Date().toISOString() } : p);
        localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(updated));
      } catch {}

      // Rename on backend server
      try {
        renameRemoteProject(projectId, trimmed).catch(() => {});
      } catch {}

      setProject(prev => prev ? { ...prev, name: trimmed } : prev);
      toast(`Workspace renamed to "${trimmed}".`, 'success');
      setRenameModalOpen(false);
    } catch (err) {
      toast(`Failed to rename workspace: ${err.message}`, 'error');
    } finally {
      setIsRenamingProject(false);
    }
  };

  // Team: Send Member ID Invitation
  const handleSendMemberInvite = async (e) => {
    e.preventDefault();
    if (!inviteMemberId.trim() || sendingInvite) return;
    setSendingInvite(true);

    try {
      await sendMemberInvitation(projectId, inviteMemberId.trim().toLowerCase(), inviteMemberRole, project?.name || 'Workspace Project');
      try {
        const syncChannel = new BroadcastChannel('rotsac-invites-sync');
        syncChannel.postMessage({ type: 'invite_sent', recipientMemberId: inviteMemberId.trim() });
        syncChannel.close();
      } catch {}
      toast(`Invitation sent to ${inviteMemberId}. They will see it on their dashboard.`, 'success');
      setInviteMemberId('');
      loadMemberInvitationsList();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSendingInvite(false);
    }
  };

  const loadMemberInvitationsList = useCallback(async () => {
    if (!isAuthor) return;
    try {
      const data = await getMemberInvitations(projectId);
      setMemberInvites(data.invitations || []);
    } catch {}
  }, [isAuthor, projectId]);

  const loadTeamMembers = useCallback(async () => {
    try {
      const data = await getMemberIdentities(projectId);
      setMemberIdentities(data.members || []);
    } catch {}
  }, [projectId]);

  // Execute member / invitation revocation with confirmation
  const handleExecuteRevoke = async () => {
    if (!revokeTarget || isRevoking) return;
    setIsRevoking(true);
    try {
      const targetId = revokeTarget.recipientId || revokeTarget.memberId;
      await revokeMemberInvitation(projectId, targetId);

      // Broadcast immediately across tabs & windows
      try {
        const syncChannel = new BroadcastChannel('rotsac-invites-sync');
        syncChannel.postMessage({
          type: 'permission_revoked',
          projectId,
          recipientMemberId: revokeTarget.memberId || targetId
        });
        syncChannel.close();
      } catch {}

      toast(`Access revoked for ${revokeTarget.displayName || revokeTarget.memberId}.`, 'info');
      setConfirmRevokeModalOpen(false);
      setRevokeTarget(null);
      loadMemberInvitationsList();
      loadTeamMembers();
    } catch (err) {
      toast(err.message || 'Failed to revoke access.', 'error');
    } finally {
      setIsRevoking(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'team') {
      loadTeamMembers();
      if (isAuthor) loadMemberInvitationsList();
    }
  }, [activeTab, isAuthor, loadTeamMembers, loadMemberInvitationsList]);

  // Tree computation
  const childrenByParent = useMemo(() => {
    const groups = new Map();
    for (const node of nodes) {
      if (node.trashed) continue;
      const siblings = groups.get(node.parentId) || [];
      siblings.push(node);
      groups.set(node.parentId, siblings);
    }
    for (const siblings of groups.values()) {
      siblings.sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'folder' ? -1 : 1);
    }
    return groups;
  }, [nodes]);

  const trashedNodes = useMemo(() => nodes.filter(n => n.trashed), [nodes]);

  // Compute file path breadcrumb
  const getFilePath = (node) => {
    if (!node) return '';
    const parts = [node.name];
    let curr = node;
    const visited = new Set([node.id]);
    while (curr.parentId !== 'root') {
      const parent = nodes.find(n => n.id === curr.parentId);
      if (!parent || visited.has(parent.id)) break;
      parts.unshift(parent.name);
      visited.add(parent.id);
      curr = parent;
    }
    return parts.join(' / ');
  };

  // Recursive tree component
  const renderTree = (parentId = 'root', depth = 0) => {
    const items = childrenByParent.get(parentId) || [];
    if (items.length === 0 && depth === 0) {
      return <div className="tree-stale">No files yet. Create your first file.</div>;
    }

    return items.map(n => {
      const isFolder = n.type === 'folder';
      const isSelected = selectedId === n.id || focusedId === n.id;
      const isCollapsed = closedFolders.has(n.id);
      const ext = (n.name.split('.').pop() || '').toLowerCase();
      const icon = isFolder ? (isCollapsed ? '📁' : '📂') : getFileIcon(n.name);

      return (
        <React.Fragment key={n.id}>
          <button
            type="button"
            className={`tree-row ${isFolder ? 'folder' : ''} ${isSelected ? 'selected' : ''}`}
            style={{ paddingLeft: `${14 + depth * 14}px` }}
            onClick={() => handleSelectNode(n)}
            title={getFilePath(n)}
          >
            <span className="tree-chevron">
              {isFolder ? (isCollapsed ? '▸' : '▾') : ''}
            </span>
            <span className={`tree-icon ${!isFolder ? `file-type ${ext}` : ''}`}>{icon}</span>
            <span className="tree-name">{n.name}</span>
          </button>
          {isFolder && !isCollapsed && renderTree(n.id, depth + 1)}
        </React.Fragment>
      );
    });
  };

  const visibleFileCount = nodes.filter(n => !n.trashed && n.type === 'file').length;
  const visibleFolderCount = nodes.filter(n => !n.trashed && n.type === 'folder').length;

  return (
    <div className="app-page project-page">
      <div className="app-layout">
        {/* Left Sidebar */}
        <aside className={`app-sidebar ${sidebarOpen ? 'is-open' : ''}`} id="sidebar">
          <a
            href="/"
            className="app-brand"
            onClick={e => { e.preventDefault(); onNavigate('dashboard'); }}
          >
            <img src="/assets/original-logo.png" alt="RotSac logo" />
            <span>RotSac<span className="brand-dot">.</span></span>
          </a>

          <p className="project-side-title">CURRENT / PROJECT</p>
          <div className="project-sidebar-subtitle">
            {project?.name || 'Loading project…'}
          </div>

          <nav className="side-links">
            <button
              type="button"
              className="side-link"
              onClick={() => onNavigate('dashboard')}
            >
              <span className="side-icon">▦</span> Dashboard <span className="side-shortcut">↗</span>
            </button>
            <button
              type="button"
              className="side-link current"
              onClick={() => { setRightPaneOpen(false); setSidebarOpen(false); }}
            >
              <span className="side-icon">▤</span> File explorer
            </button>
            <button
              type="button"
              className="side-link"
              onClick={() => { setActiveTab('history'); setRightPaneOpen(true); setSidebarOpen(false); }}
            >
              <span className="side-icon">↶</span> Revisions
            </button>
            {!import.meta.env.PROD && (
              <button
                type="button"
                className="side-link"
                onClick={() => { setActiveTab('git'); setRightPaneOpen(true); setSidebarOpen(false); }}
              >
                <span className="side-icon">⎇</span> Git Control
              </button>
            )}
            <button
              type="button"
              className="side-link"
              onClick={() => { setActiveTab('team'); setRightPaneOpen(true); setSidebarOpen(false); }}
            >
              <span className="side-icon">◎</span> Team & access
            </button>
            <button
              type="button"
              className="side-link"
              onClick={() => { setActiveTab('details'); setRightPaneOpen(true); setSidebarOpen(false); }}
            >
              <span className="side-icon">◇</span> Project details
            </button>
          </nav>

          <div className="side-divider" />
          <div className="side-heading">YOUR PERMISSION</div>
          <div style={{ padding: '0 13px' }}>
            <span className={`pill ${myRole === 'viewer' ? 'viewer' : ''}`}>
              {myRole.toUpperCase()}
            </span>
            <p style={{ fontSize: '11px', color: '#87968b', marginTop: '15px', lineHeight: '1.8' }}>
              {isAuthor
                ? 'You created this project. Only you can manage roles and invitations.'
                : canEdit
                ? (isDraftEditor ? 'You can edit your drafts and submit them for review.' : 'You can edit files, create folders, and save revisions.')
                : 'You have viewer access. Editing is disabled.'}
            </p>
          </div>

          <div className="side-spacer" />
          <div className="sidebar-foot">
            <span className="side-online" /> REACT WORKSPACE <span>✳</span>
          </div>

          <button
            type="button"
            className="sidebar-profile"
            onClick={() => onNavigate('dashboard')}
          >
            <span className="mini-avatar">{initials(user?.displayName || 'RS')}</span>
            <span className="sidebar-person">
              <strong>{user?.displayName || 'Your account'}</strong>
              <small>Return to dashboard</small>
            </span>
            <span>↗</span>
          </button>
        </aside>

        {/* Main Workspace Frame */}
        <div className="main-shell">
          {/* Topbar */}
          <header className="app-topbar window-topbar-header">
            <div className="topbar-left">
              <div className="window-dots" aria-hidden="true" title="RotSac Workspace">
                <b />
                <b />
                <b />
              </div>
              <button
                type="button"
                className="mobile-menu"
                onClick={() => setSidebarOpen(!sidebarOpen)}
                aria-label="Toggle menu"
              >
                ☰
              </button>
              <div className="window-title">
                <span className="window-logo">〈〉</span> rotsac / <span className="workspace-name-span">{project?.name || 'playground'}</span>
                {canEdit && (
                  <button
                    type="button"
                    className="topbar-rename-btn"
                    title="Rename workspace"
                    onClick={() => {
                      setRenameNewName(project?.name || '');
                      setRenameModalOpen(true);
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'inherit',
                      opacity: 0.65,
                      cursor: 'pointer',
                      padding: '0 5px',
                      fontSize: '11px',
                      verticalAlign: 'middle',
                      transition: 'opacity 0.15s ease'
                    }}
                    onMouseEnter={e => e.currentTarget.style.opacity = '1'}
                    onMouseLeave={e => e.currentTarget.style.opacity = '0.65'}
                  >
                    ✎
                  </button>
                )} — project
              </div>
              <span className="pill">{project?.status?.toUpperCase() || 'ACTIVE'}</span>
              {!import.meta.env.PROD && gitState?.initialized && (
                <button
                  type="button"
                  className="pill"
                  onClick={() => { setActiveTab('git'); setRightPaneOpen(true); }}
                  title="Open Git Version Control"
                  style={{ border: 'none', cursor: 'pointer' }}
                >
                  ⎇ {gitState.branch}{gitState.statusFiles?.length ? ` · ${gitState.statusFiles.length}` : ''}
                </button>
              )}

              {isFirebaseConfigured && project && user && (
                <LiveCollaboration projectId={projectId} members={members} identities={memberIdentities}
                  sessions={collabUsers} nodes={nodes} uid={user.uid} error={presenceError} onOpen={loadTeamMembers} />
              )}
            </div>

            <div className="project-toolbar">
              {isDraftEditor && <ReviewNotifications uid={user.uid} />}
              {isFirebaseConfigured && project && (isAuthor || isDraftEditor) && (
                <ContributionReview projectId={projectId} projectName={project.name} uid={user?.uid} owner={isAuthor}
                  identities={memberIdentities} onOpen={loadTeamMembers} />
              )}
              {submission && isDraftEditor && (
                <ReviewSubmission file={submission.file} before={submission.before} after={submission.after}
                  onClose={() => setSubmission(null)} onSubmit={async details => {
                    const {file, before, after, baseRevision} = submission;
                    const draft = {content: after, baseRevision, baseContent: before};
                    autosave.schedule(file.id, draft);
                    await autosave.flush(file.id);
                    if (file.id === selectedIdRef.current) {
                      unsavedFiles.current.set(file.id, draft);
                      setEditorContent(after);
                      setIsDirty(true);
                    }
                    await submitReview(projectId, user.uid, file.id, after, baseRevision, before, details);
                    toast('Contribution submitted for owner review.', 'success');
                  }} />
              )}
              {isDraftEditor && activeNode?.type === 'file' && activeNode.revision !== loadedRevision && (
                <button type="button" className="compact-btn" disabled={isSaving} onClick={async () => {
                  setIsSaving(true);
                  try {
                    await autosave.flush(activeNode.id);
                    await saveDraft(projectId, user.uid, activeNode.id, editorContent, activeNode.revision, activeNode.content);
                    unsavedFiles.current.set(activeNode.id, {content: editorContent, baseRevision: activeNode.revision, baseContent: activeNode.content});
                    setLoadedRevision(activeNode.revision);
                    setLoadedContent(activeNode.content);
                    setIsDirty(editorContent !== activeNode.content);
                  } catch (error) {
                    toast(error.message, 'error');
                  } finally {
                    setIsSaving(false);
                  }
                }}>Keep draft and update its base revision</button>
              )}
              <button
                type="button"
                className="compact-btn"
                onClick={() => {
                  setTerminalTab('terminal');
                  setRunPanelOpen(true);
                  requestAnimationFrame(() => terminalInputRef.current?.focus());
                }}
                title="Open Interactive Terminal & Input"
              >
                Terminal
              </button>
              <button
                type="button"
                className="compact-btn"
                disabled={!canEditMain}
                onClick={() => {
                  setFileModalMode('file');
                  setFileModalName('');
                  setFileModalParent(activeNode ? (activeNode.type === 'folder' ? activeNode.id : activeNode.parentId) : 'root');
                  setFileModalOpen(true);
                }}
              >
                <Icon name="file" /> File
              </button>
              <button
                type="button"
                className="compact-btn"
                onClick={() => {
                  setActiveTab('team');
                  setRightPaneOpen(true);
                }}
              >
                <Icon name="members" /> Team
              </button>
              <button
                type="button"
                className="compact-btn run-action"
                onClick={handleRun}
                disabled={!activeNode || isRunning}
                title="Run the selected file (Ctrl/Cmd + Enter)"
              >
                {isRunning ? 'Running…' : '▶ Run code'}
              </button>
              <button
                type="button"
                className="compact-btn primary-save"
                onClick={() => handleSave()}
                disabled={!canEdit || isSaving || !activeNode || (isDraftEditor && (!isDirty || loadedDraftId !== activeNode.id))}
                title={isDraftEditor ? 'Open review submission (Ctrl/Cmd + S)' : 'Save approved file (Ctrl/Cmd + S)'}
              >
                <Icon name="save" /> {isDraftEditor ? 'Save for Review' : 'Save'} {isDirty && '●'}
              </button>
              <button
                type="button"
                className="topbar-theme-toggle"
                onClick={toggleTheme}
                title={`Switch to ${isDark ? 'Light' : 'Dark'} mode`}
              >
                {isDark ? '☀️ Light' : '🌙 Dark'}
              </button>
              <button
                type="button"
                className="topbar-avatar"
                onClick={() => onNavigate('dashboard')}
                title="Dashboard"
              >
                {initials(user?.displayName || 'RS')}
              </button>
            </div>
          </header>

          {/* Main Area: Explorer + Code Editor + Output Panel */}
          <main className="project-main">
            {/* File Explorer Pane */}
            <section className="explorer-pane" aria-label="File explorer">
              <div className="pane-header">
                EXPLORER
                <div className="pane-actions">
                  <button
                    type="button"
                    title="New folder"
                    disabled={!canEditMain}
                    onClick={() => {
                      setFileModalMode('folder');
                      setFileModalName('');
                      setFileModalParent(activeNode ? (activeNode.type === 'folder' ? activeNode.id : activeNode.parentId) : 'root');
                      setFileModalOpen(true);
                    }}
                  >
                    <Icon name="folder" />
                  </button>
                  <button
                    type="button"
                    title="New file"
                    disabled={!canEditMain}
                    onClick={() => {
                      setFileModalMode('file');
                      setFileModalName('');
                      setFileModalParent(activeNode ? (activeNode.type === 'folder' ? activeNode.id : activeNode.parentId) : 'root');
                      setFileModalOpen(true);
                    }}
                  >
                    <Icon name="plus" />
                  </button>
                </div>
              </div>

              <div className="repo-heading">
                <span>{project?.name?.toUpperCase() || 'PROJECT ROOT'}</span>
                <small>⌄</small>
              </div>

              <div className="explorer-tree" id="explorer-tree">
                {loading ? <div className="tree-stale">Loading files…</div> : renderTree('root')}
              </div>

              <div className="explorer-activity-section">
                <div className="mock-sidebar-separator" style={{ height: 1, background: '#252e28', margin: '14px 14px' }} />
                <div style={{ padding: '0 16px 8px', fontSize: '9px', letterSpacing: '0.8px', color: '#7a8c81', fontFamily: 'var(--mono)' }}>
                  PROJECT ACTIVITY
                </div>
                <div style={{ padding: '0 16px 12px', fontSize: '11px', color: '#cad5cd', fontFamily: 'var(--mono)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: '#86efac' }}>✳</span> Project timeline
                  <small style={{ color: '#7e9185', fontSize: '9px', marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
                    <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#4ade80', display: 'inline-block' }} />
                    In sync
                  </small>
                </div>
              </div>

              <div className="explorer-bottom">
                YOUR PROJECT FILES <b>{visibleFileCount} files / {visibleFolderCount} folders</b>
                <div className="project-sidebar-actions">
                  <button
                    type="button"
                    className="compact-btn"
                    disabled={!canEditMain || !focusedId}
                    onClick={() => {
                      const nodeToRename = nodes.find(n => n.id === focusedId);
                      if (!nodeToRename) return;
                      setEditingNode(nodeToRename);
                      setFileModalMode('rename');
                      setFileModalName(nodeToRename.name);
                      setFileModalOpen(true);
                    }}
                  >
                    <Icon name="rename" /> Rename
                  </button>
                  <button
                    type="button"
                    className="compact-btn danger-btn"
                    disabled={!canEditMain || !focusedId}
                    onClick={() => {
                      const nodeToTrash = nodes.find(n => n.id === focusedId);
                      if (nodeToTrash) handleTrashToggle(nodeToTrash, true);
                    }}
                  >
                    <Icon name="trash" /> Trash
                  </button>
                </div>
              </div>
            </section>

            {/* Central Code Editor */}
            <section className="editor-shell" aria-label="Code editor">
              <div className="editor-tabbar">
                <div className="editor-tab">
                  {activeNode && (
                    <span className={`file-type ${(activeNode.name.split('.').pop() || '').toLowerCase()}`}>
                      {getFileIcon(activeNode.name)}
                    </span>
                  )}
                  <span>{activeNode?.name || 'app.js'}</span>
                  {activeNode && (
                    <span
                      className="tab-close"
                      title="Close file"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedId(null);
                        setFocusedId(null);
                      }}
                    >
                      ×
                    </span>
                  )}
                </div>
                <div className="tab-actions">
                  <span className="editor-statusline">
                    {isDraftEditor ? 'YOUR DRAFT · ' : 'MAIN PROJECT · '}
                    {canEdit ? (isDirty ? 'UNSAVED CHANGES' : 'ALL CHANGES SAVED') : 'READ ONLY'}
                  </span>
                  <button
                    type="button"
                    className="tab-action-btn"
                    title="New File"
                    disabled={!canEditMain}
                    onClick={() => {
                      setFileModalMode('file');
                      setFileModalName('');
                      setFileModalParent('root');
                      setFileModalOpen(true);
                    }}
                  >
                    <Icon name="plus" />
                  </button>
                  <span className="tab-more" title="More Options">···</span>
                </div>
              </div>

              <div className="editor-breadcrumb">
                {activeNode ? (
                  <>
                    <span>src</span> <span>/</span> <span>{activeNode.name}</span> <span>/</span> <b>{activeNode.name.replace(/\.[^/.]+$/, '')}</b>
                  </>
                ) : (
                  <span>src <span>/</span> playground <span>/</span> <b>main</b></span>
                )}
              </div>

              <div className="editor-area">
                {activeNode ? (
                  <CodeEditor
                    value={editorContent}
                    filename={activeNode.name}
                    fileId={activeNode.id}
                    readOnly={isSaving || !canEdit || (isDraftEditor && loadedDraftId !== activeNode.id)}
                    onChange={(newVal) => {
                      setEditorContent(newVal);
                      const dirty = newVal !== loadedContent;
                      setIsDirty(dirty);
                      const draft = {content: newVal, baseContent: loadedContent, baseRevision: loadedRevision};
                      try {
                        if (dirty) sessionStorage.setItem(recoveryKey, JSON.stringify(draft));
                        else sessionStorage.removeItem(recoveryKey);
                      } catch {
                        toast('Tab recovery storage is full or unavailable. Save before reloading.', 'error');
                      }
                      if (dirty || isDraftEditor) unsavedFiles.current.set(activeNode.id, draft);
                      else unsavedFiles.current.delete(activeNode.id);
                      if (isDraftEditor && newVal.length <= 150000) autosave.schedule(activeNode.id, draft);
                      if (isFirebaseConfigured) collabManagerRef.current?.markTyping();
                      else collabManagerRef.current?.broadcastEdit({
                        fileId: activeNode.id,
                        content: newVal
                      });
                    }}
                    onCursorActivity={({ cursor, selection }) => {
                      collabManagerRef.current?.updateCursor({
                        fileId: activeNode.id,
                        filename: activeNode.name,
                        cursor,
                        selection
                      });
                    }}
                    remoteUsers={collabUsers.filter(session => (session.workspaceUid || '') === (isDraftEditor ? user.uid : ''))}
                    onSave={() => handleSave()}
                    onRun={handleRun}
                    onMetaChange={setEditorMeta}
                  />
                ) : (
                  <div className="empty-editor">
                    <div className="empty-editor-symbol">〈✳〉</div>
                    <h3>A fresh page.</h3>
                    <p>Select a file from the explorer or create a new file to start coding.</p>
                  </div>
                )}
              </div>

              {/* Collapsible Notes / Terminal Strip when Terminal is closed */}
              {!runPanelOpen && (
                <div
                  className="editor-terminal-strip"
                  onClick={() => setRunPanelOpen(true)}
                  title="Click to open Terminal & Output"
                >
                  <span>
                    <span style={{ fontSize: 11 }}>⌄</span> &nbsp; PROJECT NOTES & TERMINAL
                  </span>
                  <span className="strip-actions">✳ &nbsp; ···</span>
                </div>
              )}

              {/* VS Code All-Black Terminal Panel */}
              {runPanelOpen && (
                <section
                  className={`vscode-terminal ${terminalExpanded ? 'height-expanded' : 'height-normal'}`}
                  aria-label="Integrated VS Code Terminal"
                >
                  {/* Titlebar with tabs & actions */}
                  <div className="terminal-titlebar">
                    <div className="terminal-tabs">
                      <button
                        type="button"
                        className={`terminal-tab ${terminalTab === 'terminal' ? 'active' : ''}`}
                        onClick={() => setTerminalTab('terminal')}
                      >
                        <span className="terminal-pulse-dot" /> TERMINAL
                      </button>
                      <button
                        type="button"
                        className={`terminal-tab ${terminalTab === 'output' ? 'active' : ''}`}
                        onClick={() => setTerminalTab('output')}
                      >
                        OUTPUT
                      </button>
                      <button
                        type="button"
                        className={`terminal-tab ${terminalTab === 'problems' ? 'active' : ''}`}
                        onClick={() => setTerminalTab('problems')}
                      >
                        PROBLEMS
                      </button>

                      {activeNode?.name && (
                        <span className="terminal-lang-badge">
                          {detectLanguage(activeNode.name)?.toUpperCase()}
                        </span>
                      )}

                      <span className={`terminal-status-pill status-${runStatus.toLowerCase().replace(/\s+/g, '-')}`}>
                        <span className="terminal-pulse-dot" />
                        {runStatus}
                      </span>
                    </div>

                    <div className="terminal-actions-bar">
                      {/* Dark Mode Button in Terminal as requested */}
                      <button
                        type="button"
                        className="terminal-theme-btn"
                        onClick={toggleTheme}
                        title={`Switch website to ${isDark ? 'Light' : 'Dark'} mode`}
                      >
                        {isDark ? '☀️ Light' : '🌙 Dark'}
                      </button>

                      {/* Expand / Minimize Height */}
                      <button
                        type="button"
                        className="terminal-btn"
                        onClick={() => setTerminalExpanded(!terminalExpanded)}
                        title={terminalExpanded ? 'Restore Terminal Size' : 'Maximize Terminal Size'}
                      >
                        {terminalExpanded ? '▼ Collapse' : '▲ Expand'}
                      </button>

                      {/* Copy */}
                      <button
                        type="button"
                        className="terminal-btn"
                        onClick={() => {
                          const text = runOutputs.map(o => o.text).join('');
                          navigator.clipboard.writeText(text);
                          toast('Terminal output copied.', 'info');
                        }}
                        title="Copy Output"
                      >
                        📋 Copy
                      </button>

                      {/* Clear */}
                      <button
                        type="button"
                        className="terminal-btn"
                        onClick={() => setRunOutputs([])}
                        title="Clear Terminal"
                      >
                        🗑 Clear
                      </button>

                      {/* Stop */}
                      <button
                        type="button"
                        className="terminal-btn terminal-btn-stop"
                        disabled={!isRunning && !terminalCmdRunning}
                        onClick={() => {
                          if (isRunning) codeRunnerRef.current?.stop();
                          if (terminalCmdRunning && terminalSessionRef.current) {
                            terminalSessionRef.current.controller?.abort();
                            stopExecuteSession(terminalSessionRef.current.sessionId).catch(() => {});
                            terminalSessionRef.current = null;
                            setTerminalCmdRunning(false);
                            setRunStatus('STOPPED');
                            appendTerminalOutput('\n^C\n', 'info');
                          }
                        }}
                        title="Stop Execution"
                      >
                        ⏹ Stop
                      </button>

                      {/* Close */}
                      <button
                        type="button"
                        className="terminal-btn"
                        onClick={() => {
                          codeRunnerRef.current?.stop(true);
                          if (terminalSessionRef.current) {
                            terminalSessionRef.current.controller?.abort();
                            stopExecuteSession(terminalSessionRef.current.sessionId).catch(() => {});
                            terminalSessionRef.current = null;
                            setTerminalCmdRunning(false);
                          }
                          setRunPanelOpen(false);
                        }}
                        title="Close Terminal Panel"
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  {/* Terminal Content: Drawer + Screen */}
                  <div className="terminal-content-grid">
                    <div className="terminal-drawer">
                      {!import.meta.env.PROD && detectLanguage(activeNode?.name) === 'python' && (
                        <div className="terminal-drawer-field">
                          <label className="terminal-drawer-label" htmlFor="py-runtime">
                            PYTHON RUNTIME
                          </label>
                          <select
                            id="py-runtime"
                            className="terminal-drawer-select"
                            value={pythonRuntime}
                            onChange={e => setPythonRuntime(e.target.value)}
                          >
                            <option value="node">Python · isolated Docker</option>
                            <option value="browser">Browser · Pyodide (WASM)</option>
                          </select>
                        </div>
                      )}

                      {!import.meta.env.PROD && detectLanguage(activeNode?.name) === 'javascript' && (
                        <div className="terminal-drawer-field">
                          <label className="terminal-drawer-label" htmlFor="js-runtime">
                            JS RUNTIME
                          </label>
                          <select
                            id="js-runtime"
                            className="terminal-drawer-select"
                            value={jsRuntime}
                            onChange={e => setJsRuntime(e.target.value)}
                          >
                            <option value="node">Node.js · isolated Docker</option>
                            <option value="browser">Browser · Web Worker</option>
                          </select>
                        </div>
                      )}

                      <div className="terminal-drawer-field">
                        <label className="terminal-drawer-label" htmlFor="run-stdin-area">
                          Pre-filled stdin <span>(optional)</span>
                        </label>
                        <textarea
                          id="run-stdin-area"
                          ref={stdinRef}
                          spellCheck={false}
                          className="terminal-drawer-input"
                          placeholder="Leave blank for live input with Docker, or enter all input here"
                          rows={2}
                          value={stdinValue}
                          onChange={e => setStdinValue(e.target.value)}
                        />
                      </div>

                      <div className="terminal-drawer-field">
                        <label className="terminal-drawer-label" htmlFor="run-expected-area">
                          EXPECTED OUTPUT <span>(auto-check)</span>
                        </label>
                        <textarea
                          id="run-expected-area"
                          className="terminal-drawer-input"
                          placeholder="Expected stdout to mark Pass/Fail"
                          rows={2}
                          value={expectedOutput}
                          onChange={e => setExpectedOutput(e.target.value)}
                        />
                      </div>
                    </div>

                    <div
                      className="terminal-screen-wrap"
                      onClick={() => {
                        const sel = window.getSelection?.()?.toString();
                        if (!sel) terminalInputRef.current?.focus();
                      }}
                    >
                      <div className="terminal-screen" ref={terminalRef}>
                        {terminalTab === 'problems' ? (
                          problemsList.length === 0 ? (
                            <span style={{ color: '#5e7264' }}>✓ No compilation problems detected.</span>
                          ) : (
                            problemsList.map((line, i) => (
                              <span key={i} className="terminal-line line-stderr" style={{ display: 'block' }}>
                                {line}
                              </span>
                            ))
                          )
                        ) : (
                          <>
                            <div className="terminal-prompt-row">
                              <span className="terminal-prompt-user">rotsac@workspace</span>
                              <span>:</span>
                              <span className="terminal-prompt-path">~/{terminalCwd || (activeNode ? activeNode.name : 'src')}</span>
                              {gitState?.initialized && gitState?.branch && (
                                <span className="terminal-git-branch">({gitState.branch})</span>
                              )}
                              <span className="terminal-prompt-arrow">➜</span>
                              <span>{isRunning ? `running ${activeNode?.name}` : 'interactive terminal ready'}</span>
                            </div>

                            {runOutputs.length === 0 ? (
                              <span style={{ color: '#5e7264' }}>
                                ▶ Type a command (`git init`, `git status`, `git commit -m "..."`, `git push`, `help`) or press "▶ Run code" and enter live input below.
                              </span>
                            ) : (
                              runOutputs
                                .filter(o => terminalTab !== 'output' || (o.kind !== 'prompt'))
                                .map(o => (
                                  <span key={o.id} className={`terminal-line line-${o.kind}`}>
                                    {o.text}
                                  </span>
                                ))
                            )}

                            {htmlPreviewDoc && (
                              <iframe
                                className="run-preview"
                                title="Sandboxed HTML Preview"
                                sandbox="allow-scripts allow-forms"
                                srcDoc={htmlPreviewDoc}
                                style={{
                                  width: '100%',
                                  height: '240px',
                                  border: '1px solid #232c26',
                                  borderRadius: '6px',
                                  marginTop: '12px',
                                  background: '#ffffff'
                                }}
                              />
                            )}
                          </>
                        )}
                      </div>

                      {/* Interactive Terminal Input Bar (Live Stdin + Git / Shell CLI) */}
                      <form className="terminal-input-bar" onSubmit={handleTerminalSubmit}>
                        <span className={`terminal-input-prompt ${(isRunning || terminalCmdRunning) ? 'is-stdin' : ''}`}>
                          {(isRunning || terminalCmdRunning)
                            ? 'STDIN ▸'
                            : `~${terminalCwd ? '/' + terminalCwd : ''}${gitState?.initialized && gitState?.branch ? ` (${gitState.branch})` : ''} ➜`}
                        </span>
                        <input
                          ref={terminalInputRef}
                          type="text"
                          className="terminal-input-field"
                          spellCheck={false}
                          autoComplete="off"
                          disabled={isRunning && !codeRunnerRef.current?.acceptsStdin()}
                          value={terminalInput}
                          onChange={e => setTerminalInput(e.target.value)}
                          onKeyDown={e => {
                            if (isRunning || terminalCmdRunning) return;
                            if (e.key === 'ArrowUp' && terminalHistory.length > 0) {
                              e.preventDefault();
                              const nextIdx = historyIndex === -1
                                ? terminalHistory.length - 1
                                : Math.max(0, historyIndex - 1);
                              setHistoryIndex(nextIdx);
                              setTerminalInput(terminalHistory[nextIdx] || '');
                            } else if (e.key === 'ArrowDown' && terminalHistory.length > 0) {
                              e.preventDefault();
                              if (historyIndex === -1) return;
                              if (historyIndex >= terminalHistory.length - 1) {
                                setHistoryIndex(-1);
                                setTerminalInput('');
                              } else {
                                const nextIdx = historyIndex + 1;
                                setHistoryIndex(nextIdx);
                                setTerminalInput(terminalHistory[nextIdx] || '');
                              }
                            }
                          }}
                          placeholder={
                            (isRunning || terminalCmdRunning)
                              ? 'Type program input and press Enter…'
                              : 'Enter command (git init, git add ., git commit -m "...", git push, ls, run, help)…'
                          }
                        />
                        {((isRunning && codeRunnerRef.current?.acceptsStdin()) || terminalCmdRunning) && (
                          <button
                            type="button"
                            className="terminal-input-action"
                            title="Send End-of-File"
                            onClick={() => {
                              if (isRunning) codeRunnerRef.current?.sendStdin('', true).catch(error => appendTerminalOutput(error.message + '\n', 'stderr'));
                              else if (terminalSessionRef.current?.sessionId) {
                                sendSessionStdin(terminalSessionRef.current.sessionId, '', true).catch(() => {});
                              }
                            }}
                          >
                            EOF
                          </button>
                        )}
                        <button type="submit" className="terminal-input-send" disabled={isRunning && !codeRunnerRef.current?.acceptsStdin()}>
                          {(isRunning || terminalCmdRunning) ? 'Send ↵' : 'Run ↵'}
                        </button>
                      </form>
                    </div>
                  </div>
                </section>
              )}

              {/* Bottom Metadata Bar */}
              <div className="editor-bottom">
                <span>
                  {activeNode
                    ? isDirty
                      ? 'UNSAVED CHANGES · PRESS CTRL / ⌘ + S'
                      : 'ALL CHANGES SAVED'
                    : canEdit
                    ? 'SELECT OR CREATE A FILE'
                    : 'VIEWER ACCESS · READ ONLY'}
                </span>
                <span>
                  {collabUsers.length > 0 && (
                    <span style={{ color: '#22c55e', marginRight: 10, fontWeight: 600 }}>
                      ● {collabUsers.length + 1} live
                    </span>
                  )}
                  {editorMeta.lines} lines · {editorMeta.characters.toLocaleString()} characters · UTF-8 · RotSac React
                </span>
              </div>
            </section>

            {/* Right Pane (History, Team, Details, Trash) */}
            <aside className={`right-pane ${rightPaneOpen ? 'open' : ''}`} aria-label="Project details and history">
              <div className="right-tabs" role="tablist">
                <button
                  type="button"
                  className={activeTab === 'history' ? 'active' : ''}
                  onClick={() => setActiveTab('history')}
                >
                  HISTORY
                </button>
                {!import.meta.env.PROD && (
                  <button
                    type="button"
                    className={activeTab === 'git' ? 'active' : ''}
                    onClick={() => setActiveTab('git')}
                  >
                    GIT
                  </button>
                )}
                <button
                  type="button"
                  className={activeTab === 'team' ? 'active' : ''}
                  onClick={() => setActiveTab('team')}
                >
                  TEAM
                </button>
                <button
                  type="button"
                  className={activeTab === 'details' ? 'active' : ''}
                  onClick={() => setActiveTab('details')}
                >
                  DETAILS
                </button>
                <button
                  type="button"
                  className={activeTab === 'trash' ? 'active' : ''}
                  onClick={() => setActiveTab('trash')}
                >
                  TRASH
                </button>
              </div>

              {/* Git Version Control Tab */}
              {activeTab === 'git' && !import.meta.env.PROD && (
                <GitPanel
                  projectId={projectId}
                  nodes={activeNode && activeNode.type === 'file'
                    ? nodes.map(n => (n.id === activeNode.id ? { ...n, content: editorContent } : n))
                    : nodes}
                  canEdit={canEditMain}
                  user={user}
                  gitState={gitState}
                  onGitStateChange={setGitState}
                  onNodesSynced={applySyncedNodesFromGit}
                  githubToken={githubToken}
                  onGithubTokenChange={handleGithubTokenChange}
                  onToast={toast}
                  onRunInTerminal={(cmd) => executeTerminalCommand(cmd)}
                />
              )}

              {/* History Tab */}
              {activeTab === 'history' && (
                <div className="right-pane-body">
                  <h3 className="panel-heading">File history<span>.</span></h3>
                  <p className="panel-hint">Every save creates an immutable revision snapshot.</p>

                  <div id="history-list">
                    {revisions.length === 0 ? (
                      <div className="empty-mini">No saved revisions yet.</div>
                    ) : (
                      revisions.filter(v => !v.fileId || v.fileId === activeNode?.id).map(v => (
                        <div key={v.id || v.revision} className="version-row">
                          <div className="version-row-top">
                            <span className="version-hash">r{String(v.revision).padStart(3, '0')}</span>
                            <strong>{v.message || 'Saved changes'}</strong>
                          </div>
                          <small>{relativeDate(v.createdAt)}</small>
                          <button
                            type="button"
                            onClick={() => setPreviewRevision(v)}
                          >
                            View snapshot ↗
                          </button>
                        </div>
                      ))
                    )}
                  </div>

                  {canEditMain && (
                    <div className="save-message">
                      <label className="field-label" htmlFor="snapshot-note">Snapshot note</label>
                      <input
                        id="snapshot-note"
                        className="form-input"
                        maxLength={200}
                        placeholder="What changed in this version?"
                        value={saveMessage}
                        onChange={e => setSaveMessage(e.target.value)}
                      />
                      <button
                        type="button"
                        className="dark-btn wide-btn"
                        disabled={isSaving || !activeNode}
                        onClick={() => handleSave()}
                      >
                        {isSaving ? 'Saving…' : 'Save new revision ↗'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Team Tab */}
              {activeTab === 'team' && (
                <div className="right-pane-body">
                  <h3 className="panel-heading">Your people<span>.</span></h3>
                  <p className="panel-hint">Only the creator is author. Editors can write; viewers can read.</p>

                  <div className="member-list">
                    {members.map(m => {
                      const identity = memberIdentities.find(i => i.uid === m.userId);
                      const displayName = identity?.displayName || (m.userId === user?.uid ? user.displayName : 'Member');
                      const memId = identity?.memberId || m.userId?.slice(0, 8);
                      const isCreator = m.role === 'author';

                      return (
                        <div key={m.userId} className="member-line" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span className="mini-avatar">{initials(displayName)}</span>
                            <div>
                              <strong>{displayName} {m.userId === user?.uid && '(you)'}</strong>
                              <small>{isCreator ? 'Project creator' : memId}</small>
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="role-pill">{m.role}</span>
                            {isAuthor && !isCreator && m.userId !== user?.uid && (
                              <button
                                type="button"
                                className="compact-btn"
                                style={{ color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.3)', padding: '2px 8px', fontSize: '11px' }}
                                onClick={() => {
                                  setRevokeTarget({
                                    recipientId: m.userId,
                                    memberId: memId || m.userId,
                                    displayName
                                  });
                                  setConfirmRevokeModalOpen(true);
                                }}
                                title="Revoke access for this member"
                              >
                                Revoke ✕
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {isAuthor && (
                    <div className="invite-builder">
                      <h4>Invite by Member ID</h4>
                      <p className="member-id-invite-tip">
                        Invite a registered member by their unique ID (e.g. <strong>alex_024156</strong>).
                      </p>
                      <form onSubmit={handleSendMemberInvite} className="member-id-form">
                        <input
                          className="form-input"
                          placeholder="name_123456"
                          value={inviteMemberId}
                          onChange={e => setInviteMemberId(e.target.value)}
                          required
                        />
                        <select
                          className="status-selector"
                          value={inviteMemberRole}
                          onChange={e => setInviteMemberRole(e.target.value)}
                        >
                          <option value="editor">Editor</option>
                          <option value="viewer">Viewer</option>
                        </select>
                        <button type="submit" className="dark-btn" disabled={sendingInvite}>
                          {sendingInvite ? 'Sending…' : 'Send invitation ↗'}
                        </button>
                      </form>

                      {memberInvites.length > 0 && (
                        <div style={{ marginTop: 16 }}>
                          <p className="field-label">Invitations</p>
                          {memberInvites.map(inv => (
                            <div key={inv.recipientId} className="member-invite-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                              <div>
                                <strong>{inv.memberId}</strong>
                                <small style={{ display: 'block', fontSize: 11, opacity: 0.7 }}>{inv.role?.toUpperCase()} · {inv.status?.toUpperCase()}</small>
                              </div>
                              {inv.status !== 'revoked' && (
                                <button
                                  type="button"
                                  className="compact-btn"
                                  style={{ color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.3)', padding: '3px 10px', fontSize: 11 }}
                                  onClick={() => {
                                    setRevokeTarget({
                                      recipientId: inv.recipientId,
                                      memberId: inv.memberId,
                                      displayName: inv.memberId
                                    });
                                    setConfirmRevokeModalOpen(true);
                                  }}
                                  title="Revoke invitation"
                                >
                                  Revoke
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Details Tab */}
              {activeTab === 'details' && (
                <div className="right-pane-body">
                  <h3 className="panel-heading">The big picture<span>.</span></h3>
                  <div className="project-metadata">
                    <div className="project-setting-box">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <strong>Project Name</strong>
                        {canEdit && (
                          <button
                            type="button"
                            className="compact-btn"
                            style={{ padding: '2px 8px', fontSize: '10px' }}
                            onClick={() => {
                              setRenameNewName(project?.name || '');
                              setRenameModalOpen(true);
                            }}
                          >
                            Rename ✎
                          </button>
                        )}
                      </div>
                      <p>{project?.name}</p>
                    </div>
                    <div className="project-setting-box">
                      <strong>Description</strong>
                      <p>{project?.description || 'No description'}</p>
                    </div>
                    <div className="project-setting-box">
                      <strong>Primary Language</strong>
                      <p>{project?.language?.toUpperCase()}</p>
                    </div>
                    <div className="project-setting-box">
                      <strong>Started</strong>
                      <p>{niceDate(project?.createdAt)}</p>
                    </div>
                  </div>

                  {isAuthor && (
                    <div style={{ marginTop: '24px', paddingTop: '16px', borderTop: '1px solid var(--line, #e2e5e0)' }}>
                      <strong style={{ display: 'block', marginBottom: '6px', color: '#e11d48', fontSize: '13px' }}>
                        Danger Zone
                      </strong>
                      <p style={{ fontSize: '11.5px', color: '#79867e', marginBottom: '14px', lineHeight: '1.5' }}>
                        Permanently delete this project and all associated files, revisions, and collaborator access.
                      </p>
                      <button
                        type="button"
                        className="danger-btn-solid"
                        onClick={() => setConfirmDeleteProjectOpen(true)}
                      >
                        🗑 Delete This Project
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Trash Tab */}
              {activeTab === 'trash' && (
                <div className="right-pane-body">
                  <h3 className="panel-heading">Recently removed<span>.</span></h3>
                  <div id="trashed-list">
                    {trashedNodes.length === 0 ? (
                      <div className="empty-mini">Trash is empty.</div>
                    ) : (
                      trashedNodes.map(n => (
                        <div key={n.id} className="version-row">
                          <strong>{n.type === 'folder' ? '📁' : '▤'} {n.name}</strong>
                          <small>{n.type === 'file' ? 'File' : 'Folder'} · Revisions preserved</small>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => handleTrashToggle(n, false)}
                            >
                              Restore ↶
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </aside>
          </main>
        </div>
      </div>

      {/* New File / Folder / Rename Modal */}
      {fileModalOpen && (
        <div className="modal-backdrop" onClick={() => setFileModalOpen(false)}>
          <div className="app-dialog file-dialog" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => setFileModalOpen(false)}
            >
              ×
            </button>
            <div className="dialog-kicker">
              {fileModalMode === 'rename' ? 'RENAME ITEM' : `NEW ${fileModalMode.toUpperCase()}`}
            </div>
            <h2>
              {fileModalMode === 'rename'
                ? 'Give it a new name.'
                : fileModalMode === 'folder'
                ? 'Create a new folder.'
                : 'Make room for an idea.'}
            </h2>
            <form onSubmit={handleFileSubmit}>
              <label className="field-label" htmlFor="modal-file-name">Name</label>
              <input
                id="modal-file-name"
                className="form-input"
                placeholder={fileModalMode === 'folder' ? 'components' : 'app.js'}
                value={fileModalName}
                onChange={e => setFileModalName(e.target.value)}
                required
                autoFocus
              />
              <button type="submit" className="dark-btn wide-btn" style={{ marginTop: 16 }}>
                {fileModalMode === 'rename' ? 'Rename ↗' : 'Create ↗'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Snapshot Preview Modal */}
      {previewRevision && (!previewRevision.fileId || previewRevision.fileId === activeNode?.id) && (
        <div className="modal-backdrop" onClick={() => setPreviewRevision(null)}>
          <div className="app-dialog file-dialog" onClick={e => e.stopPropagation()} style={{ maxWidth: 700 }}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => setPreviewRevision(null)}
            >
              ×
            </button>
            <div className="dialog-kicker">HISTORY / SNAPSHOT</div>
            <h2>Revision {previewRevision.revision}</h2>
            <p className="panel-hint">
              {previewRevision.message || 'Saved changes'} · {niceDate(previewRevision.createdAt)}
            </p>
            <Diff filename={activeNode?.name} before={previewRevision.content || ''} after={loadedContent || ''}
              beforeLabel={`Snapshot r${previewRevision.revision}`} afterLabel={`Approved r${loadedRevision}`} />
            {canEdit && (
              <button
                type="button"
                className="dark-btn wide-btn"
                style={{ marginTop: 14 }}
                onClick={() => {
                  const content = previewRevision.content;
                  setPreviewRevision(null);
                  handleSave(content);
                }}
              >
                {isDraftEditor ? 'Submit this revision for review ↗' : 'Restore as new revision ↗'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Delete Project Confirmation Modal */}
      {confirmDeleteProjectOpen && (
        <div className="modal-backdrop" onClick={() => !isDeletingProject && setConfirmDeleteProjectOpen(false)}>
          <div className="app-dialog delete-confirm-dialog" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => !isDeletingProject && setConfirmDeleteProjectOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
            <div className="dialog-kicker">DELETE / WORKSPACE <span>⚠</span></div>
            <h2>Delete <em>{project?.name}?</em></h2>
            <p className="dialog-description" style={{ marginTop: 12, lineHeight: 1.6 }}>
              Are you sure you want to permanently delete <strong>{project?.name}</strong>?
              All source code, version history snapshots, and permissions will be deleted immediately. This action cannot be reversed.
            </p>
            <div style={{ display: 'flex', gap: '12px', marginTop: '24px', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="soft-btn"
                onClick={() => setConfirmDeleteProjectOpen(false)}
                disabled={isDeletingProject}
              >
                Cancel
              </button>
              <button
                type="button"
                className="danger-btn-solid"
                onClick={handleDeleteWorkspace}
                disabled={isDeletingProject}
              >
                {isDeletingProject ? 'Deleting…' : 'Yes, Delete Project ⌫'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename Workspace Modal */}
      {renameModalOpen && (
        <div className="modal-backdrop" onClick={() => !isRenamingProject && setRenameModalOpen(false)}>
          <div className="app-dialog rename-dialog" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => !isRenamingProject && setRenameModalOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
            <div className="dialog-kicker">RENAME / WORKSPACE <span>✎</span></div>
            <h2>Rename <em>{project?.name || 'Workspace'}</em></h2>
            <p className="dialog-description" style={{ marginTop: 10, lineHeight: 1.6 }}>
              Choose a new name for your project workspace. This updates the workspace name across collaborators and files.
            </p>
            <form onSubmit={handleRenameWorkspace} style={{ marginTop: 18 }}>
              <div className="form-group">
                <label className="form-label" htmlFor="workspace-rename-input" style={{ display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '0.04em', marginBottom: 8, color: '#666' }}>
                  NEW WORKSPACE NAME
                </label>
                <input
                  id="workspace-rename-input"
                  type="text"
                  className="form-input"
                  value={renameNewName}
                  onChange={e => setRenameNewName(e.target.value)}
                  placeholder="e.g. quantum-compiler"
                  maxLength={60}
                  required
                  autoFocus
                  style={{ width: '100%' }}
                />
              </div>
              <div style={{ display: 'flex', gap: '12px', marginTop: '24px', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="soft-btn"
                  onClick={() => setRenameModalOpen(false)}
                  disabled={isRenamingProject}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="dark-btn"
                  style={{ minHeight: 44, padding: '0 22px' }}
                  disabled={isRenamingProject || !renameNewName.trim()}
                >
                  {isRenamingProject ? 'Saving…' : 'Save Name ↗'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Revoke Permission Confirmation Modal (Author side) */}
      {confirmRevokeModalOpen && (
        <div className="modal-backdrop" onClick={() => !isRevoking && setConfirmRevokeModalOpen(false)}>
          <div className="app-dialog delete-confirm-dialog" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => !isRevoking && setConfirmRevokeModalOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
            <div className="dialog-kicker">REVOKE / ACCESS <span>✕</span></div>
            <h2>Revoke access for <em>{revokeTarget?.displayName || revokeTarget?.memberId || 'collaborator'}?</em></h2>
            <p className="dialog-description" style={{ marginTop: 12, lineHeight: 1.6 }}>
              Are you sure you want to revoke permission for <strong>{revokeTarget?.displayName || revokeTarget?.memberId}</strong>?
              They will immediately be notified, disconnected from this workspace, and the project will be permanently removed from their account.
            </p>
            <div style={{ display: 'flex', gap: '12px', marginTop: '24px', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="soft-btn"
                onClick={() => setConfirmRevokeModalOpen(false)}
                disabled={isRevoking}
              >
                Cancel
              </button>
              <button
                type="button"
                className="danger-btn-solid"
                onClick={handleExecuteRevoke}
                disabled={isRevoking}
              >
                {isRevoking ? 'Revoking…' : 'Revoke Access ✕'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permission Revoked Alert Modal (Collaborator side) */}
      {revokedModalOpen && (
        <div className="modal-backdrop" style={{ zIndex: 99999 }}>
          <div className="app-dialog delete-confirm-dialog" style={{ maxWidth: 500, textAlign: 'center' }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 44, margin: '8px 0 14px' }}>🚫</div>
            <div className="dialog-kicker">ACCESS / REVOKED <span>!</span></div>
            <h2>Permission <em>Revoked.</em></h2>
            <p className="dialog-description" style={{ marginTop: 12, lineHeight: 1.6 }}>
              {revokedMessage || 'Your permission to access this workspace has been revoked by the author. You can no longer work on this project and it has been removed from your workspace.'}
            </p>
            <div style={{ marginTop: '24px' }}>
              <button
                type="button"
                className="dark-btn wide-btn"
                style={{ width: '100%', minHeight: 44, fontSize: 14, fontWeight: 600 }}
                onClick={() => {
                  setRevokedModalOpen(false);
                  onNavigate?.('dashboard');
                }}
              >
                Return to Dashboard ↗
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Project Deleted by Owner Alert Modal (Collaborator side) */}
      {deletedByOwnerModalOpen && (
        <div className="modal-backdrop" style={{ zIndex: 99999 }}>
          <div className="app-dialog delete-confirm-dialog" style={{ maxWidth: 500, textAlign: 'center' }} onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 44, margin: '8px 0 14px' }}>🗑️</div>
            <div className="dialog-kicker">PROJECT / DELETED <span>✕</span></div>
            <h2>Workspace <em>Deleted.</em></h2>
            <p className="dialog-description" style={{ marginTop: 12, lineHeight: 1.6 }}>
              {deletedByOwnerMessage || 'This workspace has been permanently deleted by the owner. You can no longer access it and it has been removed from your account.'}
            </p>
            <div style={{ marginTop: '24px' }}>
              <button
                type="button"
                className="dark-btn wide-btn"
                style={{ width: '100%', minHeight: 44, fontSize: 14, fontWeight: 600 }}
                onClick={() => {
                  setDeletedByOwnerModalOpen(false);
                  onNavigate?.('dashboard');
                }}
              >
                Return to Dashboard ↗
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
