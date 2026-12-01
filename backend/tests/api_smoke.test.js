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
  const env = {...process.env, NODE_ENV: 'test', ALLOWED_ORIGINS: 'http://localhost:5173'};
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
  } finally {
    if (child.exitCode === null && child.signalCode === null) {child.kill(); await once(child, 'exit');}
    fs.rmSync(dir, {recursive:true, force:true});
  }
});
