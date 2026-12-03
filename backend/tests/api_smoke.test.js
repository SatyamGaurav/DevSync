'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

// Use a fresh process with no credentials and a random port: never touch real Firebase.
test('MVC API: health, auth, local project CRUD and JSON errors', {timeout: 20000}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rotsac-api-test-'));
  const app = path.resolve(__dirname, '../src/app.js');
  const env = {...process.env, NODE_ENV: 'test', ALLOWED_ORIGINS: 'http://localhost:5173,https://rotsac-vgit.netlify.app'};
  for (const key of ['FIREBASE_PROJECT_ID', 'FIREBASE_SERVICE_ACCOUNT_PATH', 'FIREBASE_SERVICE_ACCOUNT_JSON', 'GOOGLE_APPLICATION_CREDENTIALS', 'DOTENV_CONFIG_PATH']) delete env[key];
  const child = spawn(process.execPath, ['-e', `const server = require(${JSON.stringify(app)}).listen(0, '127.0.0.1', () => console.log('TEST_PORT=' + server.address().port));`], {cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe']});
  let output = '';
  child.stderr.on('data', b => {output += b;});
  try {
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('API startup timed out: ' + output)), 10000);
      child.once('exit', () => clearTimeout(timer));
      child.stdout.on('data', b => {output += b; const match = /TEST_PORT=(\d+)/.exec(output); if (match) {clearTimeout(timer); resolve(match[1]);}});
      child.once('error', reject);
      child.once('exit', code => reject(new Error(`API exited ${code}: ${output}`)));
    });
    const origin = `http://127.0.0.1:${port}`;
    const headers = {Authorization: 'Bearer demo_smoke', 'Content-Type': 'application/json'};
    const call = (route, method = 'GET', body) => fetch(origin + route, {method, headers, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
    const health = await fetch(origin + '/api/health');
    assert.equal(health.status, 200);
    assert.equal((await health.json()).firebase, false);
    assert.equal((await fetch(origin + '/api/me')).status, 401);
    assert.equal((await call('/api/me')).status, 200);
    assert.equal((await call('/api/projects/smoke_project/sync', 'POST', {project: {name: 'Smoke'}, nodes: [{id:'node1'}]})).status, 200);
    assert.equal((await (await call('/api/projects/smoke_project/sync')).json()).project.name, 'Smoke');
    assert.equal((await call('/api/projects/smoke_project', 'PATCH', {name: 'Renamed'})).status, 200);
    assert.equal((await (await call('/api/projects/smoke_project/sync')).json()).project.name, 'Renamed');
    assert.equal((await (await call('/api/projects/smoke_project', 'DELETE')).json()).deleted, true);
    assert.equal((await (await call('/api/projects/smoke_project/sync')).json()).project, null);
    assert.equal((await call('/api/unknown')).status, 404);
    assert.equal((await fetch(origin + '/unknown')).status, 404);
    const cors = await fetch(origin + '/api/me', {method:'OPTIONS', headers:{Origin:'http://localhost:5173','Access-Control-Request-Method':'GET'}});
    assert.equal(cors.status, 204);
    assert.equal(cors.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    const previewOrigins = [
      'https://deploy-preview-8--rotsac-vgit.netlify.app',
      'https://6b1126e30d8c7ca7b70b299f--rotsac-vgit.netlify.app'
    ];
    for (const preview of previewOrigins) {
      const route = origin + '/api/email-verification/send';
      const preflight = await fetch(route, {method: 'OPTIONS', headers: {
        Origin: preview, 'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type,x-member-id,x-user-uid'
      }});
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), preview);
      assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization/i);
      assert.match(preflight.headers.get('vary'), /Origin/i);
      const request = await fetch(route, {method: 'POST', headers: {Origin: preview, ...headers}, body: '{}'});
      assert.equal(request.status, 503); // Firebase is deliberately disabled in this test.
      assert.equal(request.headers.get('access-control-allow-origin'), preview);
    }
    for (const denied of [
      'https://deploy-preview-8--another-site.netlify.app',
      'https://deploy-preview-8--rotsac-vgit.netlify.app.example.com',
      'http://deploy-preview-8--rotsac-vgit.netlify.app',
      'null'
    ]) {
      const probe = await fetch(origin + '/api/email-verification/send', {method: 'OPTIONS', headers: {Origin: denied}});
      assert.equal(probe.status, 403);
      assert.equal(probe.headers.get('access-control-allow-origin'), null);
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) {child.kill(); await once(child, 'exit');}
    fs.rmSync(dir, {recursive:true, force:true});
  }
});
