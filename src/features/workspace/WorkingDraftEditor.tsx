import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { DraftFile } from '../../../supabase/functions/_shared/draft-filesystem';
import { decodeBytes } from '../../../supabase/functions/_shared/file-bytes';
import { draftText, draftTextBytes, supportsDraftText } from '../../../supabase/functions/_shared/draft-text';
import { ModulePanel, ModuleTopbar } from '../../shared/ui/ModuleChrome';
import { workspaceError, workspaceRequest } from './api';
import { DocumentHeader } from './DocumentHeader';
import { DraftDirectoryPicker, DraftExplorer } from './DraftExplorer';
import { DraftCommitControls, PendingDraftCommits } from './DraftCommit';
import { DraftStaging, StageSelection } from './DraftStaging';
import { draftFilesEvent, draftRequest, downloadDraft, packDraft } from './draftFiles';
import { useEditBuffers } from './EditBuffers';
import { SubmittedDraftEditor, submissionTarget } from '../people/SubmissionPublishPage';
import './code-editor.css';

const MonacoSource = lazy(() => import('./MonacoViews').then(module => ({ default: module.MonacoSource })));
const MonacoDiff = lazy(() => import('./MonacoViews').then(module => ({ default: module.MonacoDiff })));

function asText(draft: DraftFile) {
  return supportsDraftText(draft.entry.name, draft.file.mime) ? draftText(decodeBytes(draft.file.contents)) : null;
}

export function WorkingDraftEditor({ id, onClose, onMissing, onCopied }: {
  id: string; onClose?(): void; onMissing?(): void; onCopied?(id: string): void;
}) {
  const { buffers, put, remove, positions, putPosition, editing, setEditing } = useEditBuffers();
  const navigate = useNavigate();
  const key = 'draft:' + id;
  const buffer = buffers[key];
  const [opened, setOpened] = useState<DraftFile | null>(null);
  const [changed, setChanged] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [inspection, setInspection] = useState<DraftFile | null>(null);
  const [missing, setMissing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [merged, setMerged] = useState(false);
  const [reload, setReload] = useState(0);
  const baseline = buffer?.baseline ?? opened;
  const generation = baseline?.entry.generation ?? null;
  const text = baseline ? asText(baseline) : null;
  const name = opened?.entry.name ?? baseline?.entry.name ?? '';
  const readOnly = !editing[key];

  function readFailure(error: unknown) {
    if (error instanceof Error && error.message === 'draft_missing') setMissing(true);
    setError(workspaceError(error));
  }
  useEffect(() => {
    const controller = new AbortController();
    draftRequest({ action: 'fs_read', id }, controller.signal).then(result => {
      if (!controller.signal.aborted) { setOpened(result); setMissing(false); }
    }).catch(error => { if (!controller.signal.aborted) readFailure(error); });
    return () => controller.abort();
  }, [id, reload]);

  useEffect(() => {
    if (!generation || busy) return;
    const controller = new AbortController();
    let checking = false;
    async function check() {
      if (checking || document.visibilityState === 'hidden') return;
      checking = true;
      try {
        const result = await draftRequest({ action: 'fs_stat', id }, controller.signal);
        if (!controller.signal.aborted) setChanged(result.entry.generation === generation ? null : result.entry.generation);
      } catch (error) {
        if (!controller.signal.aborted && error instanceof Error && error.message === 'draft_missing') setMissing(true);
      } finally { checking = false; }
    }
    void check();
    const timer = window.setInterval(check, 8000);
    window.addEventListener('focus', check);
    window.addEventListener(draftFilesEvent, check);
    document.addEventListener('visibilitychange', check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener(draftFilesEvent, check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [generation, id, busy]);

  async function save(copyTo?: string | null) {
    if (!baseline || !text || !buffer) return;
    setBusy(true);
    setError('');
    try {
      const file = await packDraft(draftTextBytes(buffer.source, text), baseline.file.mime);
      if (copyTo !== undefined) {
        const result = await draftRequest({ action: 'fs_create', directory: copyTo, name, file });
        remove(key, buffer);
        setPicking(false);
        if (onCopied) onCopied(result.entry.id);
        else void navigate('/code-editor?draft=' + result.entry.id);
      } else {
        if (!baseline.editToken) throw new Error('draft_baseline_invalid');
        const result = await draftRequest({ action: 'fs_save', id, file, baseline: baseline.file, editToken: baseline.editToken });
        setOpened(result);
        remove(key, buffer);
        setChanged(null);
        setInspection(null);
        setSaved(true);
        setMerged(result.file.contents !== file.contents);
      }
    } catch (error) { readFailure(error); }
    finally { setBusy(false); }
  }
  function reopen() {
    if (buffer && !window.confirm('Discard unsaved edits and reopen the current Origin?')) return;
    remove(key);
    setError('');
    setChanged(null);
    setInspection(null);
    setOpened(null);
    setReload(value => value + 1);
  }
  async function inspect() {
    try { setInspection(await draftRequest({ action: 'fs_read', id })); }
    catch (error) { readFailure(error); }
  }
  if (!baseline) return <>
    {error ? <p role="alert">{error}</p> : <p role="status">Loading draft…</p>}
    {missing && onMissing && <button type="button" onClick={onMissing}>Open original repository file</button>}
  </>;
  const externalText = inspection ? asText(inspection) : null;
  return <>
    <DocumentHeader filename={name} dirty={!!buffer} readOnly={readOnly} busy={busy} canEdit={!!text}
      canSave={!!buffer && !missing} canReload={!missing} onToggle={() => setEditing(key, readOnly)}
      onSave={() => void save()} onReload={reopen} onClose={onClose} />
    <p className="ide-document-state" role="status">{busy ? 'Saving draft…' : buffer ? 'Unsaved changes' : saved ? 'Draft saved' : 'Draft Origin'}</p>
    {merged && !buffer && <p role="status">The saved draft includes changes from another session.</p>}
    {error && <p className="workspace-alert" role="alert">{error}</p>}
    {missing && <div className="workspace-actions">
      <p role="alert">This draft no longer exists.</p>
      {buffer && <button type="button" onClick={() => setPicking(true)}>Save as new draft</button>}
      {onMissing && <button type="button" onClick={onMissing}>Open original repository file</button>}
    </div>}
    {!!changed && dismissed !== changed && !missing && <div className="workspace-actions" role="status">
      The saved Origin changed in another session.
      <button type="button" onClick={() => setDismissed(changed)}>Dismiss</button>
      <button type="button" onClick={() => void inspect()}>Inspect Changes</button>
    </div>}
    {picking && <DraftDirectoryPicker cancel={() => setPicking(false)} choose={folder => void save(folder)} />}
    {inspection && <ModulePanel title="Saved Origin changes">
      <button type="button" onClick={() => setInspection(null)}>Close comparison</button>
      {text && externalText ? <Suspense fallback={<p role="status">Loading comparison…</p>}>
        <MonacoDiff path={name} original={text.source} proposed={externalText.source} />
      </Suspense> : <p>The saved file format has changed.</p>}
    </ModulePanel>}
    {text ? <Suspense fallback={<p role="status">Loading editor…</p>}>
      <MonacoSource path={name} source={buffer?.source ?? text.source} readOnly={readOnly || busy} onChange={source => {
        if (readOnly || busy) return;
        if (source === text.source) remove(key);
        else put(key, { source, baseline, commit: '', revision: null });
      }} initialPosition={positions[key]} onPositionChange={position => putPosition(key, position)} />
    </Suspense> : <div className="workspace-actions"><p>Open this file in File Manager to replace its contents.</p>
      <button type="button" onClick={() => downloadDraft(name, baseline.file)}>Download Origin</button></div>}
  </>;
}

export function RepositoryWorkingEditor({ repositoryId, branch, path, commit, onClose, onSaved }: {
  repositoryId: number; branch: string; path: string[]; commit: string; onClose(): void; onSaved?(): void;
}) {
  const { buffers, put, remove, positions, putPosition, editing, setEditing, draftLinks, linkDraft } = useEditBuffers();
  const filename = path.join('/');
  const key = JSON.stringify([repositoryId, branch, filename]);
  const buffer = buffers[key];
  const linked = draftLinks[key];
  const [source, setSource] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const readOnly = !editing[key];
  useEffect(() => {
    if (linked) return;
    const controller = new AbortController();
    workspaceRequest({ action: 'file', repositoryId, branch, path: filename.split('/'), commit }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setSource(result.source); })
      .catch(error => { if (!controller.signal.aborted) setError(workspaceError(error)); });
    return () => controller.abort();
  }, [linked, repositoryId, branch, filename, commit]);
  async function save(directory: string | null) {
    if (source === null || busy) return;
    setBusy(true);
    setError('');
    try {
      const file = await packDraft(new TextEncoder().encode(buffer?.source ?? source), 'text/plain');
      const result = await draftRequest({ action: 'fs_create', directory, name: path.at(-1)!, file });
      remove(key, buffer);
      linkDraft(key, result.entry.id);
      setEditing('draft:' + result.entry.id, !readOnly);
      setPicking(false);
      onSaved?.();
    } catch (error) { setError(workspaceError(error)); }
    finally { setBusy(false); }
  }
  if (linked) return <WorkingDraftEditor key={linked} id={linked} onClose={onClose}
    onMissing={() => linkDraft(key, null)} onCopied={id => linkDraft(key, id)} />;
  return <>
    <DocumentHeader filename={filename} dirty={!!buffer} readOnly={readOnly} busy={busy || picking} canSave={source !== null}
      canReload={!!buffer} onToggle={() => setEditing(key, readOnly)} onSave={() => setPicking(true)} onReload={() => {
        if (window.confirm('Discard unsaved edits and reopen the repository source?')) remove(key);
      }} onClose={onClose} />
    {error && <p role="alert">{error}</p>}
    {picking && <DraftDirectoryPicker cancel={() => setPicking(false)} choose={directory => void save(directory)} />}
    {source !== null ? <Suspense fallback={<p role="status">Loading editor…</p>}>
      <MonacoSource path={filename} source={buffer?.source ?? source} readOnly={readOnly || busy || picking}
        onChange={value => {
          if (readOnly || busy || picking) return;
          if (value === source) remove(key);
          else put(key, { source: value, commit, revision: null });
        }} initialPosition={positions[key]} onPositionChange={position => putPosition(key, position)} />
    </Suspense> : !error && <p role="status">Loading repository source…</p>}
  </>;
}

export function EditorDraftStaging() {
  const [directory, setDirectory] = useState<string | null>(null);
  const navigate = useNavigate();
  return <>
    <DraftExplorer directory={directory} onDirectory={setDirectory} actions={ids => <StageSelection ids={ids} />}
      openFile={entry => void navigate('/code-editor?draft=' + entry.id)} />
    <DraftStaging controls={files => <DraftCommitControls files={files} />} />
    <PendingDraftCommits />
  </>;
}

export function DraftCodeEditorPage() {
  const [search, setSearch] = useSearchParams();
  const [showStage, setShowStage] = useState(false);
  const { buffers, recoveryError } = useEditBuffers();
  const file = search.get('draft');
  const submitted = submissionTarget(search);
  const folder = search.get('folder');
  function select(key: string, value: string | null) {
    setSearch(current => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  }
  return <div className="module-stack workspace">
    <ModuleTopbar title="Code Editor">
      <Link to="/code-editor/repository">Repository</Link>
      <button type="button" aria-expanded={showStage} onClick={() => setShowStage(value => !value)}>Source Control</button>
    </ModuleTopbar>
    {recoveryError && <p role="alert">Browser recovery storage is unavailable. Save the current draft before closing this tab.</p>}
    {!!Object.keys(buffers).length && <p className="module-body">Unsaved files in this session: {Object.keys(buffers).length}.</p>}
    <div className="editor-panes">
      <DraftExplorer directory={folder} onDirectory={id => select('folder', id)} openFile={entry => select('draft', entry.id)}
        actions={ids => <StageSelection ids={ids} />} />
      {submitted ? <div className="editor-document"><SubmittedDraftEditor key={submitted.file} {...submitted} independent
        onClose={() => setSearch(folder ? { folder } : {})} onName={ignoreSubmittedName} onSaved={ignoreSubmittedName} /></div>
        : file && <div className="editor-document"><WorkingDraftEditor key={file} id={file} onClose={() => select('draft', null)} /></div>}
    </div>
    {showStage && <>
      <DraftStaging controls={files => <DraftCommitControls files={files} />} />
      <PendingDraftCommits />
    </>}
  </div>;
}
function ignoreSubmittedName() {}
