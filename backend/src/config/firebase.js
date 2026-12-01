'use strict';
const path = require('node:path');
const fs = require('node:fs');
const admin = require('firebase-admin');

let db = null;
let firebaseInitialized = false;

try {
  const credentialPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  let credential = null;
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    credential = admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON));
  } else if (credentialPath && fs.existsSync(path.resolve(credentialPath))) {
    credential = admin.credential.cert(JSON.parse(fs.readFileSync(path.resolve(credentialPath), 'utf8')));
  } else if (process.env.FIREBASE_PROJECT_ID) {
    try {
      credential = admin.credential.applicationDefault();
    } catch {}
  }

  if (credential) {
    admin.initializeApp({credential, projectId: process.env.FIREBASE_PROJECT_ID || undefined});
    db = admin.firestore();
    firebaseInitialized = true;
    console.log('[RotSac] Firebase Admin SDK initialized successfully.');
  } else {
    console.warn('[RotSac] Notice: Running in local development mode without service-account.json. Invitations and Firestore backend require service-account.json.');
  }
} catch (err) {
  console.warn('[RotSac] Notice: Firebase Admin not configured or credentials invalid:', err.message);
}

const production = process.env.NODE_ENV === 'production';
if (production && !firebaseInitialized) throw new Error('Firebase Admin credentials required in production.');

module.exports = {admin, db, firebaseInitialized, production};
