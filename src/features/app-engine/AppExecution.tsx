import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { NativeApp, NativeDraft, NativeScope } from '../../../supabase/functions/_shared/native-app-contracts';
import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { maxFileBytes } from '../../../supabase/functions/_shared/workspace-contracts';
import { useEditBuffers } from '../workspace/EditBuffers';
import { workspaceError, workspaceRequest } from '../workspace/api';
import { AppTopbar, useUnsavedApp } from './PreviewChrome';
import { NativePicker } from './NativePicker';
import { acceptsType, appLogs, appendAppLog, nativeRequest, packFile, preferenceKey, readPreference, unpackFile,
  writePreference, type AppPreferences } from './native-client';
import { startNativeApp } from './native-runtime';

type Destination = { scope: NativeScope; path: string };
type Output = { id: string; name: string; blob: Blob; destination?: Destination; status?: string };
const deniedAccess = (failure: unknown) => failure instanceof Error && ['assignment_revoked', 'member_forbidden'].includes(failure.message);
const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
const bufferKey = (repositoryId: number, branch: string, path: string) => JSON.stringify([repositoryId, branch, path]);

function DraftPicker({ drafts, multiple, busy, error, pick, back, close }: {
  drafts: NativeDraft[]; multiple: boolean; busy: boolean; error: string;
  pick(drafts: NativeDraft[]): void; back(): void; close(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (typeof element.showModal === 'function') element.showModal();
    else element.setAttribute('open', '');
    return () => { if (typeof element.close === 'function' && element.open) element.close(); };
  }, []);
  return <dialog className="app-engine-dialog people-confirm" ref={dialog} aria-label="Choose a draft"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <h2>Choose a draft</h2>
    {error && <p role="alert">{error}</p>}
    <div className="app-engine-draft-list">
      {drafts.map(draft => <label key={draft.id}>
        <input type={multiple ? 'checkbox' : 'radio'} disabled={busy} name="app-engine-draft" checked={selected.includes(draft.id)}
          onChange={() => setSelected(current => multiple ? current.includes(draft.id)
            ? current.filter(id => id !== draft.id) : [...current, draft.id] : [draft.id])} /> {draft.path ?? draft.name}
      </label>)}
      {!drafts.length && <p>{busy ? 'Loading drafts…' : 'No eligible drafts available.'}</p>}
    </div>
    <div className="app-engine-actions">
      <button type="button" disabled={busy} onClick={back}>Browse repository</button>
      <button type="button" disabled={busy} onClick={close}>Cancel</button>
      <button type="button" className="app-engine-primary" disabled={busy || !selected.length}
        onClick={() => pick(drafts.filter(draft => selected.includes(draft.id)))}>Open</button>
    </div>
  </dialog>;
}

export function AppExecution({ app, back, member, userId, revoke }: {
  app: NativeApp; back: string; member: boolean; userId: string; revoke(id: string): void;
}) {
  const { buffers } = useEditBuffers();
  const currentBuffers = useRef(buffers);
  currentBuffers.current = buffers;
  const prefsKey = preferenceKey(userId, app.id);
  const [preferences, setPreferences] = useState(() => readPreference<AppPreferences>(prefsKey, {}));
  const [pendingInput, setPendingInput] = useState<HTMLInputElement>();
  const [draftScope, setDraftScope] = useState<{ scope?: NativeScope }>();
  const [drafts, setDrafts] = useState<NativeDraft[]>([]);
  const [outputId, setOutputId] = useState<string>();
  const [outputs, setOutputs] = useState<Output[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [inputError, setInputError] = useState('');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [capturing, setCapturing] = useState(0);
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [messages, setMessages] = useState(() => appLogs(userId, app.id));
  const anchor = useRef<HTMLDivElement>(null);
  const active = useRef<AbortSignal>(null);
  const denied = useCallback(() => revoke(app.id), [app.id, revoke]);
  const current = useRef(preferences);
  current.current = preferences;
  const onDenied = useRef(denied);
  onDenied.current = denied;
  const log = useCallback((message: string) => setMessages(appendAppLog(userId, app.id, message)), [app.id, userId]);
  const input = preferences.input ?? 'local';
  const output = preferences.output ?? 'local';
  const expanded = preferences.expanded ?? false;
  const mode = { member, appId: app.id };
  const destination = outputs.find(file => file.id === outputId);
  const captured = outputs.filter(item => item.status !== 'saved');
  useUnsavedApp(dirty || captured.length > 0 || capturing > 0 || saving, 'Leave this app and discard unsaved output?');
  useEffect(() => { writePreference(prefsKey, preferences); }, [preferences, prefsKey]);

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    active.current = signal;
    let runtime: ReturnType<typeof startNativeApp> | undefined;
    void nativeRequest({ action: 'native_open', appId: app.id, member }, signal).then(async bundle => {
      if (signal.aborted || !anchor.current) return;
      const host = document.createElement('div');
      host.className = 'app-engine-native-host';
      anchor.current.append(host);
      runtime = startNativeApp(host, bundle, {
        storageKey: userId,
        open(element) {
          if (current.current.input !== 'repository') return false;
          setPendingInput(element); setInputError(''); return true;
        },
        capture(read, name) {
          if (current.current.output !== 'draft') return false;
          setCapturing(count => count + 1);
          void read().then(blob => {
            if (signal.aborted) return;
            if (!filePath([name]) || blob.size > maxFileBytes) throw new Error('invalid_file_upload');
            setOutputs(items => [...items, { id: crypto.randomUUID(), blob, name }]);
            setStatus(''); setError('');
            log('Generated output ready to save as a draft.');
          }).catch(failure => {
            if (!signal.aborted) { setError(workspaceError(failure)); log('Could not capture output.'); }
          }).finally(() => { if (!signal.aborted) setCapturing(count => count - 1); });
          return true;
        },
        dirty: setDirty,
        log,
      });
      await runtime.initialize();
    }).catch(failure => {
      if (signal.aborted) return;
      if (member && deniedAccess(failure)) { onDenied.current(); return; }
      runtime?.dispose(); runtime = undefined;
      setError(workspaceError(failure)); log('Application startup failed.');
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => { request.abort(); runtime?.dispose(); };
    // A scope or metadata change must not replace an already running document.
  }, [app.id, log, member]);

  function closeInput() { setPendingInput(undefined); setDraftScope(undefined); setInputError(''); }
  async function deliver(read: (signal: AbortSignal) => Promise<File[]>, scope?: NativeScope, paths?: string[]) {
    const signal = active.current;
    if (!signal || signal.aborted || !pendingInput || reading) return;
    setReading(true); setError(''); setInputError('');
    try {
      const files = await read(signal);
      if (signal.aborted) return;
      if (!pendingInput.multiple && files.length !== 1) throw new Error('Select one file.');
      const transfer = new DataTransfer();
      files.forEach(file => transfer.items.add(file));
      pendingInput.files = transfer.files;
      pendingInput.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      pendingInput.dispatchEvent(new Event('change', { bubbles: true }));
      if (scope && paths) setPreferences(value => ({ ...value, scope, paths, folder: parentOf(paths.at(-1) ?? '') }));
      log('Opened ' + files.length + (files.length === 1 ? ' file.' : ' files.'));
      closeInput();
    } catch (failure) {
      if (signal.aborted) return;
      if (member && deniedAccess(failure)) { denied(); return; }
      setInputError(workspaceError(failure)); log('File selection failed.');
    } finally { if (!signal.aborted) setReading(false); }
  }
  async function readRepository(paths: string[], scope: NativeScope) {
    await deliver(async signal => {
      const { commit } = await nativeRequest({ action: 'native_tree', ...mode, ...scope, path: '' }, signal);
      const files: File[] = [];
      for (const path of paths) {
        const payload = await nativeRequest({ action: 'native_read', ...mode, ...scope, path, commit }, signal);
        const file = await unpackFile(path.split('/').at(-1)!, payload);
        if (!acceptsType(file.name, pendingInput?.accept ?? '', file.type)) throw new Error('Select files of the requested type.');
        files.push(file);
      }
      return files;
    }, scope, paths);
  }
  async function browseDrafts(scope?: NativeScope) {
    const signal = active.current;
    if (!signal || signal.aborted) return;
    setDraftScope({ scope }); setDrafts([]); setReading(true); setInputError('');
    try {
      const result = await nativeRequest({ action: 'native_drafts', ...mode, ...scope }, signal);
      if (!signal.aborted) setDrafts(result.drafts.filter(draft => acceptsType(draft.name, pendingInput?.accept ?? '')));
    } catch (failure) {
      if (signal.aborted) return;
      if (member && deniedAccess(failure)) denied();
      else setInputError(workspaceError(failure));
    } finally { if (!signal.aborted) setReading(false); }
  }
  async function readDrafts(selected: NativeDraft[]) {
    await deliver(async signal => {
      const files: File[] = [];
      for (const draft of selected) files.push(await unpackFile(draft.name,
        await nativeRequest({ action: 'native_draft', ...mode, ...draftScope?.scope, draft }, signal)));
      return files;
    });
  }
  async function stageRepository(item: Output, signal: AbortSignal) {
    const { scope, path } = item.destination!;
    const current = await workspaceRequest({ action: 'load' }, signal);
    if (current.selection?.repositoryId !== scope.repositoryId || current.selection.branch !== scope.branch) {
      await workspaceRequest({ action: 'select', ...scope }, signal);
    }
    const segments = path.split('/');
    const { commit } = await workspaceRequest({ action: 'file_manager_tree', ...scope, path: segments.slice(0, -1) }, signal);
    const { original, commit: inspectedCommit } = await workspaceRequest({ action: 'file_inspect', ...scope, path: segments, commit }, signal);
    const file = await packFile(item.id, item.name, item.blob);
    if (currentBuffers.current[bufferKey(scope.repositoryId, scope.branch, path)]) {
      throw new Error('Save or discard the unsaved Code Editor buffer for this path before staging.');
    }
    await workspaceRequest({ action: 'file_save', ...scope, path: segments, commit: inspectedCommit,
      originalBlob: original?.blob ?? null, contents: file.contents, size: file.size, sha256: file.sha256, mime: file.mime }, signal);
  }
  async function saveDrafts() {
    const signal = active.current;
    if (!signal || signal.aborted || saving) return;
    const targets = captured.map(item => item.destination && JSON.stringify([item.destination.scope.repositoryId,
      item.destination.scope.branch, item.destination.path.normalize('NFC').toLowerCase()]));
    if (!member && (captured.some(item => !item.destination || !filePath(item.destination.path.split('/'))) ||
        new Set(targets).size !== targets.length)) {
      setError('Choose a different repository destination for each output.'); return;
    }
    setSaving(true); setError(''); setStatus('');
    let saved = 0;
    for (const item of captured) {
      if (signal.aborted) return;
      let result = 'saved';
      try {
        if (member) await nativeRequest({ action: 'native_member_save', member: true, appId: app.id,
          file: await packFile(item.id, item.name, item.blob) }, signal);
        else await stageRepository(item, signal);
        saved++;
      } catch (failure) {
        if (member && deniedAccess(failure)) { denied(); return; }
        result = workspaceError(failure);
      }
      if (!signal.aborted) setOutputs(items => items.map(file => file.id === item.id ? { ...file, status: result } : file));
    }
    if (signal.aborted) return;
    setSaving(false);
    if (saved) { setStatus(saved + (saved === 1 ? ' draft saved.' : ' drafts saved.')); log('Draft output saved.'); }
    if (saved < captured.length) log('One or more drafts could not be saved.');
  }

  return <div className="app-engine-execution">
    <AppTopbar title={'Execute App · ' + app.name} back={back} />
    <div className={'app-engine-run-area' + (expanded ? ' is-expanded' : '')}>
      <div className="app-engine-viewport">
        <div className="app-engine-native" ref={anchor} />
        {loading && <p className="app-engine-body" role="status">Loading application…</p>}
        {status && <p className="app-engine-status" role="status">{status}</p>}
        {error && <p role="alert" className="app-engine-error">{error}</p>}
        {!!outputs.length && <section className="app-engine-panel app-engine-output" aria-label="Generated outputs">
          <h2>Generated outputs</h2>
          <ul className="app-engine-file-list">
            {outputs.map(item => <li key={item.id}>
              <span>{item.name}{item.status && <small role={item.status === 'saved' ? 'status' : 'alert'}> · {item.status}</small>}</span>
              {!member && item.status !== 'saved' && <button type="button" disabled={saving} onClick={() => setOutputId(item.id)}>
                {item.destination?.path || 'Choose destination'}</button>}
              {item.status !== 'saved' && <button type="button" disabled={saving} className="app-engine-icon-button"
                aria-label={'Discard ' + item.name} onClick={() => setOutputs(items => items.filter(file => file.id !== item.id))}><X size={17} /></button>}
            </li>)}
          </ul>
          <button type="button" className="app-engine-primary" disabled={saving || !captured.length} onClick={() => void saveDrafts()}>
            {saving ? 'Saving…' : 'Save Drafts'}</button>
        </section>}
      </div>
      <aside className="app-engine-file-controls" aria-label="File Controls">
        <div className="app-engine-file-heading">
          <button type="button" className="app-engine-icon-button" aria-expanded={expanded} aria-controls="app-engine-file-modes"
            aria-label={expanded ? 'Collapse file controls' : 'Expand file controls'} onClick={() => setPreferences(value => ({ ...value, expanded: !expanded }))}>
            {expanded ? <ChevronRight size={20} /> : <ChevronLeft size={20} />}
          </button>
          {expanded && <h2>File Controls</h2>}
        </div>
        <div id="app-engine-file-modes" hidden={!expanded}>
          <fieldset><legend>Input</legend>
            <label><input type="radio" name="app-engine-input" checked={input === 'local'} onChange={() => setPreferences(value => ({ ...value, input: 'local' }))} /> Select from Local</label>
            <label><input type="radio" name="app-engine-input" checked={input === 'repository'} onChange={() => setPreferences(value => ({ ...value, input: 'repository' }))} /> Select from Repository</label>
          </fieldset>
          <fieldset><legend>Output</legend>
            <label><input type="radio" name="app-engine-output" checked={output === 'local'} onChange={() => setPreferences(value => ({ ...value, output: 'local' }))} /> Save Locally</label>
            <label><input type="radio" name="app-engine-output" checked={output === 'draft'} onChange={() => setPreferences(value => ({ ...value, output: 'draft' }))} /> Save as Draft</label>
          </fieldset>
        </div>
      </aside>
    </div>
    <details className="app-engine-log">
      <summary>Execution Log <small>(Local)</small></summary>
      <ol aria-label="Execution log entries">{messages.map((entry, index) =>
        <li key={entry.time + ':' + index}><time dateTime={new Date(entry.time).toISOString()}>{new Date(entry.time).toLocaleString()}</time> · {entry.message}</li>)}</ol>
    </details>
    {pendingInput && !draftScope && <NativePicker {...mode} label="Open repository file" multiple={pendingInput.multiple}
      accept={pendingInput.accept} initial={preferences.scope} initialPath={preferences.folder} paths={preferences.paths}
      busy={reading} requestError={inputError} onPick={readRepository} onCancel={closeInput} onDraft={browseDrafts} onDenied={denied} />}
    {pendingInput && draftScope && <DraftPicker drafts={drafts} multiple={pendingInput.multiple} busy={reading} error={inputError}
      close={closeInput} back={() => { setInputError(''); setDraftScope(undefined); }} pick={readDrafts} />}
    {destination && <NativePicker label="Choose draft destination" initial={destination.destination?.scope ?? preferences.outputScope}
      destination={destination.destination?.path ?? (preferences.destination ? preferences.destination + '/' + destination.name : destination.name)}
      onCancel={() => setOutputId(undefined)} onPick={([path], scope) => {
        setOutputs(items => items.map(file => file.id === destination.id ? { ...file, destination: { path, scope }, status: undefined } : file));
        setPreferences(value => ({ ...value, outputScope: scope, destination: parentOf(path) }));
        setOutputId(undefined); setError('');
      }} />}
  </div>;
}
