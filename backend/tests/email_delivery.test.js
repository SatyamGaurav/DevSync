'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {deliver} = require('../src/services/emailOtp');

test('classifies Resend failures without logging provider text, codes or addresses', async t => {
  process.env.RESEND_API_KEY = 'test-only';
  process.env.ROTSAC_OTP_FROM = 'sender@example.test';
  const logs = t.mock.method(console, 'warn', () => {});
  const fetch = t.mock.method(global, 'fetch');
  for (const [status, name, message, expected] of [
    [401, 'invalid_api_key', 'private detail', 'invalid_api_key'],
    [403, 'validation_error', 'You can only send testing emails to your own address', 'testing_recipient_restriction'],
    [403, 'validation_error', 'The domain example.test is not verified', 'sender_domain_unverified'],
    [429, 'rate_limit_exceeded', 'private detail', 'rate_limit_exceeded'],
    [500, 'unexpected private content', 'private detail', 'provider_rejected']
  ]) {
    fetch.mock.mockImplementation(async () => Response.json({name, message}, {status}));
    await assert.rejects(deliver({email: 'user@example.test', code: '123456'}),
      error => error.status === 503 && Boolean(error.publicMessage));
    assert.deepEqual(logs.mock.calls.at(-1).arguments, ['[OTP] Email delivery failed', {status, reason: expected}]);
  }
});
