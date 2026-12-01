'use strict';
// Local In-Memory Fallback Store (when Firestore is not attached)
const localInvitations = new Map(); // inviteId -> inviteObj
const localProjects = new Map();    // projectId -> projectObj
const localNodes = new Map();       // projectId -> Array of file/folder nodes
const localProjectMembers = new Map(); // projectId -> Map of userId -> memberData

module.exports = {localInvitations, localProjects, localNodes, localProjectMembers};
