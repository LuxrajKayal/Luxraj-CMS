import { useEffect, useState, type ReactNode } from 'react';
import type { StagedDraft } from '../../../supabase/functions/_shared/draft-filesystem';
import { ModulePanel } from '../../shared/ui/ModuleChrome';
import { workspaceError } from './api';
import { draftFilesEvent, draftRequest } from './draftFiles';

export function StageSelection({ ids }: { ids: string[] }) {
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function stage() {
    setStatus('');
    setError('');
    setBusy(true);
    try {
      const { changed } = await draftRequest({ action: 'fs_stage', ids });
      setStatus(changed ? `Staged ${changed} ${changed === 1 ? 'file' : 'files'}.` : 'No additional Origin files to stage.');
    } catch (error) { setError(workspaceError(error)); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" disabled={!ids.length || busy} onClick={() => void stage()}>Stage selected</button>
    {status && <span role="status">{status}</span>}
    {error && <span role="alert">{error}</span>}
  </>;
}

export function DraftStaging({ controls, onInspect }: { controls?(files: StagedDraft[]): ReactNode; onInspect?(file: StagedDraft): void }) {
  const [files, setFiles] = useState<StagedDraft[] | null>(null);
  const [included, setIncluded] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const changed = () => setRefresh(value => value + 1);
    const focus = () => { if (document.visibilityState === 'visible') changed(); };
    window.addEventListener(draftFilesEvent, changed);
    window.addEventListener('focus', focus);
    return () => {
      window.removeEventListener(draftFilesEvent, changed);
      window.removeEventListener('focus', focus);
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    draftRequest({ action: 'fs_stage_list' }, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setError('');
      setFiles(result.files);
      setIncluded(current => current.filter(revision => result.files.some(file => file.revision === revision)));
    }).catch(error => { if (!controller.signal.aborted) setError(workspaceError(error)); });
    return () => controller.abort();
  }, [refresh]);
  const selected = files?.filter(item => included.includes(item.revision)) ?? [];
  async function unstage() {
    setBusy(true);
    setError('');
    try { await draftRequest({ action: 'fs_unstage', ids: selected.map(item => item.entryId) }); }
    catch (error) { setError(workspaceError(error)); }
    finally { setBusy(false); }
  }
  return <ModulePanel title="Staged files">
    <div className="workspace-actions">
      <label><input type="checkbox" disabled={!files?.length} checked={!!files?.length && selected.length === files.length}
        onChange={event => setIncluded(event.target.checked ? files?.map(file => file.revision) ?? [] : [])} /> Select all staged</label>
      <button type="button" disabled={!selected.length || busy} onClick={() => void unstage()}>Unstage selected</button>
      <button type="button" onClick={() => setRefresh(value => value + 1)}>Refresh staging</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!files && !error && <p role="status">Loading staged files…</p>}
    {files?.length === 0 && <p>No files staged.</p>}
    <ul className="source-tree">{files?.map(file => <li key={file.revision}>
      <label><input type="checkbox" checked={included.includes(file.revision)} aria-label={`Select staged ${file.path}`}
        onChange={event => setIncluded(current => event.target.checked ? [...current, file.revision]
          : current.filter(id => id !== file.revision))} /> {file.path}</label>
      {onInspect && <button type="button" className="ide-open-row" onClick={() => onInspect(file)}>Inspect {file.path}</button>}
    </li>)}</ul>
    {controls?.(selected)}
  </ModulePanel>;
}
