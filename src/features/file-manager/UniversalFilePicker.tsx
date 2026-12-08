import { editorTempRepository, editorTempRepositoryId, editorTempBranch } from '../../../supabase/functions/_shared/editor-temporary';
import { useCallback, useEffect, useState } from 'react';
import { Database, GitBranch } from 'lucide-react';
import type { Repository } from '../../../supabase/functions/_shared/workspace-contracts';
import { RepositoryFilePicker } from '../website-controls/RepositoryFilePicker';
import { workspaceError } from '../workspace/api';
import { branches, listStorage, repositories, type StorageLocation } from './editorStorage';

type Props = {
  mode: 'file' | 'folder' | 'save';
  initial?: StorageLocation;
  name?: string;
  draftOnly?: boolean;
  repositoryOnly?: boolean;
  fixedPath?: string[];
  editingTemp?: boolean;
  theme?: 'dark' | 'light';
  onPick(location: StorageLocation): void | Promise<void>;
  onCancel(): void;
};

export function UniversalFilePicker({ mode, initial, name, draftOnly, repositoryOnly, fixedPath, editingTemp, theme = 'dark', onPick, onCancel }: Props) {
  const initialScope = initial?.provider === 'repository' ? initial.scope : undefined;
  const [provider, setProvider] = useState<'draft' | 'repository'>(draftOnly ? 'draft' : repositoryOnly ? 'repository' : initial?.provider ?? 'repository');
  const [repos, setRepos] = useState<Repository[]>([]);
  const [repositoryId, setRepositoryId] = useState(initialScope?.repositoryId ?? 0);
  const [refs, setRefs] = useState<string[]>([]);
  const [branch, setBranch] = useState(initialScope?.branch ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [initialPath, setInitialPath] = useState(initial?.path.join('/') ?? '');
  useEffect(() => {
    if (provider !== 'repository') return;
    const controller = new AbortController();
    repositories(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setRepos(result.repositories);
      if (editingTemp) { setRepositoryId(editorTempRepositoryId); setBranch(editorTempBranch); setRefs([editorTempBranch]); }
      else setRepositoryId(id => result.repositories.some(repo => repo.id === id) ? id : result.repositories[0]?.id ?? 0);
    }).catch(failure => { if (!controller.signal.aborted) setError(workspaceError(failure)); });
    return () => controller.abort();
  }, [provider, editingTemp]);
  useEffect(() => {
    if (provider !== 'repository' || !repositoryId || editingTemp) return;
    const controller = new AbortController();
    branches(repositoryId, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setRefs(result.branches);
      setBranch(value => result.branches.includes(value) ? value : result.branches[0] ?? '');
    }).catch(failure => { if (!controller.signal.aborted) setError(workspaceError(failure)); });
    return () => controller.abort();
  }, [provider, repositoryId, editingTemp]);
  const repo = repos.find(item => item.id === repositoryId);
  const repositoryName = repo?.name ?? initialScope?.repository ?? '';
  const ready = provider === 'draft' || !!(repo && branch && refs.includes(branch));
  // The parent passes a freshly constructed path array on each render. Keep
  // the dependency value stable so busy/status/cursor updates do not reload it.
  const fixedPathKey = fixedPath?.join('/');
  const loadDirectory = useCallback(async (path: string, signal: AbortSignal) => {
    if (provider === 'repository' && !ready) return Promise.resolve({ commit: '', entries: [] });
    const location: StorageLocation = provider === 'draft' ? { provider, path: path ? path.split('/') : [] }
      : { provider, scope: { repositoryId, repository: repositoryName, branch }, path: path ? path.split('/') : [] };
    if (editingTemp && fixedPathKey !== undefined) {
      const parts = path ? path.split('/') : [];
      const expected = fixedPathKey.split('/').slice(0, -1);
      const onTargetPath = parts.every((part, index) => part === expected[index]) && parts.length <= expected.length;
      let result;
      try { result = await listStorage(location, signal); }
      catch (error) { if (!onTargetPath || !(error instanceof Error) || !['draft_missing','remote_missing'].includes(error.message)) throw error; result = { commit: '', entries: [] }; }
      const next = onTargetPath ? expected[parts.length] : undefined;
      if (next && !result.entries.some(entry => entry.name === next)) result = { ...result, entries: [...result.entries, { name: next, kind: 'folder' as const }] };
      return result;
    }
    return listStorage(location, signal);
  }, [provider, repositoryId, repositoryName, branch, ready, editingTemp, fixedPathKey]);
  const storageLocations = <div className="universal-storage-locations"><h3>Storage locations</h3>
    {!draftOnly && <button type="button" aria-pressed={provider === 'repository'} disabled={busy} onClick={() => {
      setProvider('repository'); setInitialPath(editingTemp ? fixedPath?.slice(0,-1).join('/') ?? '' : ''); setError('');
    }}><GitBranch size={16}/>Repository</button>}
    {!repositoryOnly && <button type="button" aria-pressed={provider === 'draft'} disabled={busy} onClick={() => {
      setProvider('draft'); setInitialPath(editingTemp ? fixedPath?.slice(0, -1).join('/') ?? '' : ''); setError('');
    }}><Database size={16}/>Drafts</button>}
    {!repositoryOnly && <><button type="button" disabled title="R2 is not connected">R2 Private · Not connected</button><button type="button" disabled title="R2 is not connected">R2 Public · Not connected</button></>}
  </div>;
  const scopeControls = provider === 'repository' && editingTemp ? <p className="website-hint" role="status">{editorTempRepository} · {editorTempBranch} — editing files are stored in .temp. Git history retains saved contents.</p> : provider === 'repository' ? <div className="universal-storage-scope">
    <label>Repository <select value={repositoryId} disabled={busy} onChange={event => {
      setRepositoryId(Number(event.target.value)); setBranch(''); setRefs([]); setInitialPath(''); setError('');
    }}><option value={0}>Select repository</option>{repos.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label>Branch <select value={branch} disabled={busy} onChange={event => { setBranch(event.target.value); setInitialPath(''); }}>
      <option value="">Select branch</option>{refs.map(ref => <option key={ref}>{ref}</option>)}</select></label>
  </div> : undefined;
  return <RepositoryFilePicker key={JSON.stringify([provider, repositoryId, branch, ready])}
    scope={{ repositoryId, branch: provider === 'draft' ? 'Drafts' : branch }}
    label={mode === 'file' ? 'Open File' : mode === 'folder' ? 'Open Folder' : 'Save'}
    repositoryLabel={provider === 'draft' ? 'Draft storage' : repositoryName || 'Repository'}
    rootLabel={provider === 'draft' ? 'Drafts' : 'Repository root'}
    dialogClassName={'universal-file-picker theme-' + theme}
    storageLocations={storageLocations} scopeControls={scopeControls} errorMessage={error || undefined}
    initialPath={initialPath} selectionAllowed={path => ready && (!fixedPath || path === fixedPath.join('/'))} fixedFilename={!!fixedPath} folderOnly={mode === 'folder'} allowRootFolder
    destination={mode === 'save' ? name ?? '' : undefined}
    confirmationLabel={mode === 'save' ? 'Save' : 'Open'}
    hint={editingTemp ? 'Saved editing files retain their original repository source and are stored under .temp.' : undefined}
    disabled={busy} loadDirectory={loadDirectory}
    onCancel={onCancel}
    onPick={async ([path]) => {
      if (!ready || path === undefined) return;
      setBusy(true); setError('');
      try {
        await onPick(provider === 'draft' ? { provider, path: path ? path.split('/') : [] }
          : { provider, scope: { repositoryId, repository: repositoryName, branch }, path: path ? path.split('/') : [] });
      } catch (failure) { setError(workspaceError(failure)); }
      finally { setBusy(false); }
    }} />;
}
