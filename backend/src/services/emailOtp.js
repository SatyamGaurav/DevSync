'use strict';

const {createHmac, randomInt, randomUUID, timingSafeEqual} = require('node:crypto');
const {db} = require('../config/firebase');

const minute = 60_000;
const day = 24 * 60 * minute;
const fail = (status, message) => Object.assign(new Error(message), {status});

function digest(secret, ...parts) {
  return createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex');
}

const providerCodes = new Set([
  'invalid_api_key', 'restricted_api_key', 'missing_api_key', 'validation_error',
  'invalid_from_address', 'rate_limit_exceeded', 'daily_quota_exceeded',
  'monthly_quota_exceeded', 'application_error', 'internal_server_error'
]);

function deliveryError(status, reason) {
  // Only fixed classifications reach the log. Provider messages may contain addresses.
  console.warn('[OTP] Email delivery failed', {status, reason});
  const message = status === 429
    ? 'Email delivery is temporarily rate-limited. Try again later.'
    : status === 401 || status === 403 || status === 422
      ? 'The email service rejected this verification email. Contact RotSac support.'
      : 'Verification email delivery is temporarily unavailable. Try again shortly.';
  return Object.assign(fail(503, message), {publicMessage: message});
}

async function deliver({email, code}) {
  const {RESEND_API_KEY: key, ROTSAC_OTP_FROM: from} = process.env;
  if (!key || !from) throw fail(503, 'Verification email delivery is not configured.');
  let response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({from, to: [email], subject: 'Your RotSac verification code',
        text: `Your RotSac verification code is ${code}. It expires in five minutes. If you did not request this code, ignore this email.`}),
      signal: AbortSignal.timeout(10_000)
    });
  } catch {
    throw deliveryError(0, 'connection_failed');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    let reason = providerCodes.has(body?.name) ? body.name : 'provider_rejected';
    if (typeof body?.message === 'string') {
      if (/only send testing emails/i.test(body.message)) reason = 'testing_recipient_restriction';
      else if (/domain.*not verified/i.test(body.message)) reason = 'sender_domain_unverified';
    }
    throw deliveryError(response.status, reason);
  }
}

function createEmailOtp({database, secret, sendEmail, clock = Date.now}) {
  if (!database || !secret || Buffer.byteLength(secret) < 32) throw fail(503, 'Email verification is not configured.');
  const challengeFor = uid => database.doc(`emailOtpChallenges/${uid}`);
  const accessFor = uid => database.doc(`emailAccess/${uid}`);

  async function reserveRate(tx, action, {uid, email}, source, now) {
    const identities = [['account', uid, 10], ['email', email.toLowerCase(), 10], ['source', source, 60]];
    const refs = identities.map(([label, value]) => database.doc(`emailOtpRates/${digest(secret, action, label, value)}`));
    const records = await Promise.all(refs.map(ref => tx.get(ref)));
    const limits = records.map((record, index) => {
      const previous = record.data();
      const start = previous?.until > now ? previous : {count: 0, until: now + day};
      return {ref: refs[index], count: start.count + 1, until: start.until, maximum: identities[index][2]};
    });
    if (limits.some(limit => limit.count > (action === 'verify' ? limit.maximum * 5 : limit.maximum))) {
      throw fail(429, 'Verification limit reached. Try again later.');
    }
    for (const {ref, count, until} of limits) tx.set(ref, {count, until, expiresAt: new Date(until)});
  }

  async function send(user, source) {
    const {uid, email} = user;
    const now = clock();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const generation = randomUUID();
    const challenge = challengeFor(uid);
    const sent = await database.runTransaction(async tx => {
      const [access, existing] = await Promise.all([tx.get(accessFor(uid)), tx.get(challenge)]);
      if (access.data()?.email === email) return false;
      if ((existing.data()?.resendAfter || 0) > now) throw fail(429, 'Wait 60 seconds before requesting another code.');
      await reserveRate(tx, 'send', user, source, now);
      tx.set(challenge, {email, generation, verifier: digest(secret, uid, email, generation, code),
        expires: now + 5 * minute, expiresAt: new Date(now + 5 * minute), resendAfter: now + minute, attempts: 0});
      return true;
    });
    if (sent) {
      try {
        await sendEmail({email, code});
      } catch (error) {
        await database.runTransaction(async tx => {
          const current = await tx.get(challenge);
          if (current.data()?.generation === generation) tx.delete(challenge);
        });
        throw error;
      }
    }
    return {verificationRequired: sent};
  }

  async function verify(user, source, code) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw fail(400, 'Enter a six-digit verification code.');
    const {uid, email} = user;
    const now = clock();
    const challenge = challengeFor(uid);
    const result = await database.runTransaction(async tx => {
      const record = (await tx.get(challenge)).data();
      if (!record || record.email !== email || record.expires <= now) return 'Code expired or unavailable. Request a new code.';
      if (record.attempts >= 5) return 'Too many incorrect attempts. Request a new code.';
      await reserveRate(tx, 'verify', user, source, now);
      const supplied = Buffer.from(digest(secret, uid, email, record.generation, code), 'hex');
      if (!timingSafeEqual(supplied, Buffer.from(record.verifier, 'hex'))) {
        tx.update(challenge, {attempts: record.attempts + 1});
        return record.attempts === 4 ? 'Too many incorrect attempts. Request a new code.' : 'Incorrect verification code.';
      }
      tx.set(accessFor(uid), {email, verifiedAt: new Date(now), method: 'otp'});
      tx.delete(challenge);
      return null;
    });
    if (result) throw fail(400, result);
    return {verified: true};
  }
  return {send, verify};
}

const emailOtp = () => createEmailOtp({database: db, secret: process.env.ROTSAC_OTP_SECRET, sendEmail: deliver});

module.exports = {createEmailOtp, emailOtp, deliver};
