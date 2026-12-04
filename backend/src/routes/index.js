'use strict';
const router = require('express').Router();
const {health} = require('../controllers/healthController');
const rateLimit = require('../middleware/rateLimit');
const requireAuth = require('../middleware/auth');

router.get('/health', health);
router.use(rateLimit(req => req.ip, 200, 60_000));
router.use(require('./emailOtpRoutes'));
router.post('/google-registration', require('../middleware/asyncHandler')(async (req, res) => {
  const {admin, db} = require('../config/firebase');
  if (!db) return res.sendStatus(503);
  const token = /^Bearer (.+)$/.exec(req.get('Authorization') || '')?.[1];
  if (!token) return res.sendStatus(401);
  let account;
  try {
    account = await admin.auth().verifyIdToken(token, true);
  } catch {
    return res.sendStatus(401);
  }
  if (account.firebase?.sign_in_provider !== 'google.com' || !account.email_verified || !account.email) return res.sendStatus(403);
  const ref = db.doc(`users/${account.uid}`);
  await db.runTransaction(async tx => {
    if (!(await tx.get(ref)).exists) tx.create(ref, {
      email: account.email, displayName: account.name || 'Member', createdAt: admin.firestore.FieldValue.serverTimestamp()
    });
  });
  res.json({registered: true});
}));
router.use(requireAuth);
router.use(require('./userRoutes'));
router.use(require('./invitationRoutes'));
router.use(require('./projectRoutes'));
router.use(require('./reviewRoutes'));
router.use(require('./executionRoutes'));
router.use(require('./gitRoutes'));
router.use(require('./collaborationRoutes'));

module.exports = router;
