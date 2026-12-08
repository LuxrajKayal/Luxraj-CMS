import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { File, Folder } from 'lucide-react';
import type { DraftDeletePreview, DraftDirectory, DraftEntry, DraftFile } from '../../../supabase/functions/_shared/draft-filesystem';
import { decodeBytes } from '../../../supabase/functions/_shared/file-bytes';
import { draftText, supportsDraftText } from '../../../supabase/functions/_shared/draft-text';
import { ModulePanel, ModuleTopbar } from '../../shared/ui/ModuleChrome';
import { workspaceError } from './api';
import { downloadDraft, draftFilesEvent, draftRequest, importDraft } from './draftFiles';
import { DraftStaging, StageSelection } from './DraftStaging';
import { DraftCommitControls, PendingDraftCommits } from './DraftCommit';
import './draft-explorer.css';

function useDraftDirectory(directory: string | null) {
  const [data, setData] = useState<DraftDirectory | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const refresh = () => setVersion(value => value + 1);
    window.addEventListener(draftFilesEvent, refresh);
    return () => window.removeEventListener(draftFilesEvent, refresh);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setData(null);
    draftRequest({ action: 'fs_list', directory }, controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(error => {
      if (!controller.signal.aborted) setError(workspaceError(error));
    });
    return () => controller.abort();
  }, [directory, version]);
  return { data, error, refresh: () => setVersion(value => value + 1) };
}

function Breadcrumbs({ directory, ancestors, onOpen }: {
  directory: string | null; ancestors: DraftEntry[]; onOpen(value: string | null): void;
}) {
  return <nav aria-label="Draft location" className="draft-breadcrumbs">
    <button type="button" disabled={!directory} onClick={() => onOpen(null)}>Drafts</button>
    {ancestors.map(folder => <button key={folder.id} type="button" disabled={folder.id === directory}
      onClick={() => onOpen(folder.id)}>{folder.name}</button>)}
  </nav>;
}

export function DraftDirectoryPicker({ choose, cancel, label = 'Use this folder' }: {
  choose(directory: string | null): void; cancel(): void; label?: string;
}) {
  const [directory, setDirectory] = useState<string | null>(null);
  const { data, error } = useDraftDirectory(directory);
  return <ModulePanel title="Choose draft folder">
    <Breadcrumbs directory={directory} ancestors={data?.ancestors ?? []} onOpen={setDirectory} />
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading folders…</p>}
    <ul className="source-tree">{data?.entries.filter(entry => entry.kind === 'folder').map(folder =>
      <li key={folder.id}><button type="button" onClick={() => setDirectory(folder.id)}>{folder.name}</button></li>)}</ul>
    <div className="workspace-actions">
      <button type="button" onClick={() => choose(directory)} disabled={!data}>{label}</button>
      <button type="button" onClick={cancel}>Cancel</button>
    </div>
  </ModulePanel>;
}

export function DraftFilePicker({ choose, cancel, multiple = false, accept, busy = false, label = 'Open draft file' }: {
  choose(files: DraftEntry[]): void; cancel(): void; multiple?: boolean; accept?(name: string): boolean; busy?: boolean; label?: string;
}) {
  const [directory, setDirectory] = useState<string | null>(null);
  const [selection, setSelection] = useState<DraftEntry[]>([]);
  const { data, error } = useDraftDirectory(directory);
  return <ModulePanel title={label}>
    <Breadcrumbs directory={directory} ancestors={data?.ancestors ?? []} onOpen={setDirectory} />
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading draft files…</p>}
    <ul className="source-tree">{data?.entries.filter(entry => entry.kind === 'folder' || !accept || accept(entry.name)).map(entry =>
      <li key={entry.id}>{entry.kind === 'folder'
        ? <button type="button" onClick={() => setDirectory(entry.id)}>{entry.name}</button>
        : <label><input type="checkbox" disabled={busy} checked={selection.some(item => item.id === entry.id)}
          onChange={event => setSelection(current => event.target.checked ? multiple ? [...current, entry] : [entry]
            : current.filter(item => item.id !== entry.id))} /> {entry.name}</label>}</li>)}</ul>
    <div className="workspace-actions">
      <button type="button" onClick={() => choose(selection)} disabled={busy || !selection.length}>Open selected drafts</button>
      <button type="button" onClick={cancel} disabled={busy}>Cancel</button>
    </div>
  </ModulePanel>;
}

type Edit = { kind: 'folder' } | { kind: 'rename' | 'move'; entry: DraftEntry }
  | { kind: 'delete'; ids: string[]; preview: DraftDeletePreview } | { kind: 'restore'; entry: DraftEntry };

export function DraftExplorer({ directory, onDirectory, actions, openFile, query = '', highlight, onListing, openFolderLink }: {
  directory: string | null; onDirectory(value: string | null): void;
  actions?(selection: string[]): ReactNode;
  openFile?(entry: DraftEntry): void;
  query?: string; highlight?: string | null;
  onListing?(value: DraftDirectory | null): void;
  openFolderLink?: boolean;
}) {
  const { data, error, refresh } = useDraftDirectory(directory);
  useEffect(() => { onListing?.(data); }, [data, onListing]);
  const [selection, select] = useState<string[]>([]);
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [sort, setSort] = useState<'name' | 'recent' | 'size'>('name');
  const [descending, setDescending] = useState(false);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [rename, setRename] = useState('');
  const [preview, setPreview] = useState<{ doc: DraftFile; version: 'origin' | 'legacy' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const upload = useRef<HTMLInputElement>(null);
  const rows = [...(data?.entries ?? [])].filter(entry => entry.name.toLowerCase().includes(query.trim().toLowerCase())).sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'folder' ? -1 : 1;
    const order = sort === 'size' ? (left.size ?? 0) - (right.size ?? 0)
      : sort === 'recent' ? right.updatedAt.localeCompare(left.updatedAt)
      : left.name.localeCompare(right.name, undefined, { numeric: true });
    return (descending ? -order : order) || left.name.localeCompare(right.name);
  });
  const selectedHere = rows.filter(entry => selection.includes(entry.id));
  const single = selection.length === 1 ? selectedHere[0] : undefined;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    setFailure('');
    try { await action(); }
    catch (error) { setFailure(workspaceError(error)); }
    finally { setBusy(false); }
  }
  function show(entry: DraftEntry, version: 'origin' | 'legacy' = 'origin') {
    if (entry.kind === 'folder') onDirectory(entry.id);
    else if (version === 'origin' && openFile) openFile(entry);
    else void run(async () => setPreview({ doc: await draftRequest({ action: 'fs_read', id: entry.id, version }), version }));
  }
  function addFiles(files: FileList | File[]) {
    const items = Array.from(files);
    if (!items.length || busy || !data) return;
    void run(async () => {
      const failures: string[] = [];
      for (const file of items) {
        try { await importDraft(file, directory); }
        catch (error) { failures.push(file.name + ' — ' + workspaceError(error)); }
      }
      const count = items.length - failures.length;
      if (count) setMessage(`Imported ${count} ${count === 1 ? 'file' : 'files'}.`);
      if (failures.length) setFailure(failures.join('\n'));
    });
  }
  const previewText = preview && supportsDraftText(preview.doc.entry.name, preview.doc.file.mime)
    ? draftText(decodeBytes(preview.doc.file.contents))?.source : null;

  return <ModulePanel title="Draft Explorer">
    <Breadcrumbs directory={directory} ancestors={data?.ancestors ?? []} onOpen={onDirectory} />
    <div className="workspace-actions draft-tools">
      <button type="button" disabled={!data || busy} onClick={() => { setRename(''); setEdit({ kind: 'folder' }); }}>New folder</button>
      <button type="button" disabled={!data || busy} onClick={() => upload.current?.click()}>Import files</button>
      <input type="file" ref={upload} aria-label="Files to import" multiple hidden onChange={event => {
        if (event.target.files) addFiles(event.target.files);
        event.target.value = '';
      }} />
      <button type="button" disabled={busy} onClick={refresh}>Refresh</button>
      <label>Sort by <select value={sort} onChange={event => setSort(event.target.value as typeof sort)}>
        <option value="name">Name</option><option value="recent">Modified</option><option value="size">Size</option>
      </select></label>
      <button type="button" aria-pressed={descending} onClick={() => setDescending(value => !value)}>Reverse sort</button>
      <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>List</button>
      <button type="button" aria-pressed={view === 'grid'} onClick={() => setView('grid')}>Grid</button>
    </div>
    <div className="workspace-actions">
      <label><input type="checkbox" checked={rows.length > 0 && selectedHere.length === rows.length} disabled={rows.length === 0}
        onChange={event => select(current => event.target.checked ? [...new Set([...current, ...rows.map(entry => entry.id)])]
          : current.filter(id => !rows.some(entry => entry.id === id)))} /> Select all here</label>
      <span>{selection.length} selected</span>
      <button type="button" onClick={() => select([])} disabled={!selection.length}>Clear selection</button>
      {single && <>
        <button type="button" disabled={busy} onClick={() => { setRename(single.name); setEdit({ kind: 'rename', entry: single }); }}>Rename</button>
        <button type="button" disabled={busy} onClick={() => setEdit({ kind: 'move', entry: single })}>Move</button>
        {openFolderLink && single.kind === 'folder' && <Link to={'/code-editor?folder=' + encodeURIComponent(single.id)}>Open folder in Code Editor</Link>}
      </>}
      <button type="button" disabled={busy || !selection.length} onClick={() => void run(async () =>
        setEdit({ kind: 'delete', ids: selection, preview: await draftRequest({ action: 'fs_delete_preview', ids: selection }) }))}>Delete</button>
      {actions?.(selection)}
    </div>
    {(error || failure) && <p className="draft-error" role="alert">{failure || error}</p>}
    {message && <p role="status">{message}</p>}
    {!data && !error && <p role="status">Loading draft folder…</p>}
    <div className="draft-drop-area" onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }}
      onDrop={event => { event.preventDefault(); addFiles(event.dataTransfer.files); }}>
      {data && rows.length === 0 && <p>This folder is empty. Drop files here or use Import files.</p>}
      <ul className={`draft-entries draft-entries--${view}`}>
        {rows.map(entry => <li key={entry.id} data-revealed={highlight === entry.id ? 'true' : undefined}>
          <input type="checkbox" aria-label={`Select ${entry.name}`} checked={selection.includes(entry.id)}
            onChange={event => select(all => event.target.checked ? [...all, entry.id] : all.filter(id => id !== entry.id))} />
          <button type="button" className="draft-entry-name" onClick={() => show(entry)}>
            {entry.kind === 'folder' ? <Folder size={17} aria-hidden /> : <File size={17} aria-hidden />}{entry.name}
          </button>
          {entry.kind === 'file' && <>
            <small>{entry.size?.toLocaleString()} bytes</small>
            {entry.legacy && <>
              <button type="button" aria-label={`View Legacy of ${entry.name}`} disabled={busy} onClick={() => show(entry, 'legacy')}>Legacy</button>
              <button type="button" aria-label={`Restore Legacy of ${entry.name}`} disabled={busy}
                onClick={() => setEdit({ kind: 'restore', entry })}>Restore</button>
            </>}
          </>}
        </li>)}
      </ul>
    </div>
    {edit?.kind === 'move' && <DraftDirectoryPicker label="Move here" cancel={() => setEdit(null)}
      choose={destination => void run(async () => {
        await draftRequest({ action: 'fs_move', id: edit.entry.id, directory: destination, name: edit.entry.name });
        setEdit(null);
      })} />}
    {(edit?.kind === 'folder' || edit?.kind === 'rename') && <form className="workspace-actions" onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        if (edit.kind === 'folder') await draftRequest({ action: 'fs_mkdir', directory, name: rename });
        else await draftRequest({ action: 'fs_move', id: edit.entry.id, directory: edit.entry.parentId, name: rename });
        setEdit(null);
      });
    }}>
      <label>{edit.kind === 'folder' ? 'Folder name' : 'New name'} <input value={rename} autoFocus maxLength={255}
        onChange={event => setRename(event.target.value)} /></label>
      <button type="submit" disabled={busy || !rename}>{edit.kind === 'folder' ? 'Create folder' : 'Save name'}</button>
      <button type="button" onClick={() => setEdit(null)}>Cancel</button>
    </form>}
    {edit?.kind === 'delete' && <div role="group" aria-label="Confirm deletion" className="workspace-actions">
      <p>Delete {edit.preview.files} files and {edit.preview.folders} folders, including all their versions?</p>
      <button type="button" disabled={busy} onClick={() => void run(async () => {
        const result = await draftRequest({ action: 'fs_delete', ids: edit.ids, token: edit.preview.token });
        select([]);
        onDirectory(null);
        setEdit(null);
        setPreview(null);
        setMessage(result.cleanupPending ? 'Drafts removed. Some private storage cleanup remains pending.' : 'Drafts deleted.');
      })}>Confirm deletion</button>
      <button type="button" onClick={() => setEdit(null)}>Cancel</button>
    </div>}
    {edit?.kind === 'restore' && <div role="group" aria-label="Confirm restore" className="workspace-actions">
      <p>Restore Legacy for {edit.entry.name} and discard the current Origin?</p>
      <button type="button" disabled={busy} onClick={() => void run(async () => {
        const result = await draftRequest({ action: 'fs_restore', id: edit.entry.id, legacy: edit.entry.legacy! });
        setEdit(null);
        setPreview(null);
        setMessage(result.cleanupPending ? 'Legacy restored. Some private storage cleanup remains pending.' : 'Legacy restored as Origin.');
      })}>Confirm restore</button>
      <button type="button" onClick={() => setEdit(null)}>Cancel</button>
    </div>}
    {preview && <ModulePanel title={`${preview.doc.entry.name} · ${preview.version === 'legacy' ? 'Legacy' : 'Origin'}`}>
      <div className="workspace-actions">
        <button type="button" onClick={() => downloadDraft(preview.doc.entry.name, preview.doc.file)}>Download</button>
        {preview.version === 'origin' && previewText != null && <Link to={'/code-editor?draft=' + preview.doc.entry.id}>Edit in Code Editor</Link>}
        <button type="button" onClick={() => setPreview(null)}>Close preview</button>
      </div>
      {previewText !== null && <pre className="draft-preview">{previewText}</pre>}
    </ModulePanel>}
  </ModulePanel>;
}

export function DraftExplorerPage() {
  const [search, setSearch] = useSearchParams();
  const [detached, setDetached] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    draftRequest({ action: 'fs_cutover_status' }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setDetached(result.detached); }).catch(() => undefined);
    return () => controller.abort();
  }, []);
  return <div className="module-stack workspace">
    <ModuleTopbar title="Source Control">
      <Link to="/code-editor/repository">Commit history</Link>
      {!detached && <Link to="/source-control/repository-changes">Repository-bound drafts</Link>}
    </ModuleTopbar>
    <DraftExplorer directory={search.get('folder')} onDirectory={folder => setSearch(folder ? { folder } : {})}
      actions={ids => <StageSelection ids={ids} />} />
    <DraftStaging controls={files => <DraftCommitControls files={files} />} />
    <PendingDraftCommits />
  </div>;
}
