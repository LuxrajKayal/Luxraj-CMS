import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation, useSearchParams, useOutletContext } from 'react-router';
import { ChevronDown, ChevronRight, Code2, FileCode2, Files, Folder, FolderOpen, GitBranch, GitGraph, Maximize, Minimize2, Moon, PanelLeft, Pencil, RefreshCw, Save, Search, Settings, Sun, X, Lock, Diff } from 'lucide-react';
import { UniversalFilePicker } from '../file-manager/UniversalFilePicker';
import { listStorage, openDraftById, openStorageFile, saveOpenedDraft, saveRepositoryTemp, tempPath, reopenTemp, tempStorageLocation, type OpenDocument, type StorageLocation } from '../file-manager/editorStorage';
import { draftFilesEvent, draftRequest, readDraftText } from './draftFiles';
import { workspaceError, workspaceRequest, type TreeEntry } from './api';
import { useEditBuffers } from './EditBuffers';
import { EditorThemeContext } from './EditorTheme';
import { EditorSourceControl, RepositoryScopeFields } from './EditorSourceControl';
import { HistoryDiff, HistoryPanel, type HistoryFile } from './HistoryPanel';
import { DraftDiff } from './SourceControlPage';
import { SubmittedDraftEditor, submissionTarget } from '../people/SubmissionPublishPage';
import { displayLocation, hasEditorChange, nameOf, sameStorage, withinRoot, type EditorDocument, type PendingEditorCommit, type WorkspaceRoot } from './editorSession';
import type { EditorCommitResult } from '../../../supabase/functions/_shared/editor-publication';
import type { RepositoryScope } from '../file-manager/editorStorage';
import type { WorkspaceContext } from './WorkspaceLayout';
import '../website-controls/website-controls.css';
import './code-editor.css';

const MonacoSource = lazy(() => import('./MonacoViews').then(module => ({ default: module.MonacoSource })));
const MonacoDiff = lazy(() => import('./MonacoViews').then(module => ({ default: module.MonacoDiff })));
const activities = [
  { id: 'files', name: 'Explorer', icon: Files },
  { id: 'search', name: 'Search', icon: Search },
  { id: 'changes', name: 'Source Control', icon: GitBranch },
  { id: 'graph', name: 'Commit Graph', icon: GitGraph },
] as const;
type Activity = typeof activities[number]['id'];
type Compare = { kind: 'working'; id: string } | { kind: 'external'; id: string; original: string; proposed: string; label: string } |
  { kind: 'history'; scope: RepositoryScope; file: HistoryFile } | { kind: 'legacy'; scope: RepositoryScope; path: string };
type Popup = { kind: 'file' | 'folder' } | { kind: 'save'; id: string };
function language(path: string) {
  return /\.html?$/i.test(path) ? 'HTML' : /\.css$/i.test(path) ? 'CSS' :
    /\.(js|mjs|cjs)$/i.test(path) ? 'JavaScript' : /\.jsonc?$/i.test(path) ? 'JSON' :
    /\.(md|markdown)$/i.test(path) ? 'Markdown' : /\.(ts|tsx)$/i.test(path) ? 'TypeScript' : 'Plain text';
}
const locationKey = (location: StorageLocation) => JSON.stringify(location.provider === 'repository' ?
  [location.provider, location.scope.repositoryId, location.scope.branch, location.path] : [location.provider, location.path]);
const sameLocation = (a: StorageLocation, b: StorageLocation) => sameStorage(a, b) && a.path.join('/') === b.path.join('/');
function rootName(root: WorkspaceRoot) {
  return root.location.path.at(-1) ?? (root.location.provider === 'repository' ? root.location.scope.repository.split('/').at(-1)! : 'Drafts');
}
type TreeProps = { location: StorageLocation; documents: EditorDocument[]; active: string | null; open(location: StorageLocation): void;
  onLoaded(location: StorageLocation, entries: TreeEntry[]): void; refresh: number };
function FileNode({ location, documents, active, open }: Pick<TreeProps, 'location' | 'documents' | 'active' | 'open'>) {
  const item = documents.find(item => sameLocation(displayLocation(item.document), location) || sameLocation(item.document.location, location));
  const name = location.path.at(-1) ?? '';
  return <button type="button" className="ide-file-row" title={location.path.join('/')} aria-current={item?.document.id === active ? 'true' : undefined} onClick={() => open(location)}>
    <FileCode2 size={15} className={'ide-file-icon ide-language-' + language(name).toLowerCase().replace(' ', '-')}/>
    <span className="ide-file-name">{name}</span>
    {item && hasEditorChange(item) && <span className="ide-dirty-mark">{item.current !== item.document.source ? '●' : 'M'}</span>}
  </button>;
}
function FolderNode({ location, documents, active, open, onLoaded, refresh, root = false }: TreeProps & { root?: boolean }) {
  const [expanded, setExpanded] = useState(root);
  const [entries, setEntries] = useState<TreeEntry[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const key = locationKey(location);
  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    setError('');
    listStorage(location, controller.signal).then(result => {
      if (!controller.signal.aborted) { setEntries(result.entries); onLoaded(location, result.entries); }
    }).catch(error => { if (!controller.signal.aborted) setError(workspaceError(error)); });
    return () => controller.abort();
    // key captures the stable provider/scope/path; tree state stays mounted on sidebar changes.
  }, [key, expanded, refresh, attempt, onLoaded]);
  return <>
    <button type="button" className="ide-folder-row" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}
      {expanded ? <FolderOpen size={15} className="ide-folder-icon"/> : <Folder size={15} className="ide-folder-icon"/>}
      <span className="ide-file-name">{location.path.at(-1) ?? (location.provider === 'repository' ? location.scope.repository.split('/').at(-1) : 'Drafts')}</span>
    </button>
    {expanded && <>
      {error && <p role="alert">{error} <button type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
      {!entries && !error && <p className="ide-muted" role="status">Loading files…</p>}
      {entries && <ul className="source-tree ide-tree">{entries.map(entry => {
        const child = { ...location, path: [...location.path, entry.name] };
        return <li key={entry.name}>{entry.kind === 'folder' ? <FolderNode {...{ location: child, documents, active, open, onLoaded, refresh }}/>
          : <FileNode {...{ location: child, documents, active, open }}/>}</li>;
      })}</ul>}
    </>}
  </>;
}

export function CodeEditorPage(_props: { independent?: boolean } = {}) {
  const { unified: session, setUnified, buffers, remove, recoveryError, editing, positions } = useEditBuffers();
  const context = useOutletContext<WorkspaceContext | null>();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const submission = submissionTarget(params);
  const [showSubmission, setShowSubmission] = useState(!!submission);
  const [submissionName, setSubmissionName] = useState('');
  const [popup, setPopup] = useState<Popup | null>(null);
  const [compare, setCompare] = useState<Compare | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [search, setSearch] = useState('');
  const [loaded, setLoaded] = useState<Record<string, StorageLocation[]>>({});
  const [sidebarWidth, setSidebarWidth] = useState(244);
  const [warning, setWarning] = useState<{ id: string; generation: string; text: string } | null>(null);
  const dismissed = useRef('');
  const menu = useRef<HTMLDetailsElement>(null);
  const latest = useRef(session);
  latest.current = session;
  const legacyBuffers = useRef(buffers);
  legacyBuffers.current = buffers;
  const legacyEditing = useRef(editing);
  legacyEditing.current = editing;
  const legacyPositions = useRef(positions);
  legacyPositions.current = positions;
  const routeHandled = useRef('');
  const openSequence = useRef(0);
  const active = session.documents.find(item => item.document.id === session.active);
  const currentDocument = active?.document;
  const count = session.documents.filter(hasEditorChange).length;
  const switchActivity = (activity: Activity) => setUnified(old => ({ ...old, activity, focus: false, sidebar: old.activity === activity ? !old.sidebar : true }));
  const updateDoc = useCallback((id: string, change: (item: EditorDocument) => EditorDocument) =>
    setUnified(old => ({ ...old, documents: old.documents.map(item => item.document.id === id ? change(item) : item) })), [setUnified]);
  const onLoaded = useCallback((location: StorageLocation, entries: TreeEntry[]) => {
    setLoaded(old => ({ ...old, [locationKey(location)]: entries.filter(item => item.kind === 'file').map(item => ({ ...location, path: [...location.path, item.name] })) }));
  }, []);

  function acceptDocument(doc: OpenDocument, selection: StorageLocation, seq: number, force = false) {
    if (seq !== openSequence.current) return;
    const previous = latest.current.documents.find(value => value.document.id === doc.id);
    if (previous && doc.provider === 'repository' && doc.temp &&
      (!previous.document || previous.document.provider !== 'repository' || previous.document.temp?.generation !== doc.temp.generation ||
        previous.document.temp?.storage !== doc.temp.storage)) {
      if ((previous.current !== previous.document.source || hasEditorChange(previous)) &&
        !window.confirm('Replace the open editing buffer with the selected saved editing file?')) return;
      force = true;
    }
    const legacyKey = doc.provider === 'repository' ? JSON.stringify([doc.location.scope.repositoryId, doc.location.scope.branch, doc.location.path.join('/')]) : doc.id;
    const legacy = legacyBuffers.current[legacyKey];
    const validLegacy = doc.provider === 'repository' && !doc.temp ? legacy?.commit === doc.version.commit : doc.provider === 'draft' && legacy?.baseline?.entry.generation === doc.draft.entry.generation;
    const item: EditorDocument = { document: doc, current: validLegacy && legacy ? legacy.source : doc.source,
      comparisonBase: doc.provider === 'repository' ? doc.version.source : doc.source, readOnly: !legacyEditing.current[legacyKey],
      position: legacyPositions.current[legacyKey] };
    setUnified(old => {
      const exists = old.documents.some(value => value.document.id === doc.id);
      const selected = seq === openSequence.current;
      return { ...old, documents: exists ? force ? old.documents.map(value => value.document.id === doc.id ? item : value) : old.documents : [...old.documents, item],
        ...(selected ? { active: doc.id, root: withinRoot(old.root, selection) ? old.root : { location: selection, kind: 'file' },
          activity: 'files', sidebar: true, ...(doc.provider === 'repository' ? { graphScope: doc.location.scope } : {}) } : {}) };
    });
    if (validLegacy && legacy) remove(legacyKey, legacy);
    if (seq === openSequence.current) { setShowSubmission(false); setCompare(null); }
  }
  async function openFile(selection: StorageLocation) {
    const seq = ++openSequence.current;
    setError('');
    const found = latest.current.documents.find(item => sameLocation(displayLocation(item.document), selection) || sameLocation(item.document.location, selection));
    if (found) {
      setUnified(old => ({ ...old, active: found.document.id, activity: 'files', sidebar: true, root: withinRoot(old.root, selection) ? old.root : { location: selection, kind: 'file' } }));
      setCompare(null); setShowSubmission(false); return;
    }
    const doc = await openStorageFile(selection);
    acceptDocument(doc, selection, seq);
  }
  async function openFolder(selection: StorageLocation) {
    const seq = ++openSequence.current;
    await listStorage(selection);
    if (seq !== openSequence.current) return;
    setLoaded({});
    setUnified(old => ({ ...old, root: { location: selection, kind: 'folder' }, activity: 'files', sidebar: true,
      ...(selection.provider === 'repository' ? { graphScope: selection.scope } : {}) }));
  }
  async function openDraft(id: string) {
    const seq = ++openSequence.current;
    const doc = await openDraftById(id);
    acceptDocument(doc, displayLocation(doc), seq);
  }
  function safeOpen(selection: StorageLocation) { void openFile(selection).catch(error => setError(workspaceError(error))); }
  function selectDocument(id: string) {
    setUnified(old => ({ ...old, active: id }));
    setCompare(null); setShowSubmission(false);
  }
  function closeDocument(item: EditorDocument) {
    if (item.current !== item.document.source && !window.confirm('Discard unsaved changes to ' + nameOf(item) + '?')) return;
    setUnified(old => {
      const remaining = old.documents.filter(value => value.document.id !== item.document.id);
      return { ...old, documents: remaining, active: old.active === item.document.id ? remaining.at(-1)?.document.id ?? null : old.active };
    });
    if (compare && 'id' in compare && compare.id === item.document.id) setCompare(null);
  }
  function closeSubmission() {
    setShowSubmission(false);
    setParams(old => { const next = new URLSearchParams(old); next.delete('submission'); next.delete('file'); return next; }, { replace: true });
  }
  function toggleTheme() {
    const theme = latest.current.theme === 'dark' ? 'light' : 'dark';
    setUnified(old => ({ ...old, theme }));
    try { localStorage.setItem('luxraj-editor-theme', theme); } catch { /* optional display preference */ }
  }
  function choosePopup(kind: 'file' | 'folder' | 'save') {
    if (menu.current) menu.current.open = false;
    if (kind === 'save') {
      if (latest.current.active) setPopup({ kind: 'save', id: latest.current.active });
    } else setPopup({ kind });
  }
  useEffect(() => {
    if (submission) { setShowSubmission(true); setCompare(null); setSubmissionName(''); }
  }, [submission?.submission, submission?.file]);
  useEffect(() => {
    // Existing deep links stay valid, but they all enter this same workbench.
    const target = location.state?.editorTarget as { repositoryId: number; branch: string; path: string; review?: boolean; folder?: boolean } | undefined;
    const draft = params.get('draft'), folder = params.get('folder');
    const explicitRepository = params.get('source') === 'repository';
    const key = JSON.stringify([location.key, draft, folder, explicitRepository, target]);
    if (routeHandled.current === key || submission) return;
    routeHandled.current = key;
    let cancelled = false;
    async function run() {
      if (draft) { await openDraft(draft); return; }
      if (folder) {
        const result = await draftRequest({ action: 'fs_list', directory: folder });
        if (!cancelled) await openFolder({ provider: 'draft', path: result.ancestors.map(item => item.name) });
        return;
      }
      if (!target && !explicitRepository) return;
      const workspace = context?.workspace.selection ? context.workspace : await workspaceRequest({ action: 'load' });
      if (cancelled) return;
      const id = target?.repositoryId ?? workspace.selection?.repositoryId;
      const branch = target?.branch ?? workspace.selection?.branch;
      const repository = workspace.repositories.find(item => item.id === id);
      if (!repository || !branch) { setPopup({ kind: 'folder' }); return; }
      const scope = { repositoryId: repository.id, repository: repository.name, branch };
      if (target?.review) { setCompare({ kind: 'legacy', scope, path: target.path }); setUnified(old => ({ ...old, graphScope: scope })); }
      else if (target?.folder) await openFolder({ provider: 'repository', scope, path: target.path ? target.path.split('/') : [] });
      else if (target?.path) await openFile({ provider: 'repository', scope, path: target.path.split('/') });
      else await openFolder({ provider: 'repository', scope, path: [] });
    }
    void run().catch(error => { if (!cancelled) setError(workspaceError(error)); });
    return () => { cancelled = true; ++openSequence.current; };
  }, [location.key, params.toString(), context?.workspace.selection?.repositoryId, context?.workspace.selection?.branch]);
  useEffect(() => {
    let chord = 0;
    function keydown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || popup) return;
      const key = event.key.toLowerCase();
      if (key === 'k') { chord = Date.now(); event.preventDefault(); return; }
      if (key === 'o') { event.preventDefault(); choosePopup(Date.now() - chord < 1800 ? 'folder' : 'file'); chord = 0; }
      if (key === 's') { event.preventDefault(); choosePopup('save'); }
    }
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  }, [popup]);
  useEffect(() => {
    setWarning(null);
    const document = currentDocument;
    const id = document?.provider === 'draft' ? document.draft.entry.id : document?.temp?.id;
    const generation = document?.provider === 'draft' ? document.draft.entry.generation : document?.temp?.generation;
    if (!document || !id || !generation) return;
    let controller: AbortController | undefined;
    function check() {
      if (window.document.hidden) return;
      controller?.abort();
      const request = new AbortController(); controller = request;
      const stat = document?.provider === 'repository' && document.temp?.storage === 'repository' ? reopenTemp(document.temp, request.signal).then(doc => doc.temp?.generation ?? '') : draftRequest({ action: 'fs_stat', id: id! }, request.signal).then(result => result.entry.generation ?? '');
      stat.then(next => {
        if (!request.signal.aborted && next !== generation && dismissed.current !== id + ':' + next) {
          setWarning({ id: document!.id, generation: next, text: 'This saved file was modified elsewhere. Your editing buffer is unchanged.' });
        }
      }).catch(error => {
        if (!request.signal.aborted && error instanceof Error && error.message === 'draft_missing') setWarning({ id: document!.id, generation: 'missing', text: 'The saved file was removed elsewhere. Your editing buffer is unchanged.' });
      });
    }
    const interval = window.setInterval(check, 8000);
    window.addEventListener('focus', check); window.addEventListener(draftFilesEvent, check);
    window.document.addEventListener('visibilitychange', check);
    check();
    return () => { controller?.abort(); window.clearInterval(interval); window.removeEventListener('focus', check); window.removeEventListener(draftFilesEvent, check); window.document.removeEventListener('visibilitychange', check); };
  }, [currentDocument?.id, currentDocument?.provider === 'draft' ? currentDocument.draft.entry.generation : currentDocument?.temp?.generation]);

  async function saveDocument(item: EditorDocument, selection: StorageLocation) {
    setError(''); setNotice('');
    const doc = item.document;
    if (doc.provider === 'draft' && selection.provider !== 'draft') throw new Error('Select the original draft location.');
    const expected = doc.provider === 'repository' ? tempPath(doc) : doc.location.path;
    if (expected.join('/') !== selection.path.join('/')) throw new Error('Select the original save location.');
    const updated = doc.provider === 'repository' ? await saveRepositoryTemp(doc, item.current, selection.provider) : await saveOpenedDraft(doc, item.current);
    updateDoc(doc.id, old => ({ ...old, document: updated, current: old.current === item.current ? updated.source : old.current }));
    setNotice(doc.provider === 'repository' ? 'Editing file saved in .temp. The repository is unchanged.' : 'Draft saved.');
    setRefresh(value => value + 1); setPopup(null); setWarning(null);
  }
  async function inspectExternal() {
    if (!active) return;
    const doc = active.document;
    const id = doc.provider === 'draft' ? doc.draft.entry.id : doc.temp?.id;
    if (!id) return;
    try {
      const latest = doc.provider === 'repository' && doc.temp ? await reopenTemp(doc.temp) : await openDraftById(id);
      setCompare({ kind: 'external', id: doc.id, original: doc.source, proposed: latest.source, label: 'Opened saved version ↔ latest saved version' });
    } catch (error) { setError(workspaceError(error)); }
  }
  async function inspectLegacy() {
    if (!active || active.document.provider !== 'draft') return;
    try {
      const legacy = await draftRequest({ action: 'fs_read', id: active.document.draft.entry.id, version: 'legacy' });
      setCompare({ kind: 'external', id: active.document.id, original: readDraftText(legacy).source, proposed: active.document.source, label: 'Legacy ↔ Origin' });
    } catch (error) { setError(workspaceError(error)); }
  }
  async function reload() {
    if (!active || busy) return;
    if (active.current !== active.document.source && !window.confirm('Discard unsaved edits and reload this file?')) return;
    setBusy(true); setError('');
    try {
      const doc = active.document;
      const reopened = doc.provider === 'draft' ? await openDraftById(doc.draft.entry.id) :
        doc.temp ? await reopenTemp(doc.temp) : await openStorageFile(doc.location);
      updateDoc(doc.id, old => ({ ...old, document: reopened, current: reopened.source, comparisonBase: reopened.provider === 'repository' ? reopened.version.source : reopened.source }));
      setCompare(null); setWarning(null);
    } catch (error) { setError(workspaceError(error)); }
    finally { setBusy(false); }
  }
  const onCommitted = (result: EditorCommitResult, pending: PendingEditorCommit) => {
    setUnified(old => ({ ...old, documents: old.documents.map(item => {
      const snapshot = pending.snapshots.find(value => value.id === item.document.id);
      if (!snapshot) return item;
      const doc = item.document;
      if (doc.provider === 'draft') return { ...item, comparisonBase: snapshot.source };
      const reviewed = pending.ticket.review.files.find(file => file.path === snapshot.path);
      if (doc.temp && (reviewed?.source.kind !== 'repository' || reviewed.source.temp?.generation !== doc.temp.generation || result.retainedTemps?.includes(snapshot.path))) return item;
      return { ...item, comparisonBase: snapshot.source, document: { ...doc, temp: undefined,
        source: snapshot.source, version: { source: snapshot.source, commit: result.sha, blob: snapshot.blob } } };
    }) }));
    setCompare(null); setRefresh(value => value + 1); setHistoryVersion(value => value + 1);
    setNotice('Repository synchronized.' + (result.retainedTemps?.length ? ' Newer saved editing files remain in .temp.' : ''));
  };
  const popupDoc = popup?.kind === 'save' ? session.documents.find(item => item.document.id === popup.id) : undefined;
  const savePath = popupDoc ? popupDoc.document.provider === 'repository' ? tempPath(popupDoc.document) : popupDoc.document.location.path : null;
  const searchFiles = Object.values(loaded).flat().filter(file => file.path.join('/').toLowerCase().includes(search.trim().toLowerCase()));
  const distinctSearch = [...new Map(searchFiles.map(file => [locationKey(file), file])).values()];
  const currentDiff = compare?.kind === 'working' ? session.documents.find(item => item.document.id === compare.id) : null;
  const statusPosition = active?.position?.selection;
  const revealLocation = active ? displayLocation(active.document) : null;
  const revealUrl = revealLocation?.provider === 'repository' ? '/file-manager/repository?' + new URLSearchParams({ repositoryId: String(revealLocation.scope.repositoryId), branch: revealLocation.scope.branch, path: revealLocation.path.slice(0,-1).join('/'), reveal: revealLocation.path.join('/') }).toString() : active?.document.provider === 'draft' ? '/file-manager?' + new URLSearchParams({ ...(active.document.draft.entry.parentId ? { folder: active.document.draft.entry.parentId } : {}), reveal: active.document.draft.entry.id }).toString() : active?.document.provider === 'repository' && active.document.temp && !active.document.temp.storage ? '/file-manager?' + new URLSearchParams({ reveal: active.document.temp.id }).toString() : null;
  const sidebarStyle = { '--editor-sidebar-width': sidebarWidth + 'px' } as CSSProperties;

  return <EditorThemeContext.Provider value={session.theme}>
    <div className="workspace module-stack ide-workbench unified-editor" data-theme={session.theme} style={sidebarStyle}>
      <header className="ide-titlebar">
        <Code2 size={17} aria-hidden="true"/>
        <details className="ide-menu" ref={menu}><summary>File</summary><div className="ide-menu-list">
          <button type="button" onClick={() => choosePopup('file')}>Open File… <kbd>Ctrl+O</kbd></button>
          <button type="button" onClick={() => choosePopup('folder')}>Open Folder… <kbd>Ctrl+K Ctrl+O</kbd></button>
          <button type="button" disabled={!active || showSubmission} onClick={() => choosePopup('save')}>Save <kbd>Ctrl+S</kbd></button>
        </div></details>
        <span className="ide-spacer"/><h1>Code Editor</h1><span className="ide-spacer"/>
        <button type="button" aria-label={session.theme === 'dark' ? 'Light theme' : 'Dark theme'} title="Toggle editor theme" onClick={toggleTheme}>
          {session.theme === 'dark' ? <Sun size={17}/> : <Moon size={17}/>}
        </button>
        <button type="button" aria-label="Toggle editor sidebar" aria-expanded={session.sidebar && !session.focus}
          onClick={() => setUnified(old => ({ ...old, sidebar: old.focus ? true : !old.sidebar, focus: false }))}><PanelLeft size={17}/></button>
        <button type="button" aria-pressed={session.focus} onClick={() => setUnified(old => ({ ...old, focus: !old.focus }))}>
          {session.focus ? <Minimize2 size={16}/> : <Maximize size={16}/>} {session.focus ? 'Exit focus' : 'Focus'}
        </button>
      </header>
      {recoveryError && <div className="ide-alert" role="alert">Browser recovery storage is full or unavailable. Save editing files before leaving.</div>}
      {error && <div className="ide-alert"><span role="alert">{error}</span><button type="button" onClick={() => setError('')} aria-label="Dismiss error"><X size={14}/></button></div>}
      {warning && <div className="ide-alert"><span role="alert">{warning.text}</span><button type="button" onClick={() => void inspectExternal()}>Inspect Changes</button>
        <button type="button" onClick={() => { dismissed.current = (currentDocument?.provider === 'draft' ? currentDocument.draft.entry.id : currentDocument?.temp?.id) + ':' + warning.generation; setWarning(null); }}>Dismiss</button></div>}
      <div className={'editor-panes ide-panes' + (session.focus ? ' ide-focus' : '')}>
        <nav className="ide-activity" aria-label="Editor activity">
          {activities.map(({ id, name, icon: Icon }) => <button key={id} type="button" title={name} aria-label={name === 'Source Control' ? 'Source Control activity' : name === 'Commit Graph' ? 'Commit Graph activity' : name === 'Explorer' ? 'File explorer' : 'Search files'}
            aria-pressed={session.sidebar && !session.focus && session.activity === id} onClick={() => switchActivity(id)}>
            <Icon size={22}/>{id === 'changes' && count > 0 && <span className="ide-activity-count">{count}</span>}
          </button>)}
          <span className="ide-spacer"/><Link to="/settings" title="CMS settings" aria-label="CMS settings"><Settings size={21}/></Link>
        </nav>
        <aside className="ide-primary-sidebar" aria-label="Editor primary sidebar" hidden={!session.sidebar || session.focus}>
          <header className="ide-primary-heading"><span>{activities.find(item => item.id === session.activity)?.name}</span>
            <span><button type="button" aria-label="Refresh editor workspace" onClick={() => { setRefresh(value => value + 1); setHistoryVersion(value => value + 1); }}><RefreshCw size={14}/></button>
              <button type="button" aria-label="Collapse editor sidebar" onClick={() => setUnified(old => ({ ...old, sidebar: false }))}><X size={14}/></button></span>
          </header>
          <div className="ide-primary-body">
            <div hidden={session.activity !== 'files'}>
              <div className="ide-section-heading">OPEN EDITORS</div>
              {submission && <button type="button" className="ide-open-row" aria-current={showSubmission ? 'true' : undefined} onClick={() => { setShowSubmission(true); setCompare(null); }}><FileCode2 size={15}/>{submissionName || 'Submitted file'}</button>}
              {session.documents.map(item => <button type="button" className="ide-open-row" key={item.document.id} aria-current={!showSubmission && item.document.id === session.active ? 'true' : undefined} onClick={() => selectDocument(item.document.id)}>
                <FileCode2 size={15} className="ide-file-icon"/><span>{nameOf(item)}</span>{item.current !== item.document.source && <span className="ide-dirty-mark">●</span>}
              </button>)}
              {session.root && <><div className="ide-section-heading">{rootName(session.root).toUpperCase()}</div>
                <ul className="source-tree ide-tree"><li>{session.root.kind === 'folder' ?
                  <FolderNode key={locationKey(session.root.location)} location={session.root.location} documents={session.documents} active={session.active} open={safeOpen} onLoaded={onLoaded} refresh={refresh} root/> :
                  <FileNode location={session.root.location} documents={session.documents} active={session.active} open={safeOpen}/>}</li></ul></>}
              {!session.root && <p className="ide-muted">No folder opened.</p>}
            </div>
            <div hidden={session.activity !== 'search'} className="ide-search">
              <input type="search" aria-label="Find loaded files" placeholder="Find file by name or path" value={search} onChange={event => setSearch(event.target.value)}/>
              <p className="ide-muted">Searches files in opened and expanded folders.</p>
              <ul className="source-tree ide-tree">{distinctSearch.map(file => <li key={locationKey(file)}><FileNode location={file} documents={session.documents} active={session.active} open={safeOpen}/></li>)}</ul>
            </div>
            <div hidden={session.activity !== 'changes'}>
              <EditorSourceControl documents={session.documents} root={session.root} theme={session.theme} enabled={session.activity === 'changes'}
                pending={session.pending} onPending={pending => setUnified(old => ({ ...old, pending }))}
                onDiff={item => { selectDocument(item.document.id); setCompare({ kind: 'working', id: item.document.id }); }} onCommitted={onCommitted}/>
            </div>
            <div hidden={session.activity !== 'graph'}>
              <RepositoryScopeFields value={session.graphScope} enabled={session.activity === 'graph'} onChange={graphScope => setUnified(old => ({ ...old, graphScope }))}/>
              {session.activity === 'graph' && session.graphScope && <HistoryPanel key={JSON.stringify(session.graphScope)} {...session.graphScope} explicitScope version={historyVersion}
                openFile={file => { setShowSubmission(false); setCompare({ kind: 'history', scope: session.graphScope!, file }); }}/>}
            </div>
          </div>
        </aside>
        <button type="button" className="ide-sidebar-resizer" aria-label="Resize editor sidebar" hidden={!session.sidebar || session.focus}
          onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setSidebarWidth(value => Math.min(420, Math.max(160, value + (event.key === 'ArrowLeft' ? -12 : 12)))); } }}
          onPointerDown={event => { const target = event.currentTarget; target.setPointerCapture(event.pointerId); }}
          onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) { const rect = event.currentTarget.parentElement!.getBoundingClientRect(); setSidebarWidth(Math.min(420, Math.max(160, event.clientX - rect.left - 44))); } }}
          onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}/>
        <section className="editor-center" aria-label="Editor workspace">
          <div className="ide-tabs" role="tablist" aria-label="Open documents">
            {submission && <div className={'ide-tab' + (showSubmission && !compare ? ' active' : '')}>
              <button role="tab" aria-selected={showSubmission && !compare} onClick={() => { setShowSubmission(true); setCompare(null); }}>{submissionName || 'Submitted file'}</button>
              <button type="button" aria-label="Close submitted file" onClick={closeSubmission}><X size={13}/></button></div>}
            {session.documents.map(item => <div className={'ide-tab' + (!compare && !showSubmission && session.active === item.document.id ? ' active' : '')} key={item.document.id}>
              <button role="tab" aria-selected={!compare && !showSubmission && session.active === item.document.id} onClick={() => selectDocument(item.document.id)} title={item.document.location.path.join('/')}>
                <FileCode2 size={14} className={'ide-file-icon ide-language-' + language(nameOf(item)).toLowerCase().replace(' ', '-')}/>{nameOf(item)}{item.current !== item.document.source ? ' ●' : ''}
              </button><button type="button" aria-label={'Close ' + nameOf(item)} onClick={() => closeDocument(item)}><X size={13}/></button>
            </div>)}
            {compare && <div className="ide-tab active"><button role="tab" aria-selected="true">Diff viewer</button><button type="button" aria-label="Close comparison" onClick={() => setCompare(null)}><X size={13}/></button></div>}
          </div>
          {active && !compare && !showSubmission && <div className="ide-document-path">
            <span className="ide-path-name">{currentDocument?.provider === 'repository' ? currentDocument.location.scope.repository + ' / ' + currentDocument.location.scope.branch + ' / ' : 'Drafts / '}{currentDocument?.location.path.join('/')}</span>
            <span className="ide-spacer"/>
            {revealUrl && <Link to={revealUrl} title="Reveal in File Manager" aria-label="Reveal in File Manager"><FolderOpen size={15}/></Link>}
            {currentDocument?.provider === 'repository' && currentDocument.temp && <span className="ide-muted">.temp</span>}
            <button type="button" onClick={() => updateDoc(active.document.id, old => ({ ...old, readOnly: !old.readOnly }))} title={active.readOnly ? 'Enable editing' : 'Read-only mode'} aria-label={active.readOnly ? 'Enable editing' : 'Read-only mode'}>{active.readOnly ? <Lock size={15}/> : <Pencil size={15}/>}</button>
            <button type="button" aria-label="Save" title="Save" onClick={() => choosePopup('save')}><Save size={15}/></button>
            <button type="button" aria-label="Reload file" title="Reload file" disabled={busy} onClick={() => void reload()}><RefreshCw size={15}/></button>
            <button type="button" aria-label="View changes" title="View changes" onClick={() => setCompare({ kind: 'working', id: active.document.id })}><Diff size={15}/></button>
            {currentDocument?.provider === 'draft' && currentDocument.draft.entry.legacy && <button type="button" onClick={() => void inspectLegacy()}>Legacy</button>}
          </div>}
          <div className="ide-document-stack">
            {submission && <div className="editor-document" hidden={!showSubmission || !!compare}>
              <SubmittedDraftEditor {...submission} independent onClose={closeSubmission} onName={setSubmissionName}
                onSaved={() => { setNotice('Task-linked draft saved. Publish it through the existing task review workflow.'); setRefresh(value => value + 1); }}/>
            </div>}
            {session.documents.map(item => <div className="editor-document" key={item.document.id} hidden={!!compare || showSubmission || session.active !== item.document.id}>
              <Suspense fallback={<p role="status">Loading editor…</p>}><MonacoSource path={item.document.location.path.join('/')} source={item.current} readOnly={item.readOnly}
                initialPosition={item.position} onPositionChange={position => updateDoc(item.document.id, old => ({ ...old, position }))}
                onChange={current => updateDoc(item.document.id, old => ({ ...old, current }))}/></Suspense>
            </div>)}
            {!active && !compare && !showSubmission && <div className="ide-empty"><Code2 size={64} strokeWidth={1}/><h2>Luxraj Code Editor</h2><p>Open a file or folder to start editing.</p>
              <button type="button" onClick={() => choosePopup('file')}>Open File…</button><button type="button" onClick={() => choosePopup('folder')}>Open Folder…</button></div>}
            {compare?.kind === 'working' && currentDiff && <div className="editor-document"><div className="editor-file-toolbar">Original ↔ Modified · {nameOf(currentDiff)} <button type="button" onClick={() => setCompare(null)}>Return to editor</button></div>
              <Suspense fallback={<p>Loading diff…</p>}><MonacoDiff path={nameOf(currentDiff)} original={currentDiff.comparisonBase} proposed={currentDiff.current}/></Suspense></div>}
            {compare?.kind === 'external' && <div className="editor-document"><div className="editor-file-toolbar">{compare.label} <button type="button" onClick={() => setCompare(null)}>Return to editor</button></div>
              <Suspense fallback={<p>Loading diff…</p>}><MonacoDiff path={active ? nameOf(active) : 'file.txt'} original={compare.original} proposed={compare.proposed}/></Suspense></div>}
            {compare?.kind === 'history' && <HistoryDiff key={JSON.stringify(compare.file)} {...compare.scope} explicitScope file={compare.file} onBack={() => setCompare(null)}/>}
            {compare?.kind === 'legacy' && <DraftDiff repositoryId={compare.scope.repositoryId} branch={compare.scope.branch} file={compare.path} onBack={() => setCompare(null)}/>}
          </div>
        </section>
      </div>
      <footer className="ide-statusbar" aria-label="Editor status">
        <span><GitBranch size={13}/>{currentDocument?.provider === 'repository' ? currentDocument.location.scope.branch : currentDocument?.provider === 'draft' ? 'Drafts' : 'Workspace ready'}</span>
        <span>{count} changes</span>{notice && <span role="status">{notice}</span>}<span className="ide-spacer"/>
        {active && !compare && <><span>Ln {statusPosition?.endLineNumber ?? 1}, Col {statusPosition?.endColumn ?? 1}</span>
          <span>{currentDocument?.provider === 'draft' ? readDraftText(currentDocument.draft).encoding.toUpperCase() : 'UTF-8'}</span><span>{language(nameOf(active))}</span><span>{active.readOnly ? 'Read-only' : 'Editing enabled'}</span></>}
        {compare && <span>Comparison</span>}
      </footer>
      {popup && popup.kind !== 'save' && <UniversalFilePicker mode={popup.kind} theme={session.theme}
        initial={session.root ? { ...session.root.location, path: session.root.kind === 'file' ? session.root.location.path.slice(0, -1) : session.root.location.path } : undefined}
        onCancel={() => setPopup(null)} onPick={async selection => { if (popup.kind === 'file') await openFile(selection); else await openFolder(selection); setPopup(null); }}/>}
      {popup?.kind === 'save' && popupDoc && savePath && <UniversalFilePicker mode="save" theme={session.theme}
        draftOnly={popupDoc.document.provider === 'draft'} editingTemp={popupDoc.document.provider === 'repository'}
        initial={popupDoc.document.provider === 'repository' && popupDoc.document.temp ? { ...tempStorageLocation(popupDoc.document.temp), path: savePath.slice(0,-1) } : { provider: 'draft', path: savePath.slice(0, -1) }} name={savePath.at(-1)} fixedPath={savePath}
        onCancel={() => setPopup(null)} onPick={selection => saveDocument(popupDoc, selection)}/>}
    </div>
  </EditorThemeContext.Provider>;
}
