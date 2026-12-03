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

async function readSSEUntilExit(origin, headers, sessionId, onEvent) {
  const res = await fetch(`${origin}/api/execute/session/${sessionId}/stream`, {headers});
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const events = [];

  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    buf += decoder.decode(value, {stream: true});
    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const dataLines = raw.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart());
      if (!dataLines.length) continue;
      const ev = JSON.parse(dataLines.join('\n'));
      events.push(ev);
      await onEvent?.(ev);
    }
  }
  return events;
}

test('interactive execution session accepts live stdin for Python, C, and Node.js', {timeout: 30000}, async () => {
  const srv = await startTestServer();
  const headers = {Authorization: 'Bearer demo_interactive', 'Content-Type': 'application/json'};

  try {
    // 1. Interactive Python input()
    const pyStart = await fetch(`${srv.origin}/api/execute/session`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        lang: 'python',
        code: 'name = input("Enter name: ")\nprint("Hello, " + name + "!")',
        projectId: 'interactive_test_proj'
      })
    });
    assert.equal(pyStart.status, 200);
    const {sessionId: pySid} = await pyStart.json();

    let pySent = false;
    let pyOut = '';
    const pyEvents = await readSSEUntilExit(srv.origin, headers, pySid, async ev => {
      if (ev.type === 'stdout') {
        pyOut += ev.text;
        if (!pySent && pyOut.includes('Enter name:')) {
          pySent = true;
          const stdinRes = await fetch(`${srv.origin}/api/execute/session/${pySid}/stdin`, {
            method: 'POST',
            headers,
            body: JSON.stringify({data: 'RotSacUser\n'})
          });
          assert.equal(stdinRes.status, 200);
        }
      }
    });
    assert.ok(pySent, 'Expected Python prompt before sending stdin');
    assert.ok(pyOut.includes('Hello, RotSacUser!'), `Unexpected Python output: ${pyOut}`);
    assert.equal(pyEvents.at(-1)?.exitCode, 0);

    // 2. Interactive C printf + scanf
    const cStart = await fetch(`${srv.origin}/api/execute/session`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        lang: 'c',
        code: '#include <stdio.h>\nint main(){ int a=0, b=0; printf("Nums: "); scanf("%d %d", &a, &b); printf("Sum=%d\\n", a+b); return 0; }',
        projectId: 'interactive_test_proj'
      })
    });
    assert.equal(cStart.status, 200);
    const {sessionId: cSid} = await cStart.json();

    let cSent = false;
    let cOut = '';
    const cEvents = await readSSEUntilExit(srv.origin, headers, cSid, async ev => {
      if (ev.type === 'stdout') {
        cOut += ev.text;
        if (!cSent && cOut.includes('Nums:')) {
          cSent = true;
          await fetch(`${srv.origin}/api/execute/session/${cSid}/stdin`, {
            method: 'POST',
            headers,
            body: JSON.stringify({data: '15 27\n'})
          });
        }
      }
    });
    assert.ok(cSent, 'Expected C prompt before sending stdin');
    assert.ok(cOut.includes('Sum=42'), `Unexpected C output: ${cOut}`);
    assert.equal(cEvents.at(-1)?.exitCode, 0);

    // 3. Interactive Node.js prompt()
    const jsStart = await fetch(`${srv.origin}/api/execute/session`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        lang: 'javascript',
        code: 'const city = prompt("City: "); console.log("Welcome to " + city);',
        projectId: 'interactive_test_proj'
      })
    });
    assert.equal(jsStart.status, 200);
    const {sessionId: jsSid} = await jsStart.json();

    let jsSent = false;
    let jsOut = '';
    const jsEvents = await readSSEUntilExit(srv.origin, headers, jsSid, async ev => {
      if (ev.type === 'stdout') {
        jsOut += ev.text;
        if (!jsSent && jsOut.includes('City:')) {
          jsSent = true;
          await fetch(`${srv.origin}/api/execute/session/${jsSid}/stdin`, {
            method: 'POST',
            headers,
            body: JSON.stringify({data: 'Tokyo\n'})
          });
        }
      }
    });
    assert.ok(jsSent, 'Expected JS prompt before sending stdin');
    assert.ok(jsOut.includes('Welcome to Tokyo'), `Unexpected JS output: ${jsOut}`);
    assert.equal(jsEvents.at(-1)?.exitCode, 0);
  } finally {
    await srv.close();
  }
});

test('Git version control & terminal CLI manage init, commits, branches, sync, and remote push/pull', {timeout: 30000}, async () => {
  const srv = await startTestServer();
  const headers = {Authorization: 'Bearer demo_git', 'Content-Type': 'application/json'};
  const pid = `git_test_${Date.now()}`;
  const bareRemote = path.join(srv.dir, 'remote-origin.git');
  const workspaceDir = path.resolve(__dirname, '../.rotsac-workspaces', pid);

  const initialNodes = [
    {id: 'f1', name: 'src', parentId: 'root', type: 'folder', content: '', revision: 0, trashed: false},
    {id: 'n1', name: 'main.py', parentId: 'f1', type: 'file', content: 'print("v1")\n', revision: 1, trashed: false}
  ];

  async function runTerm(command, nodes = initialNodes) {
    const start = await fetch(`${srv.origin}/api/projects/${pid}/terminal/session`, {
      method: 'POST',
      headers,
      body: JSON.stringify({command, nodes})
    });
    assert.equal(start.status, 200);
    const {sessionId} = await start.json();
    const events = await readSSEUntilExit(srv.origin, headers, sessionId);
    const text = events.filter(e => e.type === 'stdout' || e.type === 'stderr' || e.type === 'info').map(e => e.text).join('');
    const gitSync = events.find(e => e.type === 'git_sync');
    const exit = events.find(e => e.type === 'exit');
    return {text, gitSync, exit};
  }

  try {
    // Prepare a local bare Git repository to verify real git push & git pull
    const bareInit = spawnSync('git', ['init', '--bare', bareRemote], {encoding: 'utf8'});
    assert.equal(bareInit.status, 0);

    // 1. Before git init: must NOT inherit parent repository (.git ceiling check)
    const preStatusRes = await fetch(`${srv.origin}/api/projects/${pid}/git/status`, {
      method: 'POST',
      headers,
      body: JSON.stringify({nodes: initialNodes})
    });
    assert.equal(preStatusRes.status, 200);
    const preStatus = await preStatusRes.json();
    assert.equal(preStatus.installed, true);
    assert.match(preStatus.gitVersion, /git version/i);
    assert.equal(preStatus.initialized, false);

    // 2. Check git --version via terminal CLI
    const verTerm = await runTerm('git --version');
    assert.equal(verTerm.exit?.exitCode, 0);
    assert.match(verTerm.text, /git version/i);

    // 3. git init, add, commit via terminal CLI
    const initTerm = await runTerm('git init -b main');
    assert.equal(initTerm.exit?.exitCode, 0);
    assert.equal(initTerm.gitSync?.git?.initialized, true);
    assert.equal(initTerm.gitSync?.git?.branch, 'main');

    const addTerm = await runTerm('git add .');
    assert.equal(addTerm.exit?.exitCode, 0);

    const commitTerm = await runTerm('git commit -m "Initial commit"');
    assert.equal(commitTerm.exit?.exitCode, 0);
    assert.equal(commitTerm.gitSync?.git?.commits?.length, 1);
    assert.equal(commitTerm.gitSync?.git?.commits?.[0]?.message, 'Initial commit');

    // 4. Create branch via API, modify file, commit on feature branch
    const branchRes = await fetch(`${srv.origin}/api/projects/${pid}/git/branch`, {
      method: 'POST',
      headers,
      body: JSON.stringify({name: 'feature-x', checkout: true, nodes: initialNodes})
    });
    assert.equal(branchRes.status, 200);
    const branchData = await branchRes.json();
    assert.equal(branchData.git.branch, 'feature-x');

    const featureNodes = [
      {id: 'f1', name: 'src', parentId: 'root', type: 'folder', content: '', revision: 0, trashed: false},
      {id: 'n1', name: 'main.py', parentId: 'f1', type: 'file', content: 'print("feature-x")\n', revision: 2, trashed: false}
    ];
    const featCommitRes = await fetch(`${srv.origin}/api/projects/${pid}/git/commit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({message: 'Feature work', stageAll: true, nodes: featureNodes})
    });
    assert.equal(featCommitRes.status, 200);

    // 5. Switch back to main -> syncedNodes must restore main's content!
    const checkoutMain = await runTerm('git checkout main', featureNodes);
    assert.equal(checkoutMain.exit?.exitCode, 0);
    assert.equal(checkoutMain.gitSync?.git?.branch, 'main');
    const restoredMainFile = checkoutMain.gitSync?.syncedNodes?.find(n => n.name === 'main.py');
    assert.equal(restoredMainFile?.content, 'print("v1")\n');

    // 6. Merge feature-x into main
    const mergeRes = await fetch(`${srv.origin}/api/projects/${pid}/git/merge`, {
      method: 'POST',
      headers,
      body: JSON.stringify({sourceBranch: 'feature-x', nodes: checkoutMain.gitSync.syncedNodes})
    });
    assert.equal(mergeRes.status, 200);
    const mergeData = await mergeRes.json();
    assert.equal(mergeData.git.commits.length, 2);
    assert.equal(mergeData.syncedNodes.find(n => n.name === 'main.py')?.content, 'print("feature-x")\n');

    // 7. Remote add + git push + git pull against bare remote
    const remoteRes = spawnSync('git', ['remote', 'add', 'origin', bareRemote], {cwd: workspaceDir, encoding: 'utf8'});
    assert.equal(remoteRes.status, 0);

    const pushTerm = await runTerm('git push -u origin main', mergeData.syncedNodes);
    assert.equal(pushTerm.exit?.exitCode, 0);

    const pullRes = await fetch(`${srv.origin}/api/projects/${pid}/git/pull`, {
      method: 'POST',
      headers,
      body: JSON.stringify({remote: 'origin', branch: 'main', nodes: mergeData.syncedNodes})
    });
    assert.equal(pullRes.status, 200);
  } finally {
    fs.rmSync(workspaceDir, {recursive: true, force: true});
    await srv.close();
  }
});
