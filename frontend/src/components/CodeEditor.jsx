import React, { useEffect, useRef, useCallback } from 'react';

export function getEditorMode(filename) {
  const ext = (filename || '').split('.').pop().toLowerCase();
  const map = {
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    ts: 'text/typescript',
    tsx: 'text/typescript',
    json: 'application/json',
    py: 'python',
    cpp: 'text/x-c++src',
    cc: 'text/x-c++src',
    cxx: 'text/x-c++src',
    c: 'text/x-csrc',
    h: 'text/x-c++src',
    hpp: 'text/x-c++src',
    java: 'text/x-java',
    css: 'css',
    html: 'htmlmixed',
    htm: 'htmlmixed',
    md: 'markdown',
    xml: 'xml',
    go: 'text/x-go',
    rs: 'rust'
  };
  return map[ext] || 'null';
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function CodeEditor({
  value,
  onChange,
  filename,
  fileId,
  readOnly = false,
  onSave,
  onRun,
  onMetaChange,
  onCursorActivity,
  remoteUsers = [],
  showCursorLabels = false,
  followCursor = false
}) {
  const textareaRef = useRef(null);
  const cmRef = useRef(null);
  const isUpdatingRef = useRef(false);
  const markersRef = useRef(new Map()); // userId -> { bookmark, selectionMark, el }
  const callbacksRef = useRef({});

  useEffect(() => {
    callbacksRef.current = { filename, onChange, onSave, onRun, onMetaChange, onCursorActivity };
  }, [filename, onChange, onSave, onRun, onMetaChange, onCursorActivity]);

  // Initialize CodeMirror
  useEffect(() => {
    if (!textareaRef.current || !window.CodeMirror) return;

    const cm = window.CodeMirror.fromTextArea(textareaRef.current, {
      mode: getEditorMode(filename),
      lineNumbers: true,
      lineNumberFormatter: (line) => String(line).padStart(2, '0'),
      lineWrapping: false,
      readOnly: readOnly ? 'nocursor' : false,
      tabSize: 2,
      indentUnit: 2,
      indentWithTabs: false,
      matchBrackets: true,
      autoCloseBrackets: true,
      styleActiveLine: true,
      viewportMargin: 20,
      extraKeys: {
        'Ctrl-S': () => callbacksRef.current.onSave?.(),
        'Cmd-S': () => callbacksRef.current.onSave?.(),
        'Ctrl-Enter': () => callbacksRef.current.onRun?.(),
        'Cmd-Enter': () => callbacksRef.current.onRun?.()
      }
    });

    cmRef.current = cm;
    cm.setSize('100%', '100%');

    // Attach autocomplete
    const autocomplete = window.RotSacAutocomplete?.attach(cm, () => callbacksRef.current.filename || '');

    // Cursor Activity Listener (tracks position & selection)
    cm.on('cursorActivity', () => {
      if (isUpdatingRef.current) return;
      const cursor = cm.getCursor();
      const selection = cm.somethingSelected() ? {
        from: cm.getCursor('from'),
        to: cm.getCursor('to')
      } : null;
      callbacksRef.current.onCursorActivity?.({ cursor, selection });
    });

    cm.on('change', (instance, changeObj) => {
      if (isUpdatingRef.current) return;
      const text = cm.getValue();
      callbacksRef.current.onChange?.(text, changeObj);

      const lines = Math.max(1, text.split('\n').length);
      callbacksRef.current.onMetaChange?.({
        lines,
        characters: text.length
      });
    });

    return () => {
      autocomplete?.destroy();
      // Clear markers before destroying
      for (const marker of markersRef.current.values()) {
        try { marker.bookmark?.clear(); } catch {}
        try { marker.selectionMark?.clear(); } catch {}
      }
      markersRef.current.clear();
      cm.toTextArea();
      cmRef.current = null;
    };
  }, []);

  // Sync mode and autocomplete when filename changes
  useEffect(() => {
    const cm = cmRef.current;
    if (!cm) return;
    const mode = getEditorMode(filename);
    cm.setOption('mode', mode);
  }, [filename]);

  // Sync readOnly
  useEffect(() => {
    const cm = cmRef.current;
    if (!cm) return;
    cm.setOption('readOnly', readOnly ? 'nocursor' : false);
  }, [readOnly]);

  // Sync content when value changes externally (e.g. collaborator edited, file switched, or restored)
  useEffect(() => {
    const cm = cmRef.current;
    if (!cm) return;
    if (cm.getValue() !== (value ?? '')) {
      isUpdatingRef.current = true;
      const cursor = cm.getCursor();
      cm.setValue(value ?? '');
      try {
        cm.setCursor(cursor);
      } catch {
        cm.setCursor({ line: 0, ch: 0 });
      }
      isUpdatingRef.current = false;

      const lines = Math.max(1, (value ?? '').split('\n').length);
      onMetaChange?.({
        lines,
        characters: (value ?? '').length
      });
    }
  }, [value, onMetaChange]);

  // Real-time Remote Cursors & Selection Markers
  useEffect(() => {
    const cm = cmRef.current;
    if (!cm) return;

    const activeUserIds = new Set();
    const relevantUsers = (remoteUsers || []).filter(u =>
      (fileId && u.fileId === fileId) || (!fileId && filename && u.filename === filename)
    );

    const docLineCount = cm.lineCount();

    for (const rUser of relevantUsers) {
      if (!rUser.userId) continue;
      activeUserIds.add(rUser.userId);

      const oldMarker = markersRef.current.get(rUser.userId);
      const cursor = rUser.cursor;

      if (!cursor) {
        if (oldMarker) {
          try { oldMarker.bookmark?.clear(); } catch {}
          try { oldMarker.selectionMark?.clear(); } catch {}
          markersRef.current.delete(rUser.userId);
        }
        continue;
      }

      // Safe bounds clamping
      const safeLine = Math.min(Math.max(0, cursor.line || 0), docLineCount - 1);
      const lineLen = cm.getLine(safeLine)?.length || 0;
      const safeCh = Math.min(Math.max(0, cursor.ch || 0), lineLen);
      const pos = { line: safeLine, ch: safeCh };

      // Clear previous bookmark/selection
      if (oldMarker) {
        try { oldMarker.bookmark?.clear(); } catch {}
        try { oldMarker.selectionMark?.clear(); } catch {}
      }

      const cursorEl = document.createElement('span');
      cursorEl.className = 'remote-caret-container';
      const colorHex = rUser.color?.hex || '#3b82f6';
      const colorBg = rUser.color?.bg || 'rgba(59, 130, 246, 0.2)';
      const name = rUser.userName || rUser.memberId || 'Collaborator';

      cursorEl.title = name;
      cursorEl.innerHTML = `
        <span class="remote-caret-bar" style="background-color: ${colorHex};"></span>
        ${showCursorLabels ? `<span class="remote-caret-flag" style="background-color: ${colorHex};" title="${escapeHtml(name)} (${pos.line + 1}:${pos.ch + 1})">
          ${rUser.isTyping ? '<span class="remote-caret-typing">✎</span> ' : ''}${escapeHtml(name)}
        </span>` : ''}
      `;

      let bookmark = null;
      try {
        bookmark = cm.setBookmark(pos, { widget: cursorEl, insertLeft: true });
      } catch {}

      // Text selection highlight
      let selectionMark = null;
      if (rUser.selection && rUser.selection.from && rUser.selection.to) {
        const from = {
          line: Math.min(Math.max(0, rUser.selection.from.line || 0), docLineCount - 1),
          ch: Math.max(0, rUser.selection.from.ch || 0)
        };
        const to = {
          line: Math.min(Math.max(0, rUser.selection.to.line || 0), docLineCount - 1),
          ch: Math.max(0, rUser.selection.to.ch || 0)
        };

        if (from.line !== to.line || from.ch !== to.ch) {
          try {
            selectionMark = cm.markText(from, to, {
              className: 'remote-selection',
              css: `background-color: ${colorBg}; border-bottom: 1.5px solid ${colorHex};`
            });
          } catch {}
        }
      }

      if (followCursor) cm.scrollIntoView(pos, 32);
      markersRef.current.set(rUser.userId, { bookmark, selectionMark, el: cursorEl });
    }

    // Clean up markers for users who left or switched to another file
    for (const [uid, marker] of markersRef.current.entries()) {
      if (!activeUserIds.has(uid)) {
        try { marker.bookmark?.clear(); } catch {}
        try { marker.selectionMark?.clear(); } catch {}
        markersRef.current.delete(uid);
      }
    }
  }, [remoteUsers, fileId, filename, followCursor, showCursorLabels]);

  return (
    <div
      className="react-codemirror-wrapper"
      style={{
        width: '100%',
        height: '100%',
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        background: '#121212'
      }}
    >
      <textarea ref={textareaRef} defaultValue={value} />
    </div>
  );
}
