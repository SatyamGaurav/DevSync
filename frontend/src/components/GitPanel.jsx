import React, { useState, useEffect, useCallback } from 'react';
import {
  gitStatus,
  gitInit,
  gitStage,
  gitUnstage,
  gitCommit,
  gitBranch,
  gitCheckout,
  gitMerge,
  gitSetRemote,
  gitPush,
  gitPull,
  gitDiff
} from '../services/api';

export function GitPanel({
  projectId,
  nodes,
  canEdit,
  user,
  gitState,
  onGitStateChange,
  onNodesSynced,
  githubToken,
  onGithubTokenChange,
  onToast,
  onRunInTerminal
}) {
  const [busy, setBusy] = useState(false);
  const [commitMsg, setCommitMsg] = useState('');
  const [stageAllOnCommit, setStageAllOnCommit] = useState(true);
  const [newBranchName, setNewBranchName] = useState('');
  const [mergeSource, setMergeSource] = useState('');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [diffView, setDiffView] = useState(null); // { path, text }
  const [showTokenInput, setShowTokenInput] = useState(false);

  const gitUser = {
    name: user?.displayName || 'RotSac Developer',
    email: user?.email || 'developer@rotsac.local'
  };

  const refresh = useCallback(async () => {
    if (!projectId) return;
    try {
      const state = await gitStatus(projectId, nodes);
      onGitStateChange?.(state);
      if (state.remoteUrl !== undefined) {
        setRemoteUrl(prev => (prev ? prev : state.remoteUrl || ''));
      }
    } catch (err) {
      onToast?.(err.message, 'error');
    }
  }, [projectId, nodes, onGitStateChange, onToast]);

  useEffect(() => {
    refresh();
  }, [projectId]);

  useEffect(() => {
    if (gitState?.remoteUrl) {
      setRemoteUrl(gitState.remoteUrl);
    }
  }, [gitState?.remoteUrl]);

  const runAction = async (fn, successMsg) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fn();
      if (res?.git) onGitStateChange?.(res.git);
      if (Array.isArray(res?.syncedNodes)) {
        onNodesSynced?.(res.syncedNodes);
      }
      if (successMsg) onToast?.(successMsg, 'success');
      else if (res?.output) onToast?.(res.output.split('\n')[0], 'info');
      return res;
    } catch (err) {
      onToast?.(err.message || 'Git operation failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleViewDiff = async (file) => {
    try {
      const res = await gitDiff(projectId, {
        filePath: file.path,
        staged: file.staged && !file.modified,
        nodes
      });
      setDiffView({
        path: file.path,
        text: res.diff || '(No line diff — untracked or binary file)'
      });
    } catch (err) {
      onToast?.(err.message, 'error');
    }
  };

  if (!gitState) {
    return (
      <div className="right-pane-body">
        <h3 className="panel-heading">Git Control<span>.</span></h3>
        <div className="empty-mini">Checking Git repository status…</div>
        <button type="button" className="compact-btn" onClick={refresh}>Refresh Status</button>
      </div>
    );
  }

  if (gitState.installed === false) {
    return (
      <div className="right-pane-body">
        <h3 className="panel-heading">Git Control<span>.</span></h3>
        <div className="project-setting-box">
          <strong>Git binary unavailable</strong>
          <p>{gitState.error || 'Install Git on the backend host to use version control.'}</p>
        </div>
      </div>
    );
  }

  const otherBranches = (gitState.branches || []).filter(b => !b.current);

  return (
    <div className="right-pane-body git-panel">
      <div className="git-panel-header">
        <div>
          <h3 className="panel-heading" style={{ marginBottom: 4 }}>Git Control<span>.</span></h3>
          <small className="git-version-tag">
            {gitState.gitVersion || 'git'}
          </small>
        </div>
        <button type="button" className="compact-btn" onClick={refresh} disabled={busy} title="Refresh Git status">
          ↻ Sync
        </button>
      </div>

      {!gitState.initialized ? (
        <div className="git-init-card">
          <strong>Repository not initialized</strong>
          <p>
            Initialize Git to track commits, create branches, and push/pull directly with GitHub.
          </p>
          {canEdit && (
            <button
              type="button"
              className="dark-btn wide-btn"
              disabled={busy}
              onClick={() => runAction(() => gitInit(projectId, { branch: 'main', nodes, gitUser }), 'Initialized Git repository on branch main.')}
            >
              {busy ? 'Initializing…' : 'Initialize Repository (git init)'}
            </button>
          )}
          {onRunInTerminal && (
            <button
              type="button"
              className="compact-btn"
              style={{ width: '100%', marginTop: 8, justifyContent: 'center' }}
              onClick={() => onRunInTerminal('git init')}
            >
              Or run `git init` in terminal ↗
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Branch Management */}
          <div className="git-section">
            <div className="git-section-title">
              <span>BRANCH</span>
              <span className="git-branch-pill">⎇ {gitState.branch}</span>
            </div>

            <div className="git-row">
              <select
                className="status-selector"
                style={{ marginTop: 0, flex: 1, padding: '7px 8px', fontSize: 12 }}
                value={gitState.branch || ''}
                disabled={busy || !canEdit || (gitState.branches || []).length === 0}
                onChange={e => {
                  const target = e.target.value;
                  if (target && target !== gitState.branch) {
                    runAction(() => gitCheckout(projectId, { name: target, nodes }), `Switched to branch ${target}`);
                  }
                }}
              >
                {(gitState.branches || []).length === 0 ? (
                  <option value={gitState.branch || 'main'}>{gitState.branch || 'main'} (unborn)</option>
                ) : (
                  (gitState.branches || []).map(b => (
                    <option key={b.name} value={b.name}>
                      {b.name}{b.upstream ? ` → ${b.upstream}` : ''}
                    </option>
                  ))
                )}
              </select>
            </div>

            {canEdit && (
              <form
                className="git-inline-form"
                onSubmit={e => {
                  e.preventDefault();
                  if (!newBranchName.trim()) return;
                  runAction(async () => {
                    const res = await gitBranch(projectId, { name: newBranchName.trim(), checkout: true, nodes });
                    setNewBranchName('');
                    return res;
                  }, `Created & switched to ${newBranchName.trim()}`);
                }}
              >
                <input
                  className="form-input"
                  placeholder="new-branch-name"
                  value={newBranchName}
                  onChange={e => setNewBranchName(e.target.value)}
                />
                <button type="submit" className="compact-btn" disabled={busy || !newBranchName.trim()}>
                  + Branch
                </button>
              </form>
            )}

            {canEdit && otherBranches.length > 0 && (
              <div className="git-inline-form" style={{ marginTop: 6 }}>
                <select
                  className="status-selector"
                  style={{ marginTop: 0, flex: 1, padding: '6px 8px', fontSize: 11 }}
                  value={mergeSource}
                  onChange={e => setMergeSource(e.target.value)}
                >
                  <option value="">Merge branch into {gitState.branch}…</option>
                  {otherBranches.map(b => (
                    <option key={b.name} value={b.name}>{b.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="compact-btn"
                  disabled={busy || !mergeSource}
                  onClick={() => runAction(() => gitMerge(projectId, { sourceBranch: mergeSource, nodes, gitUser }), `Merged ${mergeSource} into ${gitState.branch}`)}
                >
                  Merge
                </button>
              </div>
            )}
          </div>

          {/* Working Tree Changes & Commit */}
          <div className="git-section">
            <div className="git-section-title">
              <span>CHANGES ({gitState.statusFiles?.length || 0})</span>
              {canEdit && (gitState.statusFiles?.length || 0) > 0 && (
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className="git-mini-link"
                    disabled={busy}
                    onClick={() => runAction(() => gitStage(projectId, { files: ['.'], nodes }), 'Staged all changes.')}
                  >
                    Stage all
                  </button>
                  <button
                    type="button"
                    className="git-mini-link"
                    disabled={busy}
                    onClick={() => runAction(() => gitUnstage(projectId, { files: ['.'], nodes }), 'Unstaged all changes.')}
                  >
                    Unstage
                  </button>
                </div>
              )}
            </div>

            {(gitState.statusFiles || []).length === 0 ? (
              <div className="empty-mini" style={{ padding: '10px 0' }}>Working tree clean.</div>
            ) : (
              <div className="git-file-list">
                {gitState.statusFiles.map(f => {
                  const badge = f.untracked ? '?' : (f.indexStatus !== ' ' ? f.indexStatus : f.worktreeStatus);
                  return (
                    <div key={f.path} className="git-file-row">
                      <span className={`git-status-badge ${f.untracked ? 'untracked' : f.staged ? 'staged' : 'modified'}`}>
                        {badge}
                      </span>
                      <span className="git-file-path" title={f.path}>{f.path}</span>
                      <button
                        type="button"
                        className="git-mini-link"
                        onClick={() => handleViewDiff(f)}
                        title="View diff"
                      >
                        Diff
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          className="git-mini-link"
                          disabled={busy}
                          onClick={() => runAction(() => f.staged && !f.modified
                            ? gitUnstage(projectId, { files: [f.path], nodes })
                            : gitStage(projectId, { files: [f.path], nodes })
                          )}
                        >
                          {f.staged && !f.modified ? '−' : '+'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {diffView && (
              <div className="git-diff-box">
                <div className="git-diff-head">
                  <span>{diffView.path}</span>
                  <button type="button" className="git-mini-link" onClick={() => setDiffView(null)}>✕</button>
                </div>
                <pre className="git-diff-pre">{diffView.text}</pre>
              </div>
            )}

            {canEdit && (
              <form
                className="git-commit-form"
                onSubmit={e => {
                  e.preventDefault();
                  if (!commitMsg.trim()) return;
                  runAction(async () => {
                    const res = await gitCommit(projectId, {
                      message: commitMsg.trim(),
                      stageAll: stageAllOnCommit,
                      nodes,
                      gitUser
                    });
                    setCommitMsg('');
                    return res;
                  }, 'Commit created.');
                }}
              >
                <input
                  className="form-input"
                  placeholder="Commit message (e.g. feat: add input)"
                  value={commitMsg}
                  onChange={e => setCommitMsg(e.target.value)}
                />
                <label className="git-checkbox-row">
                  <input
                    type="checkbox"
                    checked={stageAllOnCommit}
                    onChange={e => setStageAllOnCommit(e.target.checked)}
                  />
                  <span>Stage all changes automatically (`git commit -am`)</span>
                </label>
                <button
                  type="submit"
                  className="dark-btn wide-btn"
                  style={{ padding: '10px 14px', fontSize: 12 }}
                  disabled={busy || !commitMsg.trim()}
                >
                  {busy ? 'Committing…' : 'Commit Changes ✓'}
                </button>
              </form>
            )}
          </div>

          {/* GitHub Remote & Push/Pull */}
          <div className="git-section">
            <div className="git-section-title">
              <span>GITHUB REMOTE</span>
              {(gitState.ahead > 0 || gitState.behind > 0) && (
                <span className="git-ahead-behind">↑{gitState.ahead} ↓{gitState.behind}</span>
              )}
            </div>

            {canEdit && (
              <form
                className="git-inline-form"
                onSubmit={e => {
                  e.preventDefault();
                  if (!remoteUrl.trim()) return;
                  runAction(() => gitSetRemote(projectId, { name: 'origin', url: remoteUrl.trim() }), 'GitHub remote origin saved.');
                }}
              >
                <input
                  className="form-input"
                  placeholder="https://github.com/user/repo.git"
                  value={remoteUrl}
                  onChange={e => setRemoteUrl(e.target.value)}
                />
                <button type="submit" className="compact-btn" disabled={busy || !remoteUrl.trim()}>
                  Set
                </button>
              </form>
            )}

            <div style={{ marginTop: 8 }}>
              <button
                type="button"
                className="git-mini-link"
                onClick={() => setShowTokenInput(!showTokenInput)}
              >
                {showTokenInput ? '▾ Hide GitHub PAT' : '▸ Configure GitHub Token (PAT) for private push/pull'}
              </button>
              {showTokenInput && (
                <input
                  type="password"
                  className="form-input"
                  style={{ marginTop: 6, fontSize: 11 }}
                  placeholder="ghp_... (kept in browser session only)"
                  value={githubToken || ''}
                  onChange={e => onGithubTokenChange?.(e.target.value)}
                />
              )}
            </div>

            {canEdit && (
              <div className="git-sync-actions">
                <button
                  type="button"
                  className="compact-btn"
                  style={{ flex: 1, justifyContent: 'center' }}
                  disabled={busy || !gitState.remoteUrl}
                  onClick={() => runAction(() => gitPull(projectId, { remote: 'origin', githubToken, nodes, gitUser }), 'Pulled latest from origin.')}
                >
                  ↓ Pull
                </button>
                <button
                  type="button"
                  className="dark-btn"
                  style={{ flex: 1, padding: '8px 12px', fontSize: 12, justifyContent: 'center', gap: 6 }}
                  disabled={busy || !gitState.remoteUrl}
                  onClick={() => runAction(() => gitPush(projectId, { remote: 'origin', branch: gitState.branch, githubToken, nodes }), `Pushed ${gitState.branch} to origin.`)}
                >
                  ↑ Push
                </button>
              </div>
            )}
          </div>

          {/* Commit History */}
          <div className="git-section">
            <div className="git-section-title">
              <span>COMMIT HISTORY ({gitState.commits?.length || 0})</span>
            </div>
            {(gitState.commits || []).length === 0 ? (
              <div className="empty-mini" style={{ padding: '10px 0' }}>No commits yet.</div>
            ) : (
              <div className="git-commit-list">
                {gitState.commits.map(c => (
                  <div key={c.hash} className="version-row git-commit-row">
                    <div className="version-row-top">
                      <span className="version-hash">{c.shortHash}</span>
                      <strong>{c.message}</strong>
                    </div>
                    <small>{c.author} · {c.relativeDate}</small>
                    {c.refs && <div className="git-commit-refs">{c.refs}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
