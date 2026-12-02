import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useTheme } from '../context/ThemeContext';
import {
  db,
  isFirebaseConfigured,
  collection,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  query,
  orderBy,
  limit,
  serverTimestamp,
  writeBatch,
  Timestamp,
  projectRef,
  memberRef,
  myProjectRef,
  filesRef,
  versionsRef,
  activityRef,
  invitesRef,
  languageOptions,
  starterFile,
  initials,
  relativeDate
} from '../services/firebase';
import {
  apiFetch,
  getReceivedInvitations,
  respondToInvitation,
  sendMemberInvitation,
  revokeMemberInvitation,
  syncProjectFiles,
  fetchProjectSync,
  deleteRemoteProject
} from '../services/api';

export const DEVELOPERS = [
  {
    name: 'Satyam Gaurav',
    role: 'Lead Systems Architect & Full-Stack Engineer',
    bio: 'Core architect of RotSac’s dual-engine code runner, native toolchain integration, real-time sync pipeline, and sandboxed execution environments.',
    initials: 'SG',
    tag: 'Core Architecture',
    skills: ['C++', 'Node.js', 'System Architecture', 'React', 'Docker']
  },
  {
    name: 'Anurag Verma',
    role: 'Frontend Architect & Realtime Systems Engineer',
    bio: 'Frontend specialist driving the CodeMirror editor experience, syntax tokenizers, Web Worker execution, and seamless responsive client workflows.',
    initials: 'AV',
    tag: 'Frontend & Editor',
    skills: ['React.js', 'CodeMirror', 'WebAssembly', 'Performance', 'State Architecture']
  },
  {
    name: 'Shivam Gupta',
    role: 'Backend & Cloud Infrastructure Engineer',
    bio: 'Architect behind the containerized runner execution engines, Firestore schema scaling, rate limiting algorithms, and secure credential handling.',
    initials: 'SG',
    tag: 'Cloud & Infrastructure',
    skills: ['Cloud Ops', 'Docker', 'Distributed Systems', 'Security', 'APIs']
  },
  {
    name: 'Vinay',
    role: 'Product Designer & UI/UX Engineer',
    bio: 'Creator of RotSac’s signature all-black developer aesthetic, interactive 3D geometry engine, micro-interactions, and accessible typography systems.',
    initials: 'VN',
    tag: 'Design Systems',
    skills: ['UI/UX Design', 'Design Systems', 'WebGL Canvas', 'Typography', 'Figma']
  }
];

const LOCAL_PROJECTS_KEY = 'rotsac-local-projects';

export function DashboardView({ onNavigate, onOpenProject }) {
  const { user, memberId, logout, updateUserProfile } = useAuth();
  const { toast } = useToast();
  const { isDark, toggleTheme } = useTheme();

  const [projects, setProjects] = useState([]);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [receivedInvites, setReceivedInvites] = useState([]);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [projectToRename, setProjectToRename] = useState(null);
  const [renameNewName, setRenameNewName] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);
  const [developersModalOpen, setDevelopersModalOpen] = useState(false);

  // Invitations Modal State
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteTab, setInviteTab] = useState('send'); // 'send' | 'sent' | 'received'
  const [inviteProjectId, setInviteProjectId] = useState('');
  const [inviteMemberId, setInviteMemberId] = useState('');
  const [inviteRole, setInviteRole] = useState('editor');
  const [sentInvites, setSentInvites] = useState([]);
  const [sendingInvite, setSendingInvite] = useState(false);
  const [confirmRevokeOpen, setConfirmRevokeOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [isRevokingInvite, setIsRevokingInvite] = useState(false);

  // Profile Form State
  const [profileName, setProfileName] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [profileBio, setProfileBio] = useState('');
  const [profileRole, setProfileRole] = useState('');
  const [profilePhotoURL, setProfilePhotoURL] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // Sync profile when modal opens or user changes
  useEffect(() => {
    if (user) {
      setProfileName(user.displayName || '');
      setProfileEmail(user.email || '');
      setProfilePhone(user.phoneNumber || '');
      setProfileBio(user.bio || '');
      setProfileRole(user.role || '');
      setProfilePhotoURL(user.photoURL || '');
    }
  }, [user, accountOpen]);

  // Create Wizard State
  const [wizardStep, setWizardStep] = useState(1);
  const [projectName, setProjectName] = useState('');
  const [projectDesc, setProjectDesc] = useState('');
  const [selectedLanguage, setSelectedLanguage] = useState('javascript');
  const [editorInvite, setEditorInvite] = useState(true);
  const [viewerInvite, setViewerInvite] = useState(true);
  const [creating, setCreating] = useState(false);
  const [joinLink, setJoinLink] = useState('');
  const [joining, setJoining] = useState(false);

  // Load Projects
  const loadProjects = useCallback(async () => {
    if (!user) return;
    setLoading(true);

    if (isFirebaseConfigured && db) {
      try {
        const refsSnap = await getDocs(
          query(collection(db, 'users', user.uid, 'projectRefs'), orderBy('joinedAt', 'desc'))
        );
        const entries = await Promise.all(
          refsSnap.docs.map(async d => {
            try {
              const [p, m] = await Promise.all([
                getDoc(projectRef(d.id)),
                getDoc(memberRef(d.id, user.uid))
              ]);
              if (!p.exists() || !m.exists()) {
                // If project was deleted by owner or membership removed, purge orphan reference
                try {
                  await deleteDoc(doc(db, 'users', user.uid, 'projectRefs', d.id));
                } catch {}
                return null;
              }
              return { id: d.id, ...p.data(), myRole: m.data().role };
            } catch {
              return null;
            }
          })
        );
        const valid = entries.filter(Boolean).sort((a, b) => (b.updatedAt?.seconds || 0) - (a.updatedAt?.seconds || 0));
        setProjects(valid);
      } catch (err) {
        console.warn('Could not load Firestore projects:', err);
      }
    } else {
      // Local demo storage
      try {
        const stored = localStorage.getItem(LOCAL_PROJECTS_KEY);
        if (stored) {
          setProjects(JSON.parse(stored));
        } else {
          // Initialize a starter demo project
          const defaultProject = {
            id: 'starter_demo_01',
            name: 'Welcome to RotSac',
            description: 'Your ideas, your code, and your workspace in one place.',
            language: 'javascript',
            status: 'active',
            myRole: 'author',
            createdAt: new Date(),
            updatedAt: new Date()
          };
          localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify([defaultProject]));
          setProjects([defaultProject]);
        }
      } catch {}
    }
    setLoading(false);
  }, [user]);

  // Load Received Member ID Invitations & purge any revoked workspaces
  const loadInvitations = useCallback(async () => {
    try {
      const data = await apiFetch('/api/invitations');
      const list = data.invitations || [];
      const revoked = data.revokedInvitations || [];
      setReceivedInvites(list);

      // If any collaborative project has been revoked by author, remove it from dashboard!
      if (Array.isArray(revoked) && revoked.length > 0) {
        try {
          const stored = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
          let changed = false;
          const filtered = stored.filter(p => {
            const wasRevoked = revoked.some(r => r.projectId === p.id);
            if (wasRevoked) changed = true;
            return !wasRevoked;
          });
          if (changed) {
            localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(filtered));
            setProjects(filtered);
            toast('A workspace you collaborated on was revoked by the author and removed.', 'info');
          }
        } catch {}
      }
    } catch {
      try {
        const list = await getReceivedInvitations();
        setReceivedInvites(list);
      } catch {}
    }
  }, [toast]);

  useEffect(() => {
    loadProjects();
    loadInvitations();

    // Auto-sync invitations & revocations across tabs/windows
    let channel = null;
    try {
      channel = new BroadcastChannel('rotsac-invites-sync');
      channel.onmessage = (e) => {
        const data = e.data;
        if (data && data.type === 'permission_revoked') {
          const myMemId = (memberId || user?.memberId || '').trim().toLowerCase();
          const target = (data.recipientMemberId || '').trim().toLowerCase();
          if (!target || target === myMemId || myMemId.includes(target) || target.includes(myMemId)) {
            try {
              const stored = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
              const filtered = stored.filter(p => p.id !== data.projectId);
              localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(filtered));
              localStorage.removeItem(`rotsac-nodes-${data.projectId}`);
              localStorage.removeItem(`rotsac-revs-${data.projectId}`);
              setProjects(filtered);
            } catch {}
            toast('Your permission for a workspace was revoked by the author and removed from your dashboard.', 'info');
          }
        }
        if (data && data.type === 'project_deleted') {
          try {
            const stored = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
            const filtered = stored.filter(p => p.id !== data.projectId);
            localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(filtered));
            localStorage.removeItem(`rotsac-nodes-${data.projectId}`);
            localStorage.removeItem(`rotsac-revs-${data.projectId}`);
            setProjects(filtered);
          } catch {}
          toast(`Project "${data.projectName || 'Project'}" was deleted by the owner and removed from your dashboard.`, 'info');
        }
        loadInvitations();
        loadProjects();
      };
    } catch {}

    const pollTimer = setInterval(() => {
      loadInvitations();
    }, 2500);

    return () => {
      if (channel) channel.close();
      clearInterval(pollTimer);
    };
  }, [loadProjects, loadInvitations, memberId, user, toast]);

  // Create Project
  const handleCreateProject = async (e) => {
    e.preventDefault();
    if (!projectName.trim() || creating) return;
    setCreating(true);

    try {
      const pid = 'proj_' + Math.random().toString(36).slice(2, 10);
      const [filePath, content] = starterFile(selectedLanguage);
      const basename = filePath.split('/').pop();

      if (isFirebaseConfigured && db) {
        const folder = doc(filesRef(pid));
        const file = doc(filesRef(pid));
        const version = doc(versionsRef(pid, file.id));
        const activity = doc(activityRef(pid));
        const now = serverTimestamp();

        const batch = writeBatch(db);
        batch.set(projectRef(pid), {
          name: projectName.trim(),
          description: projectDesc.trim(),
          language: selectedLanguage,
          status: 'active',
          ownerId: user.uid,
          createdAt: now,
          updatedAt: now
        });
        batch.set(memberRef(pid, user.uid), {
          userId: user.uid,
          role: 'author',
          inviteId: '',
          joinedAt: now
        });
        batch.set(myProjectRef(user.uid, pid), {
          projectId: pid,
          joinedAt: now
        });
        batch.set(folder, {
          name: 'src',
          parentId: 'root',
          type: 'folder',
          content: '',
          language: '',
          revision: 0,
          createdBy: user.uid,
          updatedBy: user.uid,
          createdAt: now,
          updatedAt: now,
          trashed: false
        });
        batch.set(file, {
          name: basename,
          parentId: folder.id,
          type: 'file',
          content,
          language: selectedLanguage,
          revision: 0,
          createdBy: user.uid,
          updatedBy: user.uid,
          createdAt: now,
          updatedAt: now,
          trashed: false
        });
        batch.set(version, {
          content,
          message: 'Initial file',
          revision: 0,
          createdAt: now,
          createdBy: user.uid
        });
        batch.set(activity, {
          actorId: user.uid,
          action: 'create',
          detail: `Created ${projectName.trim()}`,
          createdAt: now
        });

        // Optional shareable invite links
        if (editorInvite) {
          const invRef = doc(invitesRef(pid));
          batch.set(invRef, {
            role: 'editor',
            createdBy: user.uid,
            createdAt: now,
            expiresAt: Timestamp.fromMillis(Date.now() + 7 * 86400000)
          });
        }
        if (viewerInvite) {
          const invRef = doc(invitesRef(pid));
          batch.set(invRef, {
            role: 'viewer',
            createdBy: user.uid,
            createdAt: now,
            expiresAt: Timestamp.fromMillis(Date.now() + 7 * 86400000)
          });
        }

        await batch.commit();
      } else {
        // Save local
        const newProj = {
          id: pid,
          name: projectName.trim(),
          description: projectDesc.trim(),
          language: selectedLanguage,
          status: 'active',
          myRole: 'author',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };

        const existingNodes = JSON.parse(localStorage.getItem(`rotsac-nodes-${pid}`) || '[]');
        const folderId = 'node_src_' + pid;
        const fileId = 'node_file_' + pid;
        const initialNodes = [
          { id: folderId, name: 'src', parentId: 'root', type: 'folder', content: '', revision: 0, trashed: false },
          { id: fileId, name: basename, parentId: folderId, type: 'file', content, revision: 0, trashed: false }
        ];
        localStorage.setItem(`rotsac-nodes-${pid}`, JSON.stringify(initialNodes));

        const updated = [newProj, ...projects];
        localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(updated));
        setProjects(updated);

        // Sync project metadata & code nodes to local Node backend
        try {
          await syncProjectFiles(pid, newProj, initialNodes);
        } catch {}
      }

      toast(`Workspace "${projectName.trim()}" created.`, 'success');
      setCreateOpen(false);
      resetWizard();
      onOpenProject?.(pid);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setCreating(false);
    }
  };

  const resetWizard = () => {
    setWizardStep(1);
    setProjectName('');
    setProjectDesc('');
    setSelectedLanguage('javascript');
  };

  // Respond to member invitation
  const handleInviteResponse = async (projectId, action) => {
    try {
      const resp = await respondToInvitation(projectId, action);
      if (action === 'accept') {
        const inv = receivedInvites.find(i => i.projectId === projectId);
        try {
          // Fetch exact shared project files and metadata from backend
          let remoteProject = resp?.project || null;
          let remoteNodes = resp?.nodes || null;
          if (!remoteProject || !remoteNodes || remoteNodes.length === 0) {
            try {
              const syncData = await fetchProjectSync(projectId);
              if (syncData?.project) remoteProject = syncData.project;
              if (Array.isArray(syncData?.nodes) && syncData.nodes.length > 0) {
                remoteNodes = syncData.nodes;
              }
            } catch {}
          }

          const stored = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
          const existingIdx = stored.findIndex(p => p.id === projectId);
          const addedProj = {
            id: projectId,
            name: remoteProject?.name || inv?.projectName || 'Shared Workspace',
            description: remoteProject?.description || 'Project shared with you',
            language: remoteProject?.language || inv?.language || 'javascript',
            status: 'active',
            myRole: inv?.role || 'editor',
            createdAt: remoteProject?.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };

          if (existingIdx >= 0) {
            stored[existingIdx] = { ...stored[existingIdx], ...addedProj };
            localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(stored));
          } else {
            localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify([addedProj, ...stored]));
          }

          // Save the author's actual code and file tree locally for this user
          if (Array.isArray(remoteNodes) && remoteNodes.length > 0) {
            localStorage.setItem(`rotsac-nodes-${projectId}`, JSON.stringify(remoteNodes));
          }
        } catch {}
      }
      toast(action === 'accept' ? 'Invitation accepted! Project added to your dashboard.' : 'Invitation declined.', 'success');
      try {
        const syncChannel = new BroadcastChannel('rotsac-invites-sync');
        syncChannel.postMessage({ type: 'invite_responded', projectId, action });
        syncChannel.close();
      } catch {}
      await loadInvitations();
      await loadProjects();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  // Join via link
  const handleJoin = async (e) => {
    e.preventDefault();
    if (!joinLink.trim() || joining) return;
    setJoining(true);

    try {
      let token = joinLink.trim();
      if (token.includes('join=')) {
        token = new URL(token).searchParams.get('join') || '';
      }
      const match = /^([A-Za-z0-9_-]{8,100})\.([A-Za-z0-9_-]{8,100})$/.exec(token);
      if (!match) {
        throw new Error('Please enter a valid RotSac invitation link or code (e.g. projectId.inviteId).');
      }

      const [, pid, iid] = match;

      if (isFirebaseConfigured && db) {
        const invSnap = await getDoc(doc(db, 'projects', pid, 'invites', iid));
        if (!invSnap.exists()) throw new Error('Invitation expired or revoked.');
        const role = invSnap.data().role;

        const batch = writeBatch(db);
        const now = serverTimestamp();
        batch.set(memberRef(pid, user.uid), { userId: user.uid, role, inviteId: iid, joinedAt: now });
        batch.set(myProjectRef(user.uid, pid), { projectId: pid, joinedAt: now });
        await batch.commit();

        toast(`Joined project as ${role}.`, 'success');
      } else {
        toast('Joined project in local workspace.', 'success');
      }

      setJoinOpen(false);
      setJoinLink('');
      onOpenProject?.(pid);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setJoining(false);
    }
  };

  const copyMemberId = async () => {
    try {
      await navigator.clipboard.writeText(memberId || user?.uid || '');
      toast('Member ID copied to clipboard.', 'success');
    } catch {
      toast('Could not copy automatically.', 'error');
    }
  };

  // Delete Project with Confirmation
  const handleConfirmDeleteProject = async () => {
    if (!projectToDelete) return;
    setIsDeleting(true);
    const pid = projectToDelete.id;

    try {
      // Cloud deletion must succeed through the trusted API before updating the UI.
      if (isFirebaseConfigured && db) {
        const result = await deleteRemoteProject(pid);
        if (!result.deleted || !result.firebase) throw new Error('Firebase Admin backend is not connected. Check /api/health.');
      } else {
        try { await deleteRemoteProject(pid); } catch {}
      }

      // 2. Broadcast deletion across windows and tabs
      try {
        const bcCollab = new BroadcastChannel(`rotsac-collab-${pid}`);
        bcCollab.postMessage({ type: 'project_deleted', projectId: pid, projectName: projectToDelete.name });
        bcCollab.close();
      } catch {}
      try {
        const bcInvites = new BroadcastChannel('rotsac-invites-sync');
        bcInvites.postMessage({ type: 'project_deleted', projectId: pid, projectName: projectToDelete.name });
        bcInvites.close();
      } catch {}

      // 4. Also clean up local storage
      const stored = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
      const filtered = stored.filter(p => p.id !== pid);
      localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(filtered));
      localStorage.removeItem(`rotsac-nodes-${pid}`);
      localStorage.removeItem(`rotsac-revs-${pid}`);

      setProjects(prev => prev.filter(p => p.id !== pid));
      toast(`Project "${projectToDelete.name}" deleted permanently for all members.`, 'info');
      setProjectToDelete(null);
    } catch (err) {
      toast(`Failed to delete project: ${err.message}`, 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // Rename Project
  const handleConfirmRenameProject = async (e) => {
    e?.preventDefault();
    if (!projectToRename) return;
    const trimmed = renameNewName.trim();
    if (!trimmed) {
      toast('Project name cannot be empty.', 'error');
      return;
    }

    setIsRenaming(true);
    const pid = projectToRename.id;

    try {
      if (isFirebaseConfigured && db && user) {
        await updateDoc(projectRef(pid), { name: trimmed, updatedAt: serverTimestamp() });
      }

      // Also clean up/update local storage
      const stored = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
      const updated = stored.map(p => p.id === pid ? { ...p, name: trimmed, updatedAt: new Date().toISOString() } : p);
      localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(updated));

      setProjects(prev => prev.map(p => p.id === pid ? { ...p, name: trimmed } : p));
      toast(`Project renamed to "${trimmed}".`, 'success');
      setProjectToRename(null);
    } catch (err) {
      toast(`Failed to rename project: ${err.message}`, 'error');
    } finally {
      setIsRenaming(false);
    }
  };

  // Profile Save
  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setIsSavingProfile(true);
    try {
      await updateUserProfile({
        displayName: profileName.trim() || userName,
        email: profileEmail.trim() || user?.email,
        phoneNumber: profilePhone.trim(),
        bio: profileBio.trim(),
        role: profileRole.trim(),
        photoURL: profilePhotoURL
      });
      toast('Profile details updated successfully!', 'success');
      setAccountOpen(false);
    } catch (err) {
      toast(`Could not update profile: ${err.message}`, 'error');
    } finally {
      setIsSavingProfile(false);
    }
  };

  // Photo Upload Handler (base64)
  const handlePhotoUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2.5 * 1024 * 1024) {
      toast('Please choose an image under 2.5MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setProfilePhotoURL(reader.result);
      toast('Profile photo selected. Click Save Changes to apply.', 'info');
    };
    reader.readAsDataURL(file);
  };

  // Load Sent Invites
  const loadSentInvites = useCallback(() => {
    try {
      const key = `rotsac-sent-invites-${user?.uid || 'guest'}`;
      const stored = JSON.parse(localStorage.getItem(key) || '[]');
      setSentInvites(stored);
    } catch {
      setSentInvites([]);
    }
  }, [user]);

  useEffect(() => {
    loadSentInvites();
  }, [loadSentInvites, inviteModalOpen]);

  // Send Invite Submit Handler
  const handleSendInviteSubmit = async (e) => {
    e.preventDefault();
    if (!inviteProjectId || !inviteMemberId.trim()) {
      toast('Select a project and enter a valid recipient Member ID.', 'error');
      return;
    }
    setSendingInvite(true);
    try {
      const projectObj = projects.find(p => p.id === inviteProjectId);
      await sendMemberInvitation(inviteProjectId, inviteMemberId.trim(), inviteRole, projectObj?.name);

      const newInvite = {
        id: 'inv_' + Math.random().toString(36).slice(2, 9),
        projectId: inviteProjectId,
        projectName: projectObj?.name || 'Project',
        recipientMemberId: inviteMemberId.trim(),
        role: inviteRole,
        status: 'pending',
        createdAt: new Date().toISOString()
      };
      const key = `rotsac-sent-invites-${user?.uid || 'guest'}`;
      const existing = JSON.parse(localStorage.getItem(key) || '[]');
      const updated = [newInvite, ...existing];
      localStorage.setItem(key, JSON.stringify(updated));
      setSentInvites(updated);

      try {
        const syncChannel = new BroadcastChannel('rotsac-invites-sync');
        syncChannel.postMessage({ type: 'invite_sent', recipientMemberId: inviteMemberId.trim() });
        syncChannel.close();
      } catch {}

      toast(`Invitation sent to ${inviteMemberId.trim()} as ${inviteRole}!`, 'success');
      setInviteMemberId('');
      setInviteTab('sent');
    } catch (err) {
      toast(err.message || 'Could not send invitation.', 'error');
    } finally {
      setSendingInvite(false);
    }
  };

  // Revoke Sent Invite - Open Confirmation Dialog
  const openRevokeConfirmation = (inv) => {
    setRevokeTarget(inv);
    setConfirmRevokeOpen(true);
  };

  // Execute Revocation after Author Confirmation
  const executeRevokeInvite = async () => {
    if (!revokeTarget || isRevokingInvite) return;
    setIsRevokingInvite(true);
    try {
      const targetId = revokeTarget.recipientId || revokeTarget.recipientMemberId || revokeTarget.memberId || revokeTarget.id;
      if (revokeTarget.projectId && targetId) {
        await revokeMemberInvitation(revokeTarget.projectId, targetId);
      }

      // Broadcast permission_revoked across tabs & windows
      try {
        const syncChannel = new BroadcastChannel('rotsac-invites-sync');
        syncChannel.postMessage({
          type: 'permission_revoked',
          projectId: revokeTarget.projectId,
          recipientMemberId: revokeTarget.recipientMemberId || revokeTarget.memberId || targetId
        });
        syncChannel.close();
      } catch {}

      const key = `rotsac-sent-invites-${user?.uid || 'guest'}`;
      const existing = JSON.parse(localStorage.getItem(key) || '[]');
      const updated = existing.filter(i => i.id !== revokeTarget.id);
      localStorage.setItem(key, JSON.stringify(updated));
      setSentInvites(updated);

      toast(`Invitation revoked for ${revokeTarget.recipientMemberId || revokeTarget.memberId || 'member'}.`, 'info');
      setConfirmRevokeOpen(false);
      setRevokeTarget(null);
    } catch (err) {
      toast(err.message || 'Could not revoke invitation.', 'error');
    } finally {
      setIsRevokingInvite(false);
    }
  };

  const userName = user?.displayName || user?.email?.split('@')[0] || 'Creator';
  const firstName = userName.split(' ')[0];

  const activeCount = projects.filter(p => p.status === 'active').length;
  const completedCount = projects.filter(p => p.status === 'completed').length;
  const collabCount = projects.filter(p => p.myRole && p.myRole !== 'author').length;

  const visibleProjects = projects.filter(p => {
    const matchesFilter = filter === 'all' || p.status === filter;
    const matchesSearch = `${p.name} ${p.description}`.toLowerCase().includes(search.toLowerCase().trim());
    return matchesFilter && matchesSearch;
  });

  return (
    <div className="app-page dashboard-page">
      <div className="app-layout">
        {/* Left Sidebar */}
        <aside className="app-sidebar" id="sidebar">
          <a
            href="/"
            className="app-brand"
            onClick={e => { e.preventDefault(); onNavigate('landing'); }}
          >
            <img src="/assets/original-logo.png" alt="RotSac logo" />
            <span>RotSac<span className="brand-dot">.</span></span>
          </a>

          <div className="side-context">THE WORKSPACE <span>✳</span></div>

          <nav className="side-links" aria-label="Dashboard navigation">
            <button
              type="button"
              className={`side-link ${filter === 'all' ? 'current' : ''}`}
              onClick={() => setFilter('all')}
            >
              <span className="side-icon">▦</span> Overview <span className="side-shortcut">01</span>
            </button>
            <button
              type="button"
              className={`side-link ${filter === 'active' ? 'current' : ''}`}
              onClick={() => setFilter('active')}
            >
              <span className="side-icon">◌</span> In progress <span className="side-shortcut">{activeCount}</span>
            </button>
            <button
              type="button"
              className={`side-link ${filter === 'completed' ? 'current' : ''}`}
              onClick={() => setFilter('completed')}
            >
              <span className="side-icon">✓</span> Completed <span className="side-shortcut">{completedCount}</span>
            </button>
          </nav>

          <div className="side-divider" />
          <div className="side-heading">QUICK ACTIONS</div>

          <button
            type="button"
            className="side-action"
            onClick={() => { resetWizard(); setCreateOpen(true); }}
          >
            <span>＋</span> New project
          </button>
          <button
            type="button"
            className="side-action"
            onClick={() => setJoinOpen(true)}
          >
            <span>↗</span> Join via invite
          </button>

          <div className="side-spacer" />
          <div className="sidebar-foot">
            <span className="side-online" /> YOUR SPACE IS READY <span>↗</span>
          </div>

          <button
            type="button"
            className="sidebar-profile"
            onClick={() => setAccountOpen(true)}
            title="Account details & member ID"
          >
            {profilePhotoURL || user?.photoURL ? (
              <img
                src={profilePhotoURL || user?.photoURL}
                alt={userName}
                style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover', border: '1px solid #4ade80' }}
              />
            ) : (
              <span className="mini-avatar">{initials(userName)}</span>
            )}
            <span className="sidebar-person">
              <strong>{profileName || userName}</strong>
              <small>{memberId || 'Copy member ID'}</small>
            </span>
            <span>⧉</span>
          </button>
        </aside>

        {/* Main Dashboard Body */}
        <div className="main-shell">
          <header className="app-topbar dashboard-topbar-fixed">
            <div className="crumb">WORKSPACE <span>/</span> OVERVIEW</div>
            <nav className="topbar-nav-links" aria-label="Dashboard quick links">
              <button
                type="button"
                className="topbar-nav-btn"
                onClick={() => {
                  const el = document.getElementById('projects');
                  el?.scrollIntoView({ behavior: 'smooth' });
                }}
              >
                ▦ Projects
              </button>
              <button
                type="button"
                className="topbar-nav-btn"
                onClick={() => {
                  setInviteTab('send');
                  setInviteModalOpen(true);
                }}
              >
                ✉ Invitations {receivedInvites.length > 0 && <span className="invite-badge">{receivedInvites.length}</span>}
              </button>
              <button
                type="button"
                className="topbar-nav-btn"
                onClick={() => setDevelopersModalOpen(true)}
              >
                ✦ About Us & Developers
              </button>
            </nav>
            <div className="topbar-right">
              <button
                type="button"
                className="topbar-theme-toggle"
                onClick={toggleTheme}
                title={`Switch to ${isDark ? 'Light' : 'Dark'} mode`}
              >
                {isDark ? '☀️ Light' : '🌙 Dark'}
              </button>
              <span className="topbar-label">ROT SAC / YOUR STUDIO</span>
              <button
                type="button"
                className="topbar-avatar"
                onClick={() => setAccountOpen(true)}
                title="Account & Profile"
                style={{ overflow: 'hidden', padding: 0 }}
              >
                {profilePhotoURL || user?.photoURL ? (
                  <img
                    src={profilePhotoURL || user?.photoURL}
                    alt={userName}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  initials(userName)
                )}
              </button>
            </div>
          </header>

          <main className="dashboard-main">
            {/* Hero Banner */}
            <div className="dashboard-hero">
              <div>
                <p className="dash-kicker">
                  <span className="kicker-dot" /> YOUR CREATIVE HOME / 001
                </p>
                <h1>Good to see you,<br /><em>{firstName}.</em></h1>
                <p className="hero-subtitle">
                  Pick up where you left off. Your projects, people, and next ideas are all here.
                </p>
                <div className="hero-inline-actions">
                  <button
                    className="primary-action"
                    type="button"
                    onClick={() => { resetWizard(); setCreateOpen(true); }}
                  >
                    ＋ &nbsp; Create new project <span>↗</span>
                  </button>
                  <button
                    className="text-action"
                    type="button"
                    onClick={() => setJoinOpen(true)}
                  >
                    Have an invite? <span>↗</span>
                  </button>
                </div>
              </div>

              <div className="hero-mark" aria-hidden="true">
                <div className="hero-mark-orbit" />
                <div className="hero-mark-center">〈 <span>✳</span> 〉</div>
                <span className="hero-coordinate">EXPLORE / BUILD / EVOLVE</span>
              </div>
            </div>

            {/* Metrics */}
            <div className="section-topline">
              <span>01 / YOUR OVERVIEW</span>
              <span>THE NUMBERS <span className="little-star">✳</span></span>
            </div>

            <div className="metric-grid">
              <div className="metric-card" onClick={() => setFilter('active')} style={{ cursor: 'pointer' }}>
                <div className="metric-upper">
                  <span>ACTIVE PROJECTS</span><span>↗</span>
                </div>
                <strong>{String(activeCount).padStart(2, '0')}</strong>
                <small>Ideas in motion</small>
                <div className="metric-lines" aria-hidden="true">
                  <b /><b /><b /><b /><b />
                </div>
              </div>

              <div className="metric-card" onClick={() => setFilter('completed')} style={{ cursor: 'pointer' }}>
                <div className="metric-upper">
                  <span>COMPLETED</span><span>✓</span>
                </div>
                <strong>{String(completedCount).padStart(2, '0')}</strong>
                <small>Ideas brought to life</small>
                <div className="metric-curve" aria-hidden="true" />
              </div>

              <div className="metric-card metric-dark">
                <div className="metric-upper">
                  <span>COLLABORATING</span><span>◇</span>
                </div>
                <strong>{String(collabCount).padStart(2, '0')}</strong>
                <small>Projects shared with you</small>
                <div className="metric-avatars" aria-hidden="true">
                  <i>R</i><i>✳</i><i>↗</i>
                </div>
              </div>
            </div>

            {/* Invitations Inbox */}
            {receivedInvites.length > 0 && (
              <section className="projects-section" aria-label="Invitations awaiting response">
                <div className="section-heading">
                  <div>
                    <p className="section-eyebrow">INVITATIONS / YOUR INBOX</p>
                    <h2>Join something <em>great.</em></h2>
                    <p className="hero-subtitle">Accept an invitation before the project appears in your dashboard.</p>
                  </div>
                </div>

                <div className="received-invites-list">
                  {receivedInvites.map(inv => (
                    <div key={inv.projectId} className="received-invite">
                      <div>
                        <strong>{inv.projectName}</strong>
                        <small>Role offered: {inv.role?.toUpperCase()} · Invitation from project author</small>
                      </div>
                      <div className="invite-controls">
                        <button
                          type="button"
                          className="invite-accept"
                          onClick={() => handleInviteResponse(inv.projectId, 'accept')}
                        >
                          Accept ✓
                        </button>
                        <button
                          type="button"
                          onClick={() => handleInviteResponse(inv.projectId, 'decline')}
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Projects List */}
            <section className="projects-section" id="projects">
              <div className="section-heading">
                <div>
                  <p className="section-eyebrow">02 / YOUR PROJECTS</p>
                  <h2>Where ideas <em>live.</em></h2>
                </div>
                <button
                  type="button"
                  className="outline-action"
                  onClick={() => { resetWizard(); setCreateOpen(true); }}
                >
                  ＋ New project
                </button>
              </div>

              <div className="projects-toolbar">
                <div className="tabs" role="tablist" aria-label="Filter projects">
                  <button
                    type="button"
                    className={`tab ${filter === 'all' ? 'active' : ''}`}
                    onClick={() => setFilter('all')}
                  >
                    All projects <span>{projects.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`tab ${filter === 'active' ? 'active' : ''}`}
                    onClick={() => setFilter('active')}
                  >
                    In progress <span>{activeCount}</span>
                  </button>
                  <button
                    type="button"
                    className={`tab ${filter === 'completed' ? 'active' : ''}`}
                    onClick={() => setFilter('completed')}
                  >
                    Completed <span>{completedCount}</span>
                  </button>
                </div>

                <label className="search-wrap">
                  <span>⌕</span>
                  <input
                    type="search"
                    placeholder="Search projects…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    aria-label="Search projects"
                  />
                </label>
              </div>

              {loading ? (
                <div className="loading-block">Loading your projects…</div>
              ) : visibleProjects.length === 0 ? (
                <div className="empty-projects">
                  <div className="empty-geometry">〈✳〉</div>
                  <h3>{projects.length ? 'No matching projects.' : 'Every great idea needs a home.'}</h3>
                  <p>{projects.length ? 'Try another search or filter.' : 'Create your first project and start building something amazing.'}</p>
                  {!projects.length && (
                    <button
                      type="button"
                      className="dark-btn"
                      onClick={() => { resetWizard(); setCreateOpen(true); }}
                    >
                      ＋ Create your first project ↗
                    </button>
                  )}
                </div>
              ) : (
                <div className="projects-grid">
                  {visibleProjects.map((p, i) => (
                    <div
                      key={p.id}
                      className="project-card"
                      onClick={() => onOpenProject?.(p.id)}
                      style={{ cursor: 'pointer' }}
                    >
                      <div className="project-card-head">
                        <span className="project-tag">{(p.language || 'code').toUpperCase()}</span>
                        <div className="project-card-actions" onClick={e => e.stopPropagation()}>
                          <button
                            type="button"
                            className="project-card-del-btn"
                            title="Send invitation for this project"
                            onClick={() => {
                              setInviteProjectId(p.id);
                              setInviteTab('send');
                              setInviteModalOpen(true);
                            }}
                          >
                            ✉
                          </button>
                          <button
                            type="button"
                            className="project-card-del-btn"
                            title="Rename this project"
                            onClick={() => {
                              setProjectToRename(p);
                              setRenameNewName(p.name || '');
                            }}
                          >
                            ✎
                          </button>
                          <button
                            type="button"
                            className="project-card-del-btn"
                            title="Delete this project"
                            onClick={() => setProjectToDelete(p)}
                          >
                            🗑
                          </button>
                          <span className="project-kebab" onClick={() => onOpenProject?.(p.id)}>↗</span>
                        </div>
                      </div>
                      <div className="project-card-icon">
                        {i % 3 === 0 ? '〈〉' : i % 3 === 1 ? '◇' : '✳'}
                      </div>
                      <div className="project-card-body">
                        <h3>{p.name}</h3>
                        <p>{p.description || 'The next big thing starts here.'}</p>
                      </div>
                      <div className="project-card-foot">
                        <span className={`state-dot ${p.status === 'completed' ? 'done' : ''}`} />
                        <span>{p.status === 'completed' ? 'Completed' : 'In progress'}</span>
                        <span className="project-role">{p.myRole || 'author'}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Bottom Quick Panel */}
            <section className="bottom-grid">
              <div className="activity-panel">
                <div className="bottom-panel-top">
                  <div>
                    <span>03 / THE TIMELINE</span>
                    <h3>Project status</h3>
                  </div>
                  <span className="panel-symbol">↗</span>
                </div>
                <div className="activity-feed">
                  <div className="activity-row">
                    <span className="activity-bullet">✓</span>
                    <div>
                      <strong>RotSac React Workspace Ready</strong>
                      <small>Seven languages available in the workspace editor</small>
                    </div>
                    <time>just now</time>
                  </div>
                  {projects.slice(0, 3).map(p => (
                    <div key={p.id} className="activity-row">
                      <span className="activity-bullet">◇</span>
                      <div>
                        <strong>{p.name}</strong>
                        <small>{p.language} · {p.status}</small>
                      </div>
                      <time>{relativeDate(p.updatedAt)}</time>
                    </div>
                  ))}
                </div>
              </div>

              <div className="quick-panel">
                <div>
                  <span className="quick-eyebrow">A PLACE TO BEGIN</span>
                  <h3>Something new<br />starts <em>here.</em></h3>
                  <p>Choose a language. Open a workspace. Bring your people in.</p>
                  <button
                    type="button"
                    className="quick-create"
                    onClick={() => { resetWizard(); setCreateOpen(true); }}
                  >
                    Create something <span>↗</span>
                  </button>
                </div>
                <div className="quick-art" aria-hidden="true">〈 <span>✳</span> 〉</div>
              </div>
            </section>

            {/* Rich Editorial Footer */}
            <footer className="rich-dashboard-footer" id="dashboard-footer">
              <div className="footer-top-grid">
                <div className="footer-brand">
                  <h4>
                    <img src="/assets/original-logo.png" alt="RotSac" style={{ width: 22, height: 22, objectFit: 'contain' }} />
                    RotSac Studio<span>.</span>
                  </h4>
                  <p>
                    A unified, ultra-fast collaborative programming environment engineered for real-time creativity, instant execution, and modern developer teams.
                  </p>
                  <div className="footer-status-pill">
                    <span className="kicker-dot" /> All Systems Operational · Fast Runner v4.2
                  </div>
                </div>

                <div className="footer-col">
                  <h5>Navigation & Resources</h5>
                  <ul className="footer-links-list">
                    <li>
                      <a href="#projects">▦ All Workspaces</a>
                    </li>
                    <li>
                      <button type="button" onClick={() => { setInviteTab('send'); setInviteModalOpen(true); }}>
                        ✉ Member Invitations
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={() => setDevelopersModalOpen(true)}>
                        ✦ About Us & Engineering Team
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={() => setAccountOpen(true)}>
                        👤 Your Profile & Identity
                      </button>
                    </li>
                    <li>
                      <a href="/" onClick={e => { e.preventDefault(); onNavigate('landing'); }}>
                        ↗ Homepage & Landing
                      </a>
                    </li>
                  </ul>
                </div>

                <div className="footer-col">
                  <h5>Connect & Social</h5>
                  <div className="social-links-row">
                    <a
                      href="https://facebook.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="social-link-btn"
                      title="Follow RotSac on Facebook"
                    >
                      <span className="social-icon">f</span> Facebook
                    </a>
                    <a
                      href="https://instagram.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="social-link-btn"
                      title="Follow RotSac on Instagram"
                    >
                      <span className="social-icon">📷</span> Instagram
                    </a>
                    <a
                      href="https://github.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="social-link-btn"
                      title="RotSac GitHub Repository"
                    >
                      <span className="social-icon">🐙</span> GitHub
                    </a>
                    <a
                      href="https://linkedin.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="social-link-btn"
                      title="Connect with RotSac on LinkedIn"
                    >
                      <span className="social-icon">in</span> LinkedIn
                    </a>
                    <a
                      href="https://twitter.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="social-link-btn"
                      title="Follow RotSac on Twitter / X"
                    >
                      <span className="social-icon">𝕏</span> Twitter/X
                    </a>
                  </div>
                  <div style={{ marginTop: '16px' }}>
                    <button
                      type="button"
                      className="outline-action"
                      style={{ fontSize: '11px', padding: '6px 12px' }}
                      onClick={() => setDevelopersModalOpen(true)}
                    >
                      Meet the Developers: SG, AV, SG, VN ↗
                    </button>
                  </div>
                </div>
              </div>

              <div className="footer-bottom-bar">
                <span>© {new Date().getFullYear()} RotSac Inc. Designed & Engineered by Satyam Gaurav, Anurag Verma, Shivam Gupta & Vinay.</span>
                <span>DUAL-ENGINE RUNNER · REACT 18 · NODE ESM</span>
              </div>
            </footer>
          </main>
        </div>
      </div>

      {/* Project Creation Wizard Dialog */}
      {createOpen && (
        <div className="modal-backdrop" onClick={() => setCreateOpen(false)}>
          <div className="app-dialog create-dialog" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => setCreateOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
            <div className="dialog-kicker">NEW / PROJECT <span>✳</span></div>
            <h2>Give your idea<br /><em>a place to grow.</em></h2>

            <div className="wizard-steps">
              <span className={`wizard-step ${wizardStep === 1 ? 'active' : ''}`}>01 DETAILS</span>
              <i />
              <span className={`wizard-step ${wizardStep === 2 ? 'active' : ''}`}>02 LANGUAGE</span>
              <i />
              <span className={`wizard-step ${wizardStep === 3 ? 'active' : ''}`}>03 PEOPLE</span>
            </div>

            <form onSubmit={handleCreateProject}>
              {wizardStep === 1 && (
                <section className="wizard-pane">
                  <label className="field-label" htmlFor="new-project-name">
                    Project name <b>*</b>
                  </label>
                  <input
                    id="new-project-name"
                    className="form-input"
                    maxLength={90}
                    placeholder="My next big thing"
                    value={projectName}
                    onChange={e => setProjectName(e.target.value)}
                    required
                    autoFocus
                  />
                  <label className="field-label" htmlFor="new-project-desc" style={{ marginTop: 14 }}>
                    A little about it <span>OPTIONAL</span>
                  </label>
                  <textarea
                    id="new-project-desc"
                    className="form-input"
                    maxLength={500}
                    rows={3}
                    placeholder="What are you building?"
                    value={projectDesc}
                    onChange={e => setProjectDesc(e.target.value)}
                  />
                  <p className="field-tip">You can always refine the details later.</p>
                </section>
              )}

              {wizardStep === 2 && (
                <section className="wizard-pane">
                  <p className="field-label">Choose your primary language <b>*</b></p>
                  <div className="language-grid">
                    {languageOptions.map(([id, name, ext]) => (
                      <label
                        key={id}
                        className={`language-choice ${selectedLanguage === id ? 'chosen' : ''}`}
                      >
                        <input
                          type="radio"
                          name="wizard-lang"
                          value={id}
                          checked={selectedLanguage === id}
                          onChange={() => setSelectedLanguage(id)}
                        />
                        <span className="lang-icon">{ext}</span>
                        <strong>{name}</strong>
                        <span className="language-check">✓</span>
                      </label>
                    ))}
                  </div>
                  <p className="field-tip">We'll set up a matching starter file. You can add other files and languages later.</p>
                </section>
              )}

              {wizardStep === 3 && (
                <section className="wizard-pane">
                  <p className="field-label">Who is working on this?</p>
                  <div className="owner-row">
                    <span className="mini-avatar">{initials(userName)}</span>
                    <div>
                      <strong>{userName}</strong>
                      <small>Project author · full control</small>
                    </div>
                    <span className="owner-pill">AUTHOR</span>
                  </div>
                  <p className="invitation-explain">
                    You are the only author. Generate optional invite links and share them with teammates after creation.
                  </p>
                  <label className="invite-check">
                    <input
                      type="checkbox"
                      checked={editorInvite}
                      onChange={e => setEditorInvite(e.target.checked)}
                    />
                    <span>
                      <strong>Editor invitation</strong>
                      <small>Can create folders, edit code, and save revisions</small>
                    </span>
                  </label>
                  <label className="invite-check">
                    <input
                      type="checkbox"
                      checked={viewerInvite}
                      onChange={e => setViewerInvite(e.target.checked)}
                    />
                    <span>
                      <strong>Viewer invitation</strong>
                      <small>Can browse files and revision history, but cannot edit</small>
                    </span>
                  </label>
                </section>
              )}

              <div className="wizard-actions">
                {wizardStep > 1 && (
                  <button
                    type="button"
                    className="soft-btn"
                    onClick={() => setWizardStep(wizardStep - 1)}
                  >
                    ← Back
                  </button>
                )}
                {wizardStep < 3 ? (
                  <button
                    key="continue"
                    type="button"
                    className="dark-btn"
                    onClick={() => {
                      if (wizardStep === 1 && !projectName.trim()) {
                        toast('Please enter a project name first.', 'error');
                        return;
                      }
                      setWizardStep(wizardStep + 1);
                    }}
                  >
                    Continue <span>→</span>
                  </button>
                ) : (
                  <button
                    key="create"
                    type="submit"
                    className="dark-btn"
                    disabled={creating}
                  >
                    {creating ? 'Creating…' : 'Create workspace ↗'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Join Project Dialog */}
      {joinOpen && (
        <div className="modal-backdrop" onClick={() => setJoinOpen(false)}>
          <div className="app-dialog join-dialog" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => setJoinOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
            <div className="dialog-kicker">SHARED / WORKSPACE</div>
            <h2>Better things<br /><em>get built together.</em></h2>
            <p className="dialog-description">
              Paste a RotSac invitation link to join a project with the role chosen by its author.
            </p>
            <form onSubmit={handleJoin}>
              <label className="field-label" htmlFor="join-invite-link">Invitation link or token</label>
              <input
                id="join-invite-link"
                className="form-input"
                placeholder="https://…/dashboard.html?join=projectId.inviteId"
                value={joinLink}
                onChange={e => setJoinLink(e.target.value)}
                required
                autoFocus
              />
              <button
                type="submit"
                className="dark-btn wide-btn"
                style={{ marginTop: 14 }}
                disabled={joining}
              >
                {joining ? 'Checking…' : 'Join workspace ↗'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Delete Project Confirmation Modal */}
      {projectToDelete && (
        <div className="modal-backdrop" onClick={() => !isDeleting && setProjectToDelete(null)}>
          <div className="app-dialog delete-confirm-dialog" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => !isDeleting && setProjectToDelete(null)}
              aria-label="Close"
            >
              ×
            </button>
            <div className="dialog-kicker">DELETE / WORKSPACE <span>⚠</span></div>
            <h2>Delete <em>{projectToDelete.name}?</em></h2>
            <p className="dialog-description" style={{ marginTop: 12, lineHeight: 1.6 }}>
              Are you sure you want to permanently delete <strong>{projectToDelete.name}</strong>?
              All source files, historical revisions, and team memberships will be permanently erased. This action cannot be reversed.
            </p>
            <div style={{ display: 'flex', gap: '12px', marginTop: '24px', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="soft-btn"
                onClick={() => setProjectToDelete(null)}
                disabled={isDeleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="danger-btn-solid"
                onClick={handleConfirmDeleteProject}
                disabled={isDeleting}
              >
                {isDeleting ? 'Deleting…' : 'Yes, Delete Project ⌫'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename Project Modal */}
      {projectToRename && (
        <div className="modal-backdrop" onClick={() => !isRenaming && setProjectToRename(null)}>
          <div className="app-dialog rename-dialog" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => !isRenaming && setProjectToRename(null)}
              aria-label="Close"
            >
              ×
            </button>
            <div className="dialog-kicker">RENAME / WORKSPACE <span>✎</span></div>
            <h2>Rename <em>{projectToRename.name}</em></h2>
            <p className="dialog-description" style={{ marginTop: 10, lineHeight: 1.6 }}>
              Choose a new name for your project workspace. The update is synced immediately.
            </p>
            <form onSubmit={handleConfirmRenameProject} style={{ marginTop: 18 }}>
              <div className="form-group">
                <label className="form-label" htmlFor="rename-input" style={{ display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '0.04em', marginBottom: 8, color: '#666' }}>
                  NEW WORKSPACE NAME
                </label>
                <input
                  id="rename-input"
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
                  onClick={() => setProjectToRename(null)}
                  disabled={isRenaming}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="dark-btn"
                  style={{ minHeight: 44, padding: '0 22px' }}
                  disabled={isRenaming || !renameNewName.trim()}
                >
                  {isRenaming ? 'Saving…' : 'Save Name ↗'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Invitations Center Modal */}
      {inviteModalOpen && (
        <div className="modal-backdrop" onClick={() => setInviteModalOpen(false)}>
          <div className="app-dialog invite-modal-dialog" style={{ maxWidth: 580 }} onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => setInviteModalOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
            <div className="dialog-kicker">TEAM / COLLABORATION <span>✉</span></div>
            <h2>Project <em>Invitations.</em></h2>

            <div className="tabs" style={{ marginTop: 16, marginBottom: 20 }}>
              <button
                type="button"
                className={`tab ${inviteTab === 'send' ? 'active' : ''}`}
                onClick={() => setInviteTab('send')}
              >
                Send Invite
              </button>
              <button
                type="button"
                className={`tab ${inviteTab === 'sent' ? 'active' : ''}`}
                onClick={() => setInviteTab('sent')}
              >
                Sent Invites ({sentInvites.length})
              </button>
              <button
                type="button"
                className={`tab ${inviteTab === 'received' ? 'active' : ''}`}
                onClick={() => setInviteTab('received')}
              >
                Received ({receivedInvites.length})
              </button>
            </div>

            {inviteTab === 'send' && (
              <form onSubmit={handleSendInviteSubmit}>
                <label className="field-label" htmlFor="invite-project-select">Select Project <b>*</b></label>
                <select
                  id="invite-project-select"
                  className="form-input"
                  value={inviteProjectId}
                  onChange={e => setInviteProjectId(e.target.value)}
                  required
                >
                  <option value="">-- Choose a project --</option>
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>{p.name} ({p.language})</option>
                  ))}
                </select>

                <label className="field-label" htmlFor="invite-member-id" style={{ marginTop: 14 }}>
                  Recipient Member ID <b>*</b>
                </label>
                <input
                  id="invite-member-id"
                  className="form-input"
                  placeholder="e.g. satyam_123456 or mem_abc789"
                  value={inviteMemberId}
                  onChange={e => setInviteMemberId(e.target.value)}
                  required
                />
                <p className="field-tip">
                  Teammates can find their Member ID at the bottom of their sidebar or in their profile.
                </p>

                <label className="field-label" htmlFor="invite-role-select" style={{ marginTop: 14 }}>
                  Assigned Role
                </label>
                <select
                  id="invite-role-select"
                  className="form-input"
                  value={inviteRole}
                  onChange={e => setInviteRole(e.target.value)}
                >
                  <option value="editor">Editor — Can edit files, add folders & save revisions</option>
                  <option value="viewer">Viewer — Read-only access to files and history</option>
                </select>

                <button
                  type="submit"
                  className="dark-btn wide-btn"
                  style={{ marginTop: 22 }}
                  disabled={sendingInvite}
                >
                  {sendingInvite ? 'Sending invitation…' : 'Send Invitation ✉ ↗'}
                </button>
              </form>
            )}

            {inviteTab === 'sent' && (
              <div>
                {sentInvites.length === 0 ? (
                  <div className="empty-mini" style={{ padding: '24px 0', textAlign: 'center', color: '#888' }}>
                    No pending invitations sent yet.
                  </div>
                ) : (
                  <div className="sent-invites-list" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {sentInvites.map(inv => (
                      <div
                        key={inv.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '12px 14px',
                          borderRadius: 8,
                          border: '1px solid var(--line, #e2e5e0)',
                          background: 'rgba(0,0,0,0.02)'
                        }}
                      >
                        <div>
                          <strong>{inv.projectName}</strong>
                          <div style={{ fontSize: 11, color: '#888', marginTop: 3 }}>
                            To: <code style={{ color: '#4ade80' }}>{inv.recipientMemberId}</code> · Role: {inv.role?.toUpperCase()}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="compact-btn"
                          style={{ color: '#e11d48', borderColor: '#fca5a5' }}
                          onClick={() => openRevokeConfirmation(inv)}
                        >
                          Revoke ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {inviteTab === 'received' && (
              <div>
                {receivedInvites.length === 0 ? (
                  <div className="empty-mini" style={{ padding: '24px 0', textAlign: 'center', color: '#888' }}>
                    No received invitations awaiting response.
                  </div>
                ) : (
                  <div className="received-invites-list">
                    {receivedInvites.map(inv => (
                      <div key={inv.projectId} className="received-invite">
                        <div>
                          <strong>{inv.projectName}</strong>
                          <small>Role: {inv.role?.toUpperCase()} · From project author</small>
                        </div>
                        <div className="invite-controls">
                          <button
                            type="button"
                            className="invite-accept"
                            onClick={() => handleInviteResponse(inv.projectId, 'accept')}
                          >
                            Accept ✓
                          </button>
                          <button
                            type="button"
                            onClick={() => handleInviteResponse(inv.projectId, 'decline')}
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* About Us & Developers Modal */}
      {developersModalOpen && (
        <div className="modal-backdrop" onClick={() => setDevelopersModalOpen(false)}>
          <div className="app-dialog developers-dialog" style={{ maxWidth: 860, maxHeight: '88vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => setDevelopersModalOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
            <div className="dialog-kicker">ABOUT US / ENGINEERING TEAM <span>✦</span></div>
            <h2>The Builders Behind <em>RotSac.</em></h2>
            <p className="dialog-description">
              RotSac is engineered by a dedicated team of systems architects, frontend specialists, cloud operators, and designers passionate about real-time developer productivity.
            </p>

            <div className="about-portrait-list" style={{ marginTop: 24 }}>
              {DEVELOPERS.map(dev => (
                <div key={dev.name} className="dev-portrait-card">
                  {/* Left: Big portrait photo frame */}
                  <div className="dev-portrait-left">
                    <div className="dev-portrait-photo-box">
                      <div className="dev-portrait-avatar-placeholder">
                        <span className="dev-portrait-monogram">{dev.initials}</span>
                        <span className="dev-portrait-watermark">ROTSAC CORE</span>
                      </div>
                    </div>
                    <span className="dev-portrait-tag-pill">{dev.tag}</span>
                  </div>

                  {/* Right: Details of that person */}
                  <div className="dev-portrait-right">
                    <span className="dev-portrait-eyebrow">[ {dev.tag.toUpperCase()} ]</span>
                    <h3 className="dev-portrait-name">{dev.name}</h3>
                    <div className="dev-portrait-role">{dev.role}</div>
                    <p className="dev-portrait-bio">{dev.bio}</p>
                    
                    <div className="dev-portrait-skills-block">
                      <span className="skills-heading">CORE COMPETENCIES & STACK:</span>
                      <div className="dev-skills-row">
                        {dev.skills.map(s => (
                          <span key={s} className="dev-skill-pill-bw">{s}</span>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div style={{ marginTop: 24, textAlign: 'center' }}>
              <button
                type="button"
                className="dark-btn"
                onClick={() => setDevelopersModalOpen(false)}
              >
                Close ✕
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Account & Profile Modal */}
      {accountOpen && (
        <div className="modal-backdrop" onClick={() => setAccountOpen(false)}>
          <div className="app-dialog account-dialog" style={{ maxWidth: 540 }} onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => setAccountOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
            <div className="dialog-kicker">YOUR PROFILE & IDENTITY <span>👤</span></div>
            <h2>Personalize your <em>profile.</em></h2>

            <form onSubmit={handleSaveProfile}>
              {/* Avatar Section */}
              <div className="profile-modal-avatar-section">
                {profilePhotoURL ? (
                  <img
                    src={profilePhotoURL}
                    alt={profileName || userName}
                    className="profile-img-preview"
                  />
                ) : (
                  <div className="profile-avatar-fallback">{initials(profileName || userName)}</div>
                )}
                <div>
                  <label className="profile-avatar-upload-btn">
                    <span>📷 Upload Photo</span>
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={handlePhotoUpload}
                    />
                  </label>
                  {profilePhotoURL && (
                    <button
                      type="button"
                      className="compact-btn"
                      style={{ marginLeft: 8, fontSize: 11 }}
                      onClick={() => setProfilePhotoURL('')}
                    >
                      Remove
                    </button>
                  )}
                  <p className="field-tip" style={{ marginTop: 6 }}>
                    Supports PNG, JPG, WebP under 2.5MB.
                  </p>
                </div>
              </div>

              {/* Grid of Profile Fields */}
              <div className="profile-fields-grid">
                <div>
                  <label className="field-label" htmlFor="prof-name">Full Name</label>
                  <input
                    id="prof-name"
                    className="form-input"
                    value={profileName}
                    onChange={e => setProfileName(e.target.value)}
                    placeholder="e.g. Satyam Gaurav"
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="prof-email">Gmail / Email</label>
                  <input
                    id="prof-email"
                    type="email"
                    className="form-input"
                    value={profileEmail}
                    onChange={e => setProfileEmail(e.target.value)}
                    placeholder="you@gmail.com"
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="prof-phone">Phone Number</label>
                  <input
                    id="prof-phone"
                    type="tel"
                    className="form-input"
                    value={profilePhone}
                    onChange={e => setProfilePhone(e.target.value)}
                    placeholder="+91 98765 43210"
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="prof-role">Developer Role / Title</label>
                  <input
                    id="prof-role"
                    className="form-input"
                    value={profileRole}
                    onChange={e => setProfileRole(e.target.value)}
                    placeholder="e.g. Systems Architect"
                  />
                </div>
              </div>

              <div style={{ marginTop: 14 }}>
                <label className="field-label" htmlFor="prof-bio">Short Bio</label>
                <textarea
                  id="prof-bio"
                  className="form-input"
                  rows={2}
                  value={profileBio}
                  onChange={e => setProfileBio(e.target.value)}
                  placeholder="Tell teammates what you specialize in..."
                />
              </div>

              {/* Unique Member ID Box */}
              <div style={{ marginTop: 16 }}>
                <label className="field-label">
                  Your Unique Member ID (give this to project authors to receive invites):
                </label>
                <div className="copy-inline">
                  <code>{memberId || user?.uid || 'Loading member ID…'}</code>
                  <button type="button" onClick={copyMemberId}>Copy 📋</button>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 12, marginTop: 24, justifyContent: 'space-between' }}>
                <button
                  type="button"
                  className="outline-action"
                  onClick={async () => {
                    await logout();
                    toast('Logged out.', 'info');
                    setAccountOpen(false);
                    onNavigate('landing');
                  }}
                >
                  Sign out ↗
                </button>
                <button
                  type="submit"
                  className="dark-btn"
                  disabled={isSavingProfile}
                >
                  {isSavingProfile ? 'Saving…' : 'Save Changes ✓'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Revoke Sent Invitation Modal */}
      {confirmRevokeOpen && (
        <div className="modal-backdrop" onClick={() => !isRevokingInvite && setConfirmRevokeOpen(false)}>
          <div className="app-dialog delete-confirm-dialog" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="dialog-x"
              onClick={() => !isRevokingInvite && setConfirmRevokeOpen(false)}
              aria-label="Close"
            >
              ×
            </button>
            <div className="dialog-kicker">REVOKE / INVITATION <span>✕</span></div>
            <h2>Revoke invitation for <em>{revokeTarget?.recipientMemberId || revokeTarget?.memberId || 'member'}?</em></h2>
            <p className="dialog-description" style={{ marginTop: 12, lineHeight: 1.6 }}>
              Are you sure you want to revoke permission for <strong>{revokeTarget?.recipientMemberId || revokeTarget?.memberId}</strong> on <em>"{revokeTarget?.projectName || 'this project'}"</em>?
              They will be disconnected, their access will be cancelled, and the workspace will be removed from their account.
            </p>
            <div style={{ display: 'flex', gap: '12px', marginTop: '24px', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="soft-btn"
                onClick={() => setConfirmRevokeOpen(false)}
                disabled={isRevokingInvite}
              >
                Cancel
              </button>
              <button
                type="button"
                className="danger-btn-solid"
                onClick={executeRevokeInvite}
                disabled={isRevokingInvite}
              >
                {isRevokingInvite ? 'Revoking…' : 'Revoke Access ✕'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
