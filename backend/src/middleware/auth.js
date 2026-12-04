'use strict';
const {admin, db, firebaseInitialized, production} = require('../config/firebase');

async function requireAuth(req, res, next) {
  if (production && (req.path.includes('/collab-stream') || req.path.includes('/collab-event'))) return res.status(410).json({error:'Use Firestore collaboration.'});
  // Allow EventSource and collab endpoints to pass token via query parameter or header
  const isCollabRoute = req.path.includes('/collab-stream') || req.path.includes('/collab-event');
  const token = /^Bearer (.+)$/.exec(req.get('Authorization') || '')?.[1] || (isCollabRoute && req.query.token);
  if (!token) return res.status(401).json({error: 'Please sign in to RotSac.'});
  if (!firebaseInitialized || !db) return res.status(503).json({error: 'Firebase authentication is unavailable.'});
  try {
    req.user = await admin.auth().verifyIdToken(token, true);
    const verifiedGoogle = req.user.firebase?.sign_in_provider === 'google.com' && req.user.email_verified === true;
    if (!verifiedGoogle) {
      if (req.user.firebase?.sign_in_provider !== 'password') return res.sendStatus(403);
      const grant = await db.doc(`emailAccess/${req.user.uid}`).get();
      if (!req.user.email || grant.data()?.email !== req.user.email) {
        return res.status(403).json({error: 'Verify your email to use RotSac.'});
      }
    }
    const account = await db.doc(`users/${req.user.uid}`).get();
    if (!account.exists) return res.status(403).json({error: 'Complete RotSac signup before using the backend.'});
    next();
  } catch (error) {
    res.status(401).json({error: 'Session expired. Sign in again.'});
  }
}
module.exports = requireAuth;
