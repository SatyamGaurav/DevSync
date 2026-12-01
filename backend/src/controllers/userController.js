'use strict';
const {db} = require('../config/firebase');
const {ensureMemberId} = require('../services/invitations');

async function me(req, res) {
  if (!db) {
    const memId = req.user.memberId || 'creator_000001';
    return res.json({ memberId: memId, uid: req.user.uid });
  }
  const memberId = await ensureMemberId(db, req.user.uid, req.user.name || req.user.email?.split('@')[0]);
  res.json({memberId, uid: req.user.uid});
}

module.exports = {me};
