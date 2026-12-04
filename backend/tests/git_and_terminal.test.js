'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {spawn, spawnSync} = require('node:child_process');
const {once} = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

async function startTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rotsac-git-term-test-'));
  const appPath = path.resolve(__dirname, '../src/app.js');
  const env = {...process.env, NODE_ENV: 'test'};
  for (const key of ['FIREBASE_PROJECT_ID', 'FIREBASE_SERVICE_ACCOUNT_PATH', 'FIREBASE_SERVICE_ACCOUNT_JSON', 'GOOGLE_APPLICATION_CREDENTIALS', 'DOTENV_CONFIG_PATH']) {
    delete env[key];
  }
  const child = spawn(
    process.execPath,
    ['-e', `const s = require(${JSON.stringify(appPath)}).listen(0, '127.0.0.1', () => console.log('TEST_PORT=' + s.address().port));`],
    {cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe']}
  );
  let output = '';
  child.stderr.on('data', b => { output += b; });

  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server timeout: ' + output)), 10000);
    child.stdout.on('data', b => {
      output += b;
      const m = /TEST_PORT=(\d+)/.exec(output);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Server exited ${code}: ${output}`)));
  });

  return {
    origin: `http://127.0.0.1:${port}`,
    dir,
    async close() {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await once(child, 'exit');
      }
      fs.rmSync(dir, {recursive: true, force: true});
    }
  };
}

test('local code, terminal and Git routes require a trusted identity', async () => {
  const server = await startTestServer();
  try {
    for (const path of ['/execute/session', '/projects/example/terminal/session', '/projects/example/git/init']) {
      const response = await fetch(server.origin + '/api' + path, {
        method: 'POST', headers: {Authorization: 'Bearer demo_git', 'x-member-id': 'owner'}
      });
      assert.equal(response.status, 503);
    }
  } finally {
    await server.close();
  }
});

test('Git workspace commits, restores, merges and exchanges revisions with a local bare remote', async () => {
  const git = require('../src/services/gitService');
  const pid = 'git_test_' + Date.now();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rotsac-bare-'));
  const workspace = git.getProjectWorkspaceDir(pid);
  const nodes = [{id:'main', type:'file', name:'main.py', parentId:'root', content:'print(1)', revision:0, trashed:false}];
  try {
    assert.equal(git.getGitStatus(pid, nodes).initialized, false);
    git.initRepo(pid, {nodes});
    git.stageFiles(pid, {nodes});
    git.commitChanges(pid, {nodes, message:'Initial version'});
    git.createBranch(pid, {name:'feature', nodes});
    const changed = [{...nodes[0], content:'print(2)'}];
    git.commitChanges(pid, {nodes:changed, stageAll:true, message:'Second version'});
    const main = git.checkoutBranch(pid, {name:'main', nodes:changed});
    assert.equal(main.syncedNodes.find(n => n.name === 'main.py').content, 'print(1)');
    const merged = git.mergeBranch(pid, {sourceBranch:'feature', nodes:main.syncedNodes});
    assert.equal(merged.git.commits.length, 2);
    assert.equal(merged.syncedNodes.find(n => n.name === 'main.py').content, 'print(2)');
    assert.equal(spawnSync('git', ['init','--bare',dir]).status, 0);
    assert.equal(spawnSync('git', ['remote','add','origin',dir], {cwd:workspace}).status, 0);
    await git.pushRemote(pid, {branch:'main'});
    await git.pullRemote(pid, {branch:'main'});
  } finally {
    fs.rmSync(workspace, {recursive:true, force:true});
    fs.rmSync(dir, {recursive:true, force:true});
  }
});
