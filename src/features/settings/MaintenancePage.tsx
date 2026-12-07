import { useEffect, useState } from 'react';
import type { MaintenanceMode } from '../../../supabase/functions/_shared/workspace-contracts';
import { workspaceError, workspaceRequest } from '../workspace/api';
import type { DraftDeletePreview } from '../../../supabase/functions/_shared/draft-filesystem';
import { draftRequest } from '../workspace/draftFiles';

const options = [
  { mode: 'controls', name: 'Clear Website Control Preferences', description: 'Remove saved control registrations and paths across all repositories and branches.' },
  { mode: 'drafts', name: 'Clear All Drafts', description: 'Permanently delete all saved drafts and their temporary files, including retained copies of committed drafts.' },
  { mode: 'all', name: 'Clear All Settings and Drafts', description: 'Delete saved drafts and reset Website Controls, workspace selection, storage allocations, the commit limit and the profile picture destination.' },
] as const;

export function MaintenancePage({ independent = false }: { independent?: boolean } = {}) {
  const [selected, setSelected] = useState<MaintenanceMode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [working, setWorking] = useState<DraftDeletePreview | null>(null);
  const [unfinished, setUnfinished] = useState<string[]>([]);
  const [detached, setDetached] = useState<boolean | null>(null);
  useEffect(() => {
    if (!independent) return;
    const controller = new AbortController();
    draftRequest({ action: 'fs_cutover_status' }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setDetached(result.detached); }).catch(() => undefined);
    return () => controller.abort();
  }, [independent]);
  const confirmation = options.find(option => option.mode === selected);
  const actionName = (option: typeof options[number]) => independent && option.mode !== 'controls'
    ? option.name.replace('Drafts', 'Repository-bound Drafts')
    : option.name;

  async function run(mode: MaintenanceMode) {
    let deleted = 0;
    let after: string | undefined;
    setBusy(true);
    setError('');
    setNotice('Maintenance in progress…');
    try {
      for (;;) {
        const result = await workspaceRequest({ action: 'website_maintenance', mode, after });
        deleted += result.deleted;
        if (result.next) {
          setNotice(deleted + ' drafts cleared. Continuing…');
          after = result.next;
          continue;
        }
        if (result.remaining) {
          setError(result.remaining + ' drafts remain. Wait for any uploads to finish and retry. Settings were retained.');
        } else if (mode === 'all' && result.reset) {
          try {
            sessionStorage.removeItem('luxraj-sidebar');
            sessionStorage.removeItem('luxraj-repository-view');
          } catch { /* Presentation preferences may be unavailable. */ }
          window.dispatchEvent(new Event('luxraj:presentation-reset'));
        }
        setNotice(mode === 'controls' ? 'Website Control preferences cleared.' :
          deleted + ' drafts cleared.' + (result.reset ? ' CMS settings reset.' : ''));
        break;
      }
    } catch (failure) {
      setNotice(deleted ? deleted + ' drafts cleared before the interruption.' : '');
      setError(workspaceError(failure));
    } finally {
      setBusy(false);
      setSelected(null);
    }
  }
  async function workingMaintenance(action: 'preview' | 'delete' | 'retry' | 'discard') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (action === 'preview') setWorking(await draftRequest({ action: 'fs_clear_preview' }));
      else if (action === 'delete' && working) {
        const result = await draftRequest({ action: 'fs_clear', token: working.token });
        setWorking(null);
        setNotice(`Deleted ${result.files} working files and ${result.folders} folders.` +
          (result.cleanupPending ? ' Some private storage cleanup remains pending.' : ''));
      } else if (action === 'retry' || action === 'discard') {
        const result = await draftRequest({ action: 'fs_recover', ...(action === 'discard' ? { cancel: unfinished } : {}) });
        setUnfinished(result.unfinished);
        setNotice(result.cleanupPending ? 'Some private storage cleanup remains pending.' : 'Private storage cleanup checked.');
      }
    } catch (error) { setError(workspaceError(error)); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="maintenance-heading">
    <h2 id="maintenance-heading">Maintenance</h2>
    <p>These operations apply across repositories and branches. Committed GitHub files and CMS accounts are retained.</p>
    {independent && <section aria-label="Working draft maintenance">
      <button type="button" disabled={busy || !!working} onClick={() => void workingMaintenance('preview')}>Clear working draft filesystem</button>
      <button type="button" disabled={busy} onClick={() => void workingMaintenance('retry')}>Retry working storage cleanup</button>
      {!!unfinished.length && <p>{unfinished.length} unfinished uploads. Check that the upload sessions have closed before discarding them.</p>}
      {!!unfinished.length && <button type="button" disabled={busy} onClick={() => {
        if (window.confirm('Discard these unfinished working uploads?')) void workingMaintenance('discard');
      }}>Discard unfinished uploads</button>}
      {working && <div role="alertdialog" aria-label="Confirm clearing working drafts">
        <p>Delete {working.files} files and {working.folders} folders, including all Origin and Legacy bytes?</p>
        <button type="button" disabled={busy} onClick={() => void workingMaintenance('delete')}>Confirm working draft deletion</button>
        <button type="button" disabled={busy} onClick={() => setWorking(null)}>Cancel</button>
      </div>}
    </section>}
    {options.filter(option => !independent || option.mode === 'controls' || detached === false).map(option => <section key={option.mode}>
      <h3>{actionName(option)}</h3>
      <p>{option.description}</p>
      <button type="button" disabled={busy || !!confirmation} onClick={() => {
        setError('');
        setNotice('');
        setSelected(option.mode);
      }}>{actionName(option)}</button>
    </section>)}
    {confirmation && <div role="alertdialog" aria-labelledby="maintenance-confirmation" aria-describedby="maintenance-effect">
      <h3 id="maintenance-confirmation">Confirm {actionName(confirmation)}</h3>
      <p id="maintenance-effect">{confirmation.description} This action is permanent.</p>
      <div className="workspace-actions">
        <button type="button" autoFocus disabled={busy} onClick={() => setSelected(null)}>Cancel</button>
        <button type="button" disabled={busy} onClick={() => void run(confirmation.mode)}>Confirm cleanup</button>
      </div>
    </div>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
