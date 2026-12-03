'use strict';
const {admin, db, firebaseInitialized, production} = require('../config/firebase');

async function requireAuth(req, res, next) {
  if (production && (req.path.includes('/collab-stream') || req.path.includes('/collab-event'))) return res.status(410).json({error:'Use Firestore collaboration.'});
  // Allow EventSource and collab endpoints to pass token via query parameter or header
  const isCollabRoute = req.path.includes('/collab-stream') || req.path.includes('/collab-event');
  const token = /^Bearer (.+)$/.exec(req.get('Authorization') || '')?.[1] || req.query.token || (isCollabRoute ? 'guest-dev-token' : null);
  if (!token && !isCollabRoute) return res.status(401).json({error: 'Please sign in to RotSac.'});
  if (!firebaseInitialized || !db) {
    // In local dev without service account, identify user by headers or token or query
    const clientMemberId = req.headers['x-member-id'] || req.query.memberId || '';
    const clientUid = req.headers['x-user-uid'] || req.query.userId || (token && token !== 'guest-dev-token' ? token : null);
    const uid = clientUid || (clientMemberId ? `user_${clientMemberId}` : 'dev-user');
    const name = req.query.userName || (clientMemberId ? clientMemberId.split('_')[0] : 'Developer');
    req.user = {
      uid,
      name,
      email: `${name.toLowerCase()}@rotsac.local`,
      memberId: clientMemberId || (uid.startsWith('demo_') ? `creator_${uid.slice(-6)}` : 'creator_000001')
    };
    return next();
  }
  try {
    req.user = await admin.auth().verifyIdToken(token, true);
    const verifiedGoogle = req.user.firebase?.sign_in_provider === 'google.com' && req.user.email_verified === true;
    if (!verifiedGoogle) {
      const grant = await db.doc(`emailAccess/${req.user.uid}`).get();
      if (!req.user.email || grant.data()?.email !== req.user.email) {
        return res.status(403).json({error: 'Verify your email to use RotSac.'});
      }
    }
    const account = await db.doc(`users/${req.user.uid}`).get();
    if (!account.exists) return res.status(403).json({error: 'Complete RotSac signup before using the backend.'});
    next();
  } catch (error) {
    if (isCollabRoute && !firebaseInitialized && !production) {
      req.user = { uid: req.query.userId || 'guest', name: req.query.userName || 'Guest', memberId: req.query.memberId || 'guest' };
      return next();
    }
    res.status(401).json({error: 'Session expired. Sign in again.'});
  }
}
module.exports = requireAuth;
