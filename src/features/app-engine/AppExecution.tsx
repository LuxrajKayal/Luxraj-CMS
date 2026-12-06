import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { NativeApp, NativeDraft, NativeScope } from '../../../supabase/functions/_shared/native-app-contracts';
import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { useEditBuffers } from '../workspace/EditBuffers';
import { workspaceError, workspaceRequest } from '../workspace/api';
import { AppTopbar, useRunningAppNavigation } from './PreviewChrome';
import { UniversalDraftExplorer } from './UniversalDraftExplorer';
import { readUniversalDraft } from './draft-transport';
import type { UniversalDraft } from '../../../supabase/functions/_shared/universal-drafts';
import { NativePicker } from './NativePicker';
import { acceptsType, appLogs, appendAppLog, nativeRequest, packFile, preferenceKey, readPreference, unpackFile,
  writePreference, type AppPreferences } from './native-client';
import { connectSandbox, outputBatch, type NativeFileRequest, type SandboxModes } from '../website-controls/bridge';
import { prepareAppDocument } from './app-package';

type Destination = { scope: NativeScope; path: string };
type Output = { id: string; name: string; path?: string; folderId?: string|null; blob: Blob; destination?: Destination; status?: string };
const deniedAccess = (failure: unknown) => failure instanceof Error && ['assignment_revoked', 'member_forbidden'].includes(failure.message);
const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
const bufferKey = (repositoryId: number, branch: string, path: string) => JSON.stringify([repositoryId, branch, path]);

// Re-create the Blob URL in the CMS origin, never navigate to a URL supplied by the frame.
function downloadLocal(output: unknown) {
  if (!output || typeof output !== 'object') throw new Error('Invalid local download.');
  const { name, data } = output as { name?: unknown; data?: unknown };
  if (typeof name !== 'string' || !filePath([name]) || !(data instanceof Blob)) {
    throw new Error('Local downloads require a valid filename and file contents.');
  }
  const url = URL.createObjectURL(data);
  const anchor = document.createElement('a');
  try {
    anchor.href = url;
    anchor.download = name;
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    // Give the browser time to consume the URL, including an asynchronous download prompt.
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
  return name;
}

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
  const [pendingInput, setPendingInput] = useState<NativeFileRequest>();
  const [directDraft,setDirectDraft]=useState(false);
  const [draftScope, setDraftScope] = useState<{ scope?: NativeScope }>();
  const [drafts, setDrafts] = useState<NativeDraft[]>([]);
  const [outputId, setOutputId] = useState<string>();
  const [bulkDestination, setBulkDestination] = useState(false);
  const [outputs, setOutputs] = useState<Output[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [inputError, setInputError] = useState('');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [messages, setMessages] = useState(() => appLogs(userId, app.id));
  const frame = useRef<HTMLIFrameElement>(null);
  const session = useRef<ReturnType<typeof connectSandbox>>(undefined);
  const pending = useRef<NativeFileRequest | undefined>(undefined);
  const modes = (): SandboxModes => ({ input: current.current.input ?? 'local', output: current.current.output ?? 'local' });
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
  const navigationGate = useRunningAppNavigation(dirty || captured.length > 0 || saving);
  useEffect(() => { writePreference(prefsKey, preferences); }, [preferences, prefsKey]);

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    active.current = signal;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    // Bound a runaway application's download requests; the browser retains its own permissions.
    const recentDownloads: number[] = [];
    void nativeRequest({ action: 'native_open', appId: app.id, member }, signal).then(bundle => {
      if (signal.aborted || !frame.current) return;
      const source = prepareAppDocument(bundle);
      timeout = setTimeout(() => {
        if (!signal.aborted) { setError('Application communication did not initialize.'); setLoading(false); }
      }, 15_000);
      session.current = connectSandbox(frame.current, source, modes(), message => {
        if (signal.aborted || !message || typeof message !== 'object') return;
        const data = message as Record<string, unknown>;
        if (data.type === 'app-loaded') { log('Application loaded.'); return; }
        if (data.type === 'app-log' && typeof data.message === 'string') { log(data.message); return; }
        if (data.type === 'app-dirty' && typeof data.value === 'boolean') { setDirty(data.value); return; }
        if (data.type === 'bridge-error') { setError(String(data.message)); log(String(data.message)); return; }
        if (data.type === 'native-pick' && modes().input !== 'local' && Number.isSafeInteger(data.id) && typeof data.multiple === 'boolean') {
          const next = { id: data.id as number, multiple: data.multiple, accept: typeof data.accept === 'string' ? data.accept : '', folder: data.folder===true };
          pending.current = next; setPendingInput(next); setDirectDraft(modes().input==='draft'); setDraftScope(undefined); setInputError(''); return;
        }
        if (data.type === 'pick' && modes().input !== 'local') {
          const next = { id: 0, multiple: true, accept: '' }; pending.current = next; setPendingInput(next); setDirectDraft(modes().input==='draft'); setDraftScope(undefined); setInputError(''); return;
        }
        if (data.type === 'local-download') {
          if (modes().output !== 'local') { log('Local download cancelled because output mode changed.'); return; }
          try {
            const now = Date.now();
            while (recentDownloads.length && now - recentDownloads[0] >= 60_000) recentDownloads.shift();
            if (recentDownloads.length >= 100) throw new Error('Local download safety limit reached (100 requests per minute). Try again shortly.');
            const name = downloadLocal(data.output);
            recentDownloads.push(now);
            setError(''); log('Local download requested: ' + name);
          } catch (failure) { const message = failure instanceof Error ? failure.message : String(failure); setError(message); log(message); }
          return;
        }
        if (modes().output !== 'draft' || (data.type !== 'download' && data.type !== 'outputs')) return;
        try {
          const batch = outputBatch(data.type === 'download' ? [data.output] : data.outputs, [], true);
          setOutputs(items => {
            const groups=new Map<string,string>();
            for(const item of items)if(item.status!=='saved'&&item.folderId&&item.path)groups.set(item.path.split('/')[0],item.folderId);
            const added=batch.map(item=>{
              const id=crypto.randomUUID(),path=item.path??item.name,root=path.split('/')[0];
              if(path.includes('/')&&!groups.has(root))groups.set(root,crypto.randomUUID());
              return {id,name:item.name,path,folderId:path.includes('/')?groups.get(root)!:null,blob:item.blob};
            });
            return [...items,...added];
          });
          setStatus(''); setError(''); log('Generated output ready to save as a draft.');
        } catch (failure) { const message = failure instanceof Error ? failure.message : String(failure); setError(message); log(message); }
      }, () => {
        clearTimeout(timeout); setLoading(false); setError(''); session.current?.send({ type: 'modes', ...modes() }); log('Application connected.');
      });
    }).catch(failure => {
      if (signal.aborted) return;
      if (member && deniedAccess(failure)) { onDenied.current(); return; }
      const message = failure instanceof Error ? failure.message : String(failure);
      setError(message); log('Application startup failed: ' + message); setLoading(false);
    });
    return () => {
      request.abort(); clearTimeout(timeout); session.current?.close(); session.current = undefined; pending.current = undefined;
      appendAppLog(userId, app.id, 'Application closed.');
    };
  }, [app.id, log, member]);

  useEffect(() => {
    session.current?.send({ type: 'modes', input, output });
    if (input === 'local' && pending.current) closeInput();
  }, [input, output]);

  function closeInput() {
    if (pending.current) session.current?.send({ type: 'native-cancel', id: pending.current.id });
    pending.current = undefined; setPendingInput(undefined); setDirectDraft(false); setDraftScope(undefined); setInputError('');
  }
  async function deliver(read: (signal: AbortSignal) => Promise<File[]>, scope?: NativeScope, paths?: string[]) {
    const signal = active.current;
    const request = pending.current;
    if (!signal || signal.aborted || !request || reading) return;
    setReading(true); setError(''); setInputError('');
    try {
      const files = await read(signal);
      if (signal.aborted || pending.current !== request || modes().input === 'local') return;
      if (!request.multiple && files.length !== 1) throw new Error('Select one file.');
      const relativePaths=files.map(file=>file.webkitRelativePath||'');
      if (request.id === 0) session.current?.send({ type: 'files', files, relativePaths });
      else session.current?.send({ type: 'native-files', id: request.id, files, relativePaths });
      pending.current = undefined;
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
  async function readUniversal(selected:UniversalDraft[]) {
    await deliver(async signal=>{const files:File[]=[];for(const d of selected)files.push(await readUniversalDraft(d,mode,signal));return files;});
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
    const targets=captured.filter(item=>item.destination).map(item=>JSON.stringify([item.destination!.scope.repositoryId,item.destination!.scope.branch,item.destination!.path.normalize('NFC').toLowerCase()]));
    const nested=captured.filter(item=>item.folderId).map(item=>item.folderId+':'+item.path);
    if((!member&&captured.some(item=>item.destination&&!filePath(item.destination.path.split('/'))))||
      new Set(targets).size!==targets.length||new Set(nested).size!==nested.length){
      setError('Duplicate or invalid output paths. Correct the generated output before saving.');return;
    }
    setSaving(true); setError(''); setStatus('');
    let saved = 0;
    for (const item of captured) {
      if (signal.aborted) return;
      let result = 'saved';
      try {
        if (member&&!item.folderId) await nativeRequest({ action: 'native_member_save', member: true, appId: app.id,
          file: await packFile(item.id,item.name,item.blob) },signal);
        else if(!member&&item.destination) await stageRepository(item,signal);
        else await nativeRequest({action:'native_workspace_save',...mode,file:{...await packFile(item.id,item.name,item.blob),path:item.path??item.name,folderId:item.folderId??null}},signal);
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
        <div className="app-engine-native"><iframe ref={frame} title={app.name} referrerPolicy="no-referrer" sandbox="allow-scripts allow-forms allow-downloads" /></div>
        {loading && <p className="app-engine-body" role="status">Loading application…</p>}
        {status && <p className="app-engine-status" role="status">{status}</p>}
        {error && <p role="alert" className="app-engine-error">{error}</p>}
        {!!outputs.length && <section className="app-engine-panel app-engine-output" aria-label="Generated outputs">
          <h2>Generated outputs</h2>
          {!member&&<p>Without an explicit repository destination, outputs are saved to My Drafts for later publication.</p>}
          {!member && captured.length > 1 && <button type="button" disabled={saving} onClick={() => setBulkDestination(true)}>
            Choose destination for all</button>}
          <ul className="app-engine-file-list">
            {outputs.map(item => <li key={item.id}>
              <span>{item.path??item.name}{item.status && <small role={item.status === 'saved' ? 'status' : 'alert'}> · {item.status}</small>}</span>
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
            <label><input type="radio" name="app-engine-input" checked={input === 'draft'} onChange={() => setPreferences(value => ({ ...value, input: 'draft' }))} /> Select from Draft</label>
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
    {pendingInput && directDraft && <UniversalDraftExplorer {...mode} userId={userId} label="Open Draft" multiple={pendingInput.multiple} folderOnly={pendingInput.folder} accept={pendingInput.accept}
      busy={reading} errorMessage={inputError} onPick={readUniversal} onCancel={closeInput} onTemplate={file=>deliver(async()=>[file])}
      onLegacy={!member?()=>setDirectDraft(false):undefined} onDenied={denied}/>}
    {pendingInput && !directDraft && !draftScope && <NativePicker {...mode} label="Open repository file" multiple={pendingInput.multiple}
      accept={pendingInput.accept} initial={preferences.scope} initialPath={preferences.folder} paths={preferences.paths}
      busy={reading} requestError={inputError} onPick={readRepository} onCancel={closeInput} onTemplate={file=>deliver(async()=>[file])} onDraft={browseDrafts} onDenied={denied} />}
    {pendingInput && !directDraft && draftScope && <DraftPicker drafts={drafts} multiple={pendingInput.multiple} busy={reading} error={inputError}
      close={closeInput} back={() => { setInputError(''); setDraftScope(undefined); }} pick={readDrafts} />}
    {bulkDestination && <NativePicker label="Choose destination for all outputs" folderOnly initial={preferences.outputScope}
      initialPath={preferences.destination} onCancel={() => setBulkDestination(false)} onPick={([folder], scope) => {
        setOutputs(items => items.map(file => file.status === 'saved' ? file : {
          ...file, destination: { scope, path: folder ? folder + '/' + (file.path??file.name) : (file.path??file.name) }, status: undefined,
        }));
        setPreferences(value => ({ ...value, outputScope: scope, destination: folder }));
        setBulkDestination(false); setError('');
      }} />}
    {destination && <NativePicker label="Choose draft destination" initial={destination.destination?.scope ?? preferences.outputScope}
      destination={destination.destination?.path ?? (preferences.destination ? preferences.destination + '/' + (destination.path??destination.name) : (destination.path??destination.name))}
      onCancel={() => setOutputId(undefined)} onPick={([path], scope) => {
        setOutputs(items => items.map(file => file.id === destination.id ? { ...file, destination: { path, scope }, status: undefined } : file));
        setPreferences(value => ({ ...value, outputScope: scope, destination: parentOf(path) }));
        setOutputId(undefined); setError('');
      }} />}
    {navigationGate}
  </div>;
}
