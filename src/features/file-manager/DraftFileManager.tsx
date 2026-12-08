import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { DraftDirectory, DraftEntry, DraftFile } from '../../../supabase/functions/_shared/draft-filesystem';
import { ModulePanel, ModuleTopbar } from '../../shared/ui/ModuleChrome';
import { memberRequest, workspaceError } from '../workspace/api';
import { StageSelection } from '../workspace/DraftStaging';
import { DraftDirectoryPicker, DraftExplorer } from '../workspace/DraftExplorer';
import { draftRequest, packDraft } from '../workspace/draftFiles';
import { editorTempMime } from '../../../supabase/functions/_shared/editor-temporary';
import { FileSide } from './FileComparison';
import type { MemberOutput } from '../../../supabase/functions/_shared/member-contracts';
import './file-manager.css';

export function DraftFileManager({ embedded = false, query = '', onListing }: { embedded?: boolean; query?: string; onListing?(value: DraftDirectory | null): void } = {}) {
  const [search, setSearch] = useSearchParams();
  const [origin, setOrigin] = useState<DraftFile | null>(null);
  const [legacy, setLegacy] = useState<DraftFile | null>(null);
  const [replacement, setReplacement] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reveal = search.get('reveal');
  const submissionId = search.get('submission');
  const submissionFileId = search.get('file');
  const [submission, setSubmission] = useState<{ file: MemberOutput; taskId: string } | null>(null);
  const [destination, setDestination] = useState(false);
  useEffect(() => {
    if (!submissionId || !submissionFileId) return;
    const controller = new AbortController();
    memberRequest({ action: 'people_submission_file', submissionId, fileId: submissionFileId }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setSubmission(result); })
      .catch(error => { if (!controller.signal.aborted) setError(workspaceError(error)); });
    return () => controller.abort();
  }, [submissionId, submissionFileId]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (error) { setError(workspaceError(error)); }
    finally { setBusy(false); }
  }
  async function open(entry: DraftEntry) {
    await run(async () => {
      setReplacement(null);
      const file = await draftRequest({ action: 'fs_read', id: entry.id });
      setOrigin(file);
      setLegacy(file.entry.legacy ? await draftRequest({ action: 'fs_read', id: entry.id, version: 'legacy' }) : null);
    });
  }
  useEffect(() => {
    if (!embedded || !reveal || submissionId) return;
    const controller = new AbortController();
    draftRequest({ action: 'fs_read', id: reveal }, controller.signal).then(async file => {
      const old = file.entry.legacy ? await draftRequest({ action: 'fs_read', id: reveal, version: 'legacy' }, controller.signal) : null;
      if (!controller.signal.aborted) { setOrigin(file); setLegacy(old); setReplacement(null); setSearch(current => { const next = new URLSearchParams(current); if (file.entry.parentId) next.set('folder', file.entry.parentId); else next.delete('folder'); return next; }, { replace: true }); }
    }).catch(failure => { if (!controller.signal.aborted) setError(workspaceError(failure)); });
    return () => controller.abort();
  }, [embedded, reveal, submissionId]);
  useEffect(() => {
    if (embedded && origin && origin.entry.parentId !== search.get('folder')) { setOrigin(null); setLegacy(null); setReplacement(null); }
  }, [embedded, search.get('folder'), origin?.entry.id]);
  return <div className="module-stack workspace">
    {!embedded && <ModuleTopbar title="File Manager"><Link to="/file-manager/repository">Repository files</Link></ModuleTopbar>}
    <div hidden={embedded && !!origin} className="fm-draft-browser"><DraftExplorer directory={search.get('folder')} onDirectory={folder => setSearch(current => {
      const next = new URLSearchParams(current);
      if (folder) next.set('folder', folder);
      else next.delete('folder');
      return next;
    })}
      openFile={entry => void open(entry)} query={query} highlight={reveal} onListing={onListing} openFolderLink={embedded}
      actions={embedded ? ids => <StageSelection ids={ids}/> : undefined} /></div>
    {submission && submissionId && submissionFileId && <ModulePanel title={'Submitted file · ' + submission.taskId}>
      <FileSide path={submission.file.name} name="Submitted file" value={submission.file} />
      <button type="button" disabled={busy || submission.file.contents === null}
        onClick={() => setDestination(true)}>Save a task-linked working copy</button>
      {destination && <DraftDirectoryPicker cancel={() => setDestination(false)} choose={directory => void run(async () => {
        if (submission.file.contents === null || submission.file.sha256 === null) throw new Error('file_too_large');
        const { contents, sha256, size, mime, name } = submission.file;
        const result = await draftRequest({ action: 'fs_submission_copy', directory, name, submissionId, submissionFileId,
          file: { contents, size, sha256, mime: mime || 'application/octet-stream' } });
        setDestination(false);
        setSubmission(null);
        setSearch(directory ? { folder: directory } : {});
        setOrigin(result);
        setLegacy(null);
      })} />}
    </ModulePanel>}
    {busy && <p role="status">Loading file contents…</p>}
    {error && <p role="alert">{error}</p>}
    {origin && <ModulePanel title={origin.entry.name}>
      <div className="workspace-actions">
        <button disabled={busy} type="button" onClick={() => void open(origin.entry)}>Refresh compare</button>
        <Link to={'/code-editor?draft=' + origin.entry.id}>Open in Code Editor</Link>
        <button disabled={busy} type="button" onClick={() => { setOrigin(null); setLegacy(null); setSearch(current => { const next = new URLSearchParams(current); next.delete('reveal'); return next; }, { replace: true }); }}>Close file</button>
      </div>
      {origin.file.mime === editorTempMime ? <p>Source-linked editing file. Open it in Code Editor to inspect or publish the saved changes.</p> : <div className="file-compare-sides">
        <FileSide path={origin.entry.name} name="Origin" value={origin.file} />
        {legacy && <FileSide path={origin.entry.name} name="Legacy" value={legacy.file} />}
      </div>}
      <label>Choose replacement file<input type="file" disabled={busy} onChange={event => setReplacement(event.target.files?.[0] ?? null)} /></label>
      {replacement && <button type="button" disabled={busy} onClick={() => void run(async () => {
        const file = await packDraft(new Uint8Array(await replacement.arrayBuffer()), replacement.type);
        const result = await draftRequest({ action: 'fs_save', id: origin.entry.id, file, replace: true, expected: origin.entry.generation! });
        setOrigin(result);
        setReplacement(null);
        setLegacy(result.entry.legacy ? await draftRequest({ action: 'fs_read', id: result.entry.id, version: 'legacy' }) : null);
      })}>Replace Origin with {replacement.name}</button>}
    </ModulePanel>}
  </div>;
}
