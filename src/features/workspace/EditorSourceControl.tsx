import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileCode2, GitBranch, FolderOpen } from 'lucide-react';
import type { EditorChange, EditorCommitResult, EditorReviewTicket } from '../../../supabase/functions/_shared/editor-publication';
import type { Repository } from '../../../supabase/functions/_shared/workspace-contracts';
import { draftTextBytes } from '../../../supabase/functions/_shared/draft-text';
import { gitBlobSha } from '../../../supabase/functions/_shared/file-bytes';
import { UniversalFilePicker } from '../file-manager/UniversalFilePicker';
import { branches, repositories, type RepositoryScope } from '../file-manager/editorStorage';
import { packDraft, readDraftText } from './draftFiles';
import { workspaceError, workspaceRequest } from './api';
import { hasEditorChange, nameOf, type EditorDocument, type PendingEditorCommit, type WorkspaceRoot } from './editorSession';
import type { EditorTheme } from './EditorTheme';

export function RepositoryScopeFields({ value, onChange, enabled = true }: {
  value: RepositoryScope | null; onChange(value: RepositoryScope | null): void; enabled?: boolean;
}) {
  const [repos, setRepos] = useState<Repository[]>([]);
  const [id, setId] = useState(value?.repositoryId ?? 0);
  const [refs, setRefs] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (value?.repositoryId) setId(value.repositoryId);
  }, [value?.repositoryId]);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setLoading(true);
    repositories(controller.signal).then(result => {
      if (!controller.signal.aborted) { setRepos(result.repositories); setError(''); }
    }).catch(error => { if (!controller.signal.aborted) setError(workspaceError(error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [enabled]);
  useEffect(() => {
    if (!enabled || !id) return;
    const controller = new AbortController();
    setRefs([]);
    branches(id, controller.signal).then(result => {
      if (!controller.signal.aborted) setRefs(result.branches);
    }).catch(error => { if (!controller.signal.aborted) setError(workspaceError(error)); });
    return () => controller.abort();
  }, [id, enabled]);
  return <div className="ide-form">
    {error && <p role="alert">{error}</p>}
    <label>Repository <select value={id} disabled={loading || !enabled} onChange={event => { setId(Number(event.target.value)); setRefs([]); onChange(null); }}>
      <option value={0}>Select repository</option>
      {repos.map(repo => <option key={repo.id} value={repo.id}>{repo.name}</option>)}
    </select></label>
    <label>Branch <select value={value?.repositoryId === id ? value.branch : ''} disabled={!id || !refs.length || !enabled}
      onChange={event => { const repo = repos.find(item => item.id === id); onChange(repo && event.target.value ? { repositoryId: id, repository: repo.name, branch: event.target.value } : null); }}>
      <option value="">Select branch</option>{refs.map(ref => <option key={ref}>{ref}</option>)}
    </select></label>
  </div>;
}

function groupKey(item: EditorDocument) {
  const doc = item.document;
  return doc.provider === 'draft' ? 'draft' : JSON.stringify([doc.location.scope.repositoryId, doc.location.scope.branch]);
}
function groupLabel(items: EditorDocument[]) {
  const document = items[0]?.document;
  return document?.provider === 'repository' ? document.location.scope.repository + ' · ' + document.location.scope.branch : 'Draft files';
}
function destinationPath(item: EditorDocument, root: WorkspaceRoot | null, directory: string[]) {
  const document = item.document;
  if (document.provider === 'repository') return document.location.path.join('/');
  const path = document.location.path;
  const relative = root?.kind === 'folder' && root.location.provider === 'draft' &&
    root.location.path.every((part, i) => part === path[i]) ? path.slice(root.location.path.length) : [path.at(-1)!];
  return [...directory, ...relative].join('/');
}
async function prepareFiles(items: EditorDocument[], root: WorkspaceRoot | null, directory: string[]) {
  const files: EditorChange[] = [];
  const snapshots: PendingEditorCommit['snapshots'] = [];
  for (const item of items) {
    const doc = item.document;
    const path = destinationPath(item, root, directory);
    const bytes = doc.provider === 'draft' ? draftTextBytes(item.current, readDraftText(doc.draft)) : new TextEncoder().encode(item.current);
    const file = await packDraft(bytes, doc.provider === 'draft' ? doc.draft.file.mime : 'text/plain');
    if (doc.provider === 'draft' && !doc.draft.entry.generation) throw new Error('draft_changed');
    files.push({ path, file, source: doc.provider === 'repository' ? { kind: 'repository', originalBlob: doc.version.blob,
      ...(doc.temp ? { temp: { id: doc.temp.id, generation: doc.temp.generation, ...(doc.temp.storage ? { storage: doc.temp.storage } : {}) } } : {}) }
      : { kind: 'draft', id: doc.draft.entry.id, generation: doc.draft.entry.generation! } });
    snapshots.push({ id: doc.id, path, source: item.current, blob: await gitBlobSha(bytes) });
  }
  return { files, snapshots };
}
function ReviewDialog({ ticket, theme, busy, onConfirm, onCancel }: {
  ticket: EditorReviewTicket; theme: EditorTheme; busy: boolean; onConfirm(): void; onCancel(): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const latest = useRef({ busy, onCancel });
  latest.current = { busy, onCancel };
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    const cancel = (event: Event) => { event.preventDefault(); if (!latest.current.busy) latest.current.onCancel(); };
    dialog.addEventListener('cancel', cancel);
    return () => { dialog.removeEventListener('cancel', cancel); if (dialog.open && typeof dialog.close === 'function') dialog.close(); previous?.focus(); };
  }, []);
  return createPortal(<dialog ref={ref} className={'unified-commit-dialog theme-' + theme} aria-label="Confirm GitHub commit">
    <h2>Confirm GitHub commit</h2>
    <p><strong>{ticket.review.repository}</strong> · {ticket.review.branch}</p>
    <p>Expected branch head: <code>{ticket.review.head.slice(0, 12)}</code></p>
    <pre>{ticket.review.message}</pre>
    <ul>{ticket.review.files.map(file => <li key={file.path}>{file.path} · {file.originalBlob ? 'Modify existing file' : 'New file'}</li>)}</ul>
    <p>The reviewed editor contents will be committed directly. No ordinary draft save is required.</p>
    <button type="button" disabled={busy} onClick={onCancel}>Cancel</button>
    <button type="button" disabled={busy} onClick={onConfirm}>{busy ? 'Committing…' : 'Confirm commit'}</button>
  </dialog>, document.body);
}

export function EditorSourceControl({ documents, root, theme, enabled, pending, onPending, onDiff, onCommitted }: {
  documents: EditorDocument[]; root: WorkspaceRoot | null; theme: EditorTheme; enabled: boolean;
  pending: PendingEditorCommit | null; onPending(value: PendingEditorCommit | null): void;
  onDiff(item: EditorDocument): void; onCommitted(value: EditorCommitResult, pending: PendingEditorCommit): void;
}) {
  const groups = new Map<string, EditorDocument[]>();
  for (const item of documents.filter(hasEditorChange)) {
    const key = groupKey(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const [group, setGroup] = useState('');
  const currentGroup = groups.has(group) ? group : groups.keys().next().value ?? '';
  const items = groups.get(currentGroup) ?? [];
  const [excluded, setExcluded] = useState<string[]>([]);
  const chosen = items.filter(item => !excluded.includes(item.document.id));
  const [destination, setDestination] = useState<RepositoryScope | null>(null);
  const [directory, setDirectory] = useState<string[] | null>(null);
  const [folderPicker, setFolderPicker] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<EditorCommitResult | null>(null);
  const [prepared, setPrepared] = useState<{ pending: PendingEditorCommit; files: EditorChange[] } | null>(null);
  const [reconcileSha, setReconcileSha] = useState('');
  const repository = items[0]?.document.provider === 'repository' ? items[0].document.location.scope : destination;
  const draftGroup = currentGroup === 'draft';
  const ready = !!repository && (!draftGroup || directory !== null) && !!chosen.length && !!message.trim() && !busy && !pending;

  async function prepare() {
    if (!ready || !repository) return;
    setBusy(true); setError(''); setReceipt(null);
    try {
      const { files, snapshots } = await prepareFiles(chosen, root, directory ?? []);
      const ticket = await workspaceRequest({ action: 'editor_publish_review', repositoryId: repository.repositoryId, branch: repository.branch, message, files });
      setPrepared({ pending: { ticket, snapshots }, files });
    } catch (failure) { setError(workspaceError(failure)); }
    finally { setBusy(false); }
  }
  async function finish(result: EditorCommitResult, active: PendingEditorCommit) {
    setReceipt(result);
    if (result.verified) onCommitted(result, active);
    if (result.verified && !result.cleanupPending) { onPending(null); setMessage(''); }
    else { onPending({ ...active, sha: result.sha }); setReconcileSha(result.sha); }
  }
  async function confirm() {
    if (!prepared || busy) return;
    const active = prepared;
    setBusy(true); setError(''); onPending(active.pending);
    try {
      const result = await workspaceRequest({ action: 'editor_publish_confirm', ticket: active.pending.ticket.ticket, files: active.files });
      await finish(result, active.pending);
    } catch (failure) {
      // A transport failure might follow a successful remote write. Retain the
      // signed review until its outcome can be reconciled, never blindly retry.
      const code = failure instanceof Error ? failure.message.split(':')[0] : '';
      if (['branch_changed', 'commit_file_conflict', 'draft_changed', 'file_integrity', 'commit_rejected',
        'commit_limit_exceeded', 'forbidden', 'invalid_request'].includes(code)) onPending(null);
      setError(workspaceError(failure));
    } finally { setBusy(false); setPrepared(null); }
  }
  async function reconcile() {
    if (!pending || busy) return;
    const sha = pending.sha || reconcileSha.trim();
    if (!/^[a-f0-9]{40}$/i.test(sha)) return;
    setBusy(true); setError('');
    try {
      const result = await workspaceRequest({ action: 'editor_publish_reconcile', ticket: pending.ticket.ticket, sha });
      await finish(result, pending);
    } catch (failure) { setError(workspaceError(failure)); }
    finally { setBusy(false); }
  }
  return <>
    {groups.size > 1 && <div className="ide-form"><label>Commit group <select value={currentGroup} onChange={event => setGroup(event.target.value)}>
      {[...groups].map(([key, entries]) => <option key={key} value={key}>{groupLabel(entries)}</option>)}
    </select></label></div>}
    {items.length > 0 && <div className="ide-commit-group"><GitBranch size={13}/> {groupLabel(items)}</div>}
    <div className="ide-section-heading">CHANGES <span className="ide-spacer"/>{items.length}</div>
    {!items.length && <p className="ide-muted">No modified files.</p>}
    {items.map(item => <div className="commit-file-row" key={item.document.id}>
      <input type="checkbox" aria-label={'Include ' + nameOf(item) + ' in commit'} checked={!excluded.includes(item.document.id)}
        onChange={event => setExcluded(old => event.target.checked ? old.filter(id => id !== item.document.id) : [...old, item.document.id])}/>
      <button type="button" className="ide-open-row" aria-label={'Inspect changes for ' + nameOf(item)} title={item.document.location.path.join('/')} onClick={() => onDiff(item)}>
        <FileCode2 size={15} className="ide-file-icon"/><span>{nameOf(item)}</span><span className="ide-dirty-mark">M</span>
      </button>
    </div>)}
    {draftGroup && <>
      <RepositoryScopeFields value={destination} onChange={value => { setDestination(value); setDirectory(null); }} enabled={enabled && !busy}/>
      <div className="ide-form"><button type="button" disabled={!destination || busy} onClick={() => setFolderPicker(true)}>
        <FolderOpen size={15}/> {directory === null ? 'Select destination folder' : directory.join('/') || 'Repository root'}
      </button></div>
      {folderPicker && destination && <UniversalFilePicker mode="folder" repositoryOnly theme={theme}
        initial={{ provider: 'repository', scope: destination, path: directory ?? [] }} onCancel={() => setFolderPicker(false)}
        onPick={location => { if (location.provider === 'repository') { setDestination(location.scope); setDirectory(location.path); setFolderPicker(false); } }}/>}
    </>}
    <div className="ide-form">
      <label>Commit message <textarea value={message} rows={3} maxLength={1000} onChange={event => setMessage(event.target.value)} disabled={busy || !!pending}/></label>
      <button className="ide-primary" type="button" disabled={!ready} onClick={() => void prepare()}>Commit</button>
      {error && <p role="alert">{error}</p>}
      {receipt && <p role="status">Commit <a href={receipt.url} target="_blank" rel="noreferrer">{receipt.sha.slice(0, 12)}</a>
        {receipt.verified ? ' verified.' : ' returned by GitHub; verification pending.'}
        {receipt.cleanupPending && ' Temporary file cleanup pending.'}
        {!!receipt.retainedTemps?.length && ' Newer saved editing files were preserved.'}</p>}
      {pending && <div className="ide-form"><p role="alert">A commit has not been fully reconciled. Do not submit it again.</p>
        <label>Committed SHA <input value={pending.sha ?? reconcileSha} readOnly={!!pending.sha} onChange={event => setReconcileSha(event.target.value)}/></label>
        <button type="button" disabled={busy || !/^[a-f0-9]{40}$/i.test(pending.sha ?? reconcileSha)} onClick={() => void reconcile()}>Verify and synchronize</button>
      </div>}
    </div>
    {prepared && <ReviewDialog ticket={prepared.pending.ticket} theme={theme} busy={busy} onCancel={() => setPrepared(null)} onConfirm={() => void confirm()}/>}
  </>;
}
