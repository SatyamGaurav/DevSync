'use strict';

const router = require('express').Router();
const safe = require('../middleware/asyncHandler');
const {admin, db} = require('../config/firebase');
const {emailOtp} = require('../services/emailOtp');

async function identity(req, res, next) {
  if (!db) return res.status(503).json({error: 'Email verification is unavailable.'});
  const token = /^Bearer (.+)$/.exec(req.get('Authorization') || '')?.[1];
  try {
    if (!token) throw new Error('Missing token');
    const session = await admin.auth().verifyIdToken(token, true);
    if (session.firebase?.sign_in_provider !== 'password' || !session.email) {
      return res.status(403).json({error: 'Sign in with your email and password to verify.'});
    }
    const account = await admin.auth().getUser(session.uid);
    if (account.email !== session.email) return res.status(403).json({error: 'Sign in again to use your current email.'});
    req.verificationUser = {uid: account.uid, email: account.email};
    next();
  } catch {
    res.status(401).json({error: 'Sign in again before verifying your email.'});
  }
}

router.post('/email-verification/send', identity, safe(async (req, res) => {
  if (!process.env.RESEND_API_KEY || !process.env.ROTSAC_OTP_FROM) {
    return res.status(503).json({error: 'Verification email delivery is not configured.'});
  }
  res.json(await emailOtp().send(req.verificationUser, req.ip));
}));
router.post('/email-verification/verify', identity, safe(async (req, res) => {
  res.json(await emailOtp().verify(req.verificationUser, req.ip, req.body?.code));
}));

module.exports = router;
