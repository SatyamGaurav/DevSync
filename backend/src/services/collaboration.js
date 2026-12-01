'use strict';
// Live Collaborative Cursor & Presence Relay (SSE + Event Broadcast)
const projectClients = new Map(); // projectId -> Set of res
const projectPresence = new Map(); // projectId -> Map of userId -> presenceData

function broadcastProjectCollab(projectId, event, senderId = null) {
  const clients = projectClients.get(projectId);
  if (!clients || clients.size === 0) return;
  const dataStr = `data: ${JSON.stringify(event)}\n\n`;
  for (const client of clients) {
    if (client.userId !== senderId && !client.destroyed && !client.writableEnded) {
      try { client.write(dataStr); } catch {}
    }
  }
}

module.exports = {projectClients, projectPresence, broadcastProjectCollab};
