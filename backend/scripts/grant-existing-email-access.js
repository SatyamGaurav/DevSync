'use strict';

require('dotenv').config();
const {admin, db} = require('../src/config/firebase');

async function main() {
  const cutoff = Date.parse(process.env.ROTSAC_LEGACY_ACCOUNT_CUTOFF || '');
  const project = process.env.FIREBASE_PROJECT_ID;
  if (!db || !project || !Number.isFinite(cutoff) || cutoff >= Date.now()) {
    throw new Error('Set the Firebase project and an explicit past UTC account cutoff before auditing grants.');
  }
  const apply = process.argv.includes('--apply');
  let cursor, eligible = 0, created = 0;
  do {
    const page = await admin.auth().listUsers(1000, cursor);
    for (const user of page.users) {
      if (user.disabled || !user.email || !user.providerData.some(provider => provider.providerId === 'password') ||
        !(Date.parse(user.metadata.creationTime) < cutoff)) continue;
      const account = db.doc(`users/${user.uid}`);
      const access = db.doc(`emailAccess/${user.uid}`);
      if (apply) {
        const granted = await db.runTransaction(async tx => {
          const [profile, current] = await Promise.all([tx.get(account), tx.get(access)]);
          if (!profile.exists || current.exists) return false;
          tx.create(access, {email: user.email, method: 'legacy', grantedAt: new Date()});
          return true;
        });
        if (granted) created++;
      } else {
        const [profile, current] = await db.getAll(account, access);
        if (profile.exists && !current.exists) eligible++;
      }
    }
    cursor = page.pageToken;
  } while (cursor);
  console.log(JSON.stringify({project, cutoff: new Date(cutoff).toISOString(), apply, eligible, created}));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
