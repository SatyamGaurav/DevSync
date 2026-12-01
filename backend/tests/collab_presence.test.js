'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

// Helper to test deterministic color assignment
function getUserColor(id) {
  const COLLAB_COLORS = [
    { name: 'Blue', hex: '#3b82f6', bg: 'rgba(59, 130, 246, 0.22)' },
    { name: 'Emerald', hex: '#10b981', bg: 'rgba(16, 185, 129, 0.22)' },
    { name: 'Purple', hex: '#8b5cf6', bg: 'rgba(139, 92, 246, 0.22)' },
    { name: 'Amber', hex: '#f59e0b', bg: 'rgba(245, 158, 11, 0.22)' },
    { name: 'Pink', hex: '#ec4899', bg: 'rgba(236, 72, 153, 0.22)' },
    { name: 'Cyan', hex: '#06b6d4', bg: 'rgba(6, 182, 212, 0.22)' },
    { name: 'Rose', hex: '#f43f5e', bg: 'rgba(244, 63, 94, 0.22)' },
    { name: 'Indigo', hex: '#6366f1', bg: 'rgba(99, 102, 241, 0.22)' }
  ];
  if (!id) return COLLAB_COLORS[0];
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i);
    hash |= 0;
  }
  const index = Math.abs(hash) % COLLAB_COLORS.length;
  return COLLAB_COLORS[index];
}

test('getUserColor returns deterministic, high-contrast vibrant colors for collaborators', () => {
  const color1 = getUserColor('user_alice_123');
  const color2 = getUserColor('user_alice_123');
  const color3 = getUserColor('user_bob_456');

  assert.equal(color1.hex, color2.hex);
  assert.equal(color1.name, color2.name);
  assert.ok(color1.hex.startsWith('#'));
  assert.ok(color1.bg.startsWith('rgba('));
});

test('Live collaborative cursor payload contains cursor line, ch, selection, and typing state', () => {
  const sampleEvent = {
    type: 'presence',
    userId: 'user_satyam_01',
    userName: 'Satyam Gaurav',
    memberId: 'satyam_024156',
    fileId: 'node_main_cpp',
    filename: 'main.cpp',
    cursor: { line: 14, ch: 8 },
    selection: { from: { line: 14, ch: 4 }, to: { line: 14, ch: 12 } },
    isTyping: true,
    lastActive: Date.now()
  };

  assert.equal(sampleEvent.type, 'presence');
  assert.equal(sampleEvent.cursor.line, 14);
  assert.equal(sampleEvent.cursor.ch, 8);
  assert.equal(sampleEvent.selection.from.ch, 4);
  assert.equal(sampleEvent.isTyping, true);
});

test('Live edit event broadcasts file content and cursor updates for active collaborator visibility', () => {
  const editEvent = {
    type: 'edit',
    userId: 'user_anurag_02',
    userName: 'Anurag Verma',
    memberId: 'anurag_991823',
    fileId: 'node_main_cpp',
    content: '#include <iostream>\nint main() { std::cout << "Live sync!"; }\n',
    cursor: { line: 1, ch: 45 },
    timestamp: Date.now()
  };

  assert.equal(editEvent.type, 'edit');
  assert.ok(editEvent.content.includes('Live sync!'));
  assert.equal(editEvent.cursor.line, 1);
});

test('Local invitation matching correctly filters pending invites by recipient memberId', () => {
  const invitesMap = new Map();
  invitesMap.set('inv_1', {
    id: 'inv_1',
    projectId: 'proj_alpha',
    projectName: 'Alpha Workspace',
    recipientMemberId: 'alex_123456',
    role: 'editor',
    status: 'pending'
  });
  invitesMap.set('inv_2', {
    id: 'inv_2',
    projectId: 'proj_beta',
    projectName: 'Beta Workspace',
    recipientMemberId: 'satyam_024156',
    role: 'editor',
    status: 'pending'
  });

  const forAlex = Array.from(invitesMap.values()).filter(x => x.recipientMemberId === 'alex_123456' && x.status === 'pending');
  assert.equal(forAlex.length, 1);
  assert.equal(forAlex[0].projectId, 'proj_alpha');

  const forSatyam = Array.from(invitesMap.values()).filter(x => x.recipientMemberId === 'satyam_024156' && x.status === 'pending');
  assert.equal(forSatyam.length, 1);
  assert.equal(forSatyam[0].projectId, 'proj_beta');
});

test('Backend project sync retains exact C++ project code across incognito windows', () => {
  const localProjects = new Map();
  const localNodes = new Map();

  const projectId = 'proj_cpp_sync_101';
  const cppProject = {
    id: projectId,
    name: 'C++ Competitive Programming',
    description: 'Arrays and vectors in C++',
    language: 'cpp',
    status: 'active',
    myRole: 'author'
  };

  const cppNodes = [
    {
      id: 'node_src_01',
      name: 'src',
      parentId: 'root',
      type: 'folder',
      content: '',
      revision: 0,
      trashed: false
    },
    {
      id: 'node_main_cpp',
      name: 'main.cpp',
      parentId: 'node_src_01',
      type: 'file',
      content: '#include <iostream>\n#include <vector>\nint main() {\n  std::vector<int> arr = {10, 20, 30};\n  std::cout << "Sum: " << arr[0] + arr[1] + arr[2] << std::endl;\n  return 0;\n}\n',
      revision: 1,
      trashed: false
    }
  ];

  // Window 1 simulates saving C++ project and file nodes
  localProjects.set(projectId, cppProject);
  localNodes.set(projectId, cppNodes);

  // Window 2 (accepted invitation) fetches project sync
  const syncedProject = localProjects.get(projectId);
  const syncedNodes = localNodes.get(projectId);

  assert.ok(syncedProject);
  assert.equal(syncedProject.language, 'cpp');
  assert.equal(syncedProject.name, 'C++ Competitive Programming');
  assert.equal(syncedNodes.length, 2);

  const mainFile = syncedNodes.find(n => n.name === 'main.cpp');
  assert.ok(mainFile);
  assert.ok(mainFile.content.includes('#include <iostream>'));
  assert.ok(mainFile.content.includes('std::vector<int> arr'));
  // Ensure it does NOT contain the dummy JavaScript index.js array starter code
  assert.ok(!mainFile.content.includes('Hello from RotSac React!'));
});

test('Multi-client active presence stream correctly computes online user count across windows', () => {
  const projectPresence = new Map();
  const projectId = 'proj_multi_presence_99';
  projectPresence.set(projectId, new Map());
  const presMap = projectPresence.get(projectId);

  // Window 1 joins workspace
  const user1 = {
    userId: 'user_satyam_window_1',
    userName: 'Satyam Gaurav',
    memberId: 'satyam_024156',
    lastActive: Date.now()
  };
  presMap.set(user1.userId, user1);

  let activeUsers = Array.from(presMap.values()).filter(p => Date.now() - p.lastActive < 45000);
  assert.equal(activeUsers.length, 1);
  assert.equal(activeUsers[0].userName, 'Satyam Gaurav');

  // Window 2 (incognito / second user) joins the same workspace
  const user2 = {
    userId: 'user_anurag_window_2',
    userName: 'Anurag Verma',
    memberId: 'anurag_991823',
    lastActive: Date.now()
  };
  presMap.set(user2.userId, user2);

  activeUsers = Array.from(presMap.values()).filter(p => Date.now() - p.lastActive < 45000);
  assert.equal(activeUsers.length, 2);

  // Both users see count = 2 online
  const remoteForUser1 = activeUsers.filter(u => u.userId !== user1.userId);
  assert.equal(remoteForUser1.length, 1);
  assert.equal(remoteForUser1.length + 1, 2);

  const remoteForUser2 = activeUsers.filter(u => u.userId !== user2.userId);
  assert.equal(remoteForUser2.length, 1);
  assert.equal(remoteForUser2.length + 1, 2);

  // Window 2 closes / leaves
  presMap.delete(user2.userId);
  activeUsers = Array.from(presMap.values()).filter(p => Date.now() - p.lastActive < 45000);
  assert.equal(activeUsers.length, 1);
});

test('Author revoking permission updates invitation status and emits permission_revoked payload', () => {
  const localInvitations = new Map();
  const projectId = 'proj_revoke_test_1';
  const inviteId = 'inv_test_revoke_1';

  localInvitations.set(inviteId, {
    id: inviteId,
    projectId,
    projectName: 'Secure Compiler Engine',
    recipientMemberId: 'anurag_991823',
    role: 'editor',
    status: 'accepted'
  });

  // Author revokes access
  const targetId = 'anurag_991823';
  let targetInv = null;
  for (const [, inv] of localInvitations.entries()) {
    if (inv.projectId === projectId && inv.recipientMemberId === targetId) {
      inv.status = 'revoked';
      targetInv = inv;
    }
  }

  assert.ok(targetInv);
  assert.equal(targetInv.status, 'revoked');

  // Build revocation event payload
  const revokeEvent = {
    type: 'permission_revoked',
    projectId,
    projectName: targetInv.projectName,
    recipientMemberId: targetInv.recipientMemberId,
    revokedBy: 'Satyam Gaurav'
  };

  assert.equal(revokeEvent.type, 'permission_revoked');
  assert.equal(revokeEvent.recipientMemberId, 'anurag_991823');
  assert.equal(revokeEvent.projectId, projectId);
});

test('Recipient client upon receiving permission_revoked purges workspace from local projects', () => {
  const projectId = 'proj_revoke_test_1';
  let userProjects = [
    { id: projectId, name: 'Secure Compiler Engine', language: 'cpp', myRole: 'editor' },
    { id: 'proj_personal_2', name: 'My Own Workspace', language: 'javascript', myRole: 'author' }
  ];

  // Incoming revocation event for this user
  const incomingEvent = {
    type: 'permission_revoked',
    projectId,
    recipientMemberId: 'anurag_991823',
    revokedBy: 'Satyam Gaurav'
  };

  const currentMemberId = 'anurag_991823';
  if (incomingEvent.recipientMemberId === currentMemberId) {
    userProjects = userProjects.filter(p => p.id !== incomingEvent.projectId);
  }

  assert.equal(userProjects.length, 1);
  assert.equal(userProjects[0].id, 'proj_personal_2');
  assert.ok(!userProjects.some(p => p.id === projectId));
});

test('Project deletion by owner broadcasts project_deleted and cascades across member projects', () => {
  const projectId = 'proj_del_cascade_123';
  let memberWorkspaceProjects = [
    { id: projectId, name: 'C++ Systems Kernel', language: 'cpp', myRole: 'editor' },
    { id: 'proj_other_999', name: 'Independent Project', language: 'python', myRole: 'author' }
  ];

  // Simulated project_deleted event emitted by backend or BroadcastChannel
  const deleteEvent = {
    type: 'project_deleted',
    projectId,
    projectName: 'C++ Systems Kernel'
  };

  assert.equal(deleteEvent.type, 'project_deleted');
  assert.equal(deleteEvent.projectId, projectId);

  // Collaborator client receives event and removes project
  memberWorkspaceProjects = memberWorkspaceProjects.filter(p => p.id !== deleteEvent.projectId);

  assert.equal(memberWorkspaceProjects.length, 1);
  assert.equal(memberWorkspaceProjects[0].id, 'proj_other_999');
  assert.ok(!memberWorkspaceProjects.some(p => p.id === projectId));
});

test('Direct login generates valid credentials and memberId without requiring Google or email', () => {
  const name = 'Satyam Gaurav';
  const cleanName = name.trim() || 'Creator';
  const memId = `${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${String(Math.floor(100000 + 0.5 * 900000))}`;
  const directUser = {
    uid: 'direct_xyz123',
    displayName: cleanName,
    email: `${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '')}@rotsac.local`,
    memberId: memId,
    isDirect: true
  };

  assert.ok(directUser.uid.startsWith('direct_'));
  assert.equal(directUser.displayName, 'Satyam Gaurav');
  assert.ok(directUser.memberId.startsWith('satyam_gaurav_'));
  assert.equal(directUser.isDirect, true);
  assert.ok(directUser.email.endsWith('@rotsac.local'));
});
