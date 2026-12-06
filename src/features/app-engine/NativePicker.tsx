import { useCallback, useEffect, useState } from 'react';
import type { NativeScope } from '../../../supabase/functions/_shared/native-app-contracts';
import type { Repository } from '../../../supabase/functions/_shared/workspace-contracts';
import { RepositoryFilePicker } from '../website-controls/RepositoryFilePicker';
import { workspaceError } from '../workspace/api';
import { acceptsType, nativeRequest } from './native-client';
const isRevoked = (failure: unknown) => failure instanceof Error && ['assignment_revoked', 'member_forbidden'].includes(failure.message);

export function NativePicker({ label, member = false, appId, initial, initialPath, paths, accept, multiple, folderOnly,
  destination, busy, requestError, onPick, onCancel, onDraft, onDenied, onTemplate }: {
  label: string; member?: boolean; appId?: string; initial?: NativeScope; initialPath?: string; paths?: string[];
  accept?: string; multiple?: boolean; folderOnly?: boolean; destination?: string; busy?: boolean; requestError?: string;
  onPick(paths: string[], scope: NativeScope): void | Promise<void>; onCancel(): void;
  onDraft?(scope?: NativeScope): void; onDenied?(): void; onTemplate?(file:File):void|Promise<void>;
}) {
  const [repos, setRepos] = useState<Repository[]>([]);
  const [repositoryId, setRepository] = useState(0);
  const [branches, setBranches] = useState<string[]>([]);
  const [branch, setBranch] = useState('');
  const [error, setError] = useState('');
  const [preferred, setPreferred] = useState(initial);
  useEffect(() => {
    const request = new AbortController();
    void nativeRequest({ action: 'native_repositories', member, appId }, request.signal).then(result => {
      if (request.signal.aborted) return;
      const picked = initial ?? (result.selection?.branch ? { ...result.selection, branch: result.selection.branch } : undefined);
      setPreferred(picked);
      setRepos(result.repositories);
      setRepository(result.repositories.find(repo => repo.id === picked?.repositoryId)?.id ?? result.repositories[0]?.id ?? 0);
    }).catch(failure => {
      if (request.signal.aborted) return;
      if (isRevoked(failure)) onDenied?.();
      setError(workspaceError(failure));
    });
    return () => request.abort();
  }, [appId, initial, member, onDenied]);
  useEffect(() => {
    if (!repositoryId) return;
    const request = new AbortController();
    void nativeRequest({ action: 'native_branches', member, appId, repositoryId }, request.signal).then(result => {
      if (request.signal.aborted) return;
      const suggestion = repositoryId === preferred?.repositoryId ? preferred.branch : repos.find(repo => repo.id === repositoryId)?.defaultBranch;
      setBranches(result.branches);
      setBranch(suggestion && result.branches.includes(suggestion) ? suggestion : result.branches[0] ?? '');
    }).catch(failure => {
      if (request.signal.aborted) return;
      if (isRevoked(failure)) onDenied?.();
      setError(workspaceError(failure));
    });
    return () => request.abort();
  }, [appId, member, onDenied, preferred, repositoryId, repos]);
  const scope = { repositoryId, branch };
  const load = useCallback(async (path: string, signal: AbortSignal) => {
    if (!repositoryId || !branch) return { commit: '', entries: [] };
    try { return await nativeRequest({ action: 'native_tree', repositoryId, branch, path, member, appId }, signal); }
    catch (failure) {
      if (isRevoked(failure)) onDenied?.();
      throw failure;
    }
  }, [appId, branch, member, onDenied, repositoryId]);
  const restoring = initial?.repositoryId === repositoryId && initial.branch === branch;
  const ready = !!repositoryId && !!branch;
  return <RepositoryFilePicker key={repositoryId + ':' + branch} label={label} scope={scope} loadDirectory={load}
    repositoryLabel={repos.find(repo => repo.id === repositoryId)?.name} errorMessage={requestError || error} disabled={busy}
    acceptsFile={accept ? name => acceptsType(name, accept) : undefined}
    initialPath={restoring ? initialPath : undefined} initialSelection={restoring ? paths : undefined}
    multiple={multiple} folderOnly={folderOnly} allowRootFolder={folderOnly && ready}
    destination={ready ? restoring ? destination : destination?.split('/').at(-1) : undefined}
    onPickTemplate={onTemplate} onCancel={onCancel} onPick={selection => ready ? onPick(selection, scope) : undefined}
    onPickDraft={onDraft && (ready || member) ? () => onDraft(ready ? scope : undefined) : undefined}
    scopeControls={<div className="website-explorer-tools app-engine-picker-scope">
      <label>Repository <select disabled={busy} value={repositoryId} onChange={event => {
        setBranch(''); setBranches([]); setError(''); setRepository(Number(event.target.value));
      }}>{!repos.length && <option value={0}>No repositories available</option>}
        {repos.map(repo => <option value={repo.id} key={repo.id}>{repo.name}</option>)}</select></label>
      <label>Branch <select disabled={busy} value={branch} onChange={event => setBranch(event.target.value)}>
        {!branches.length && <option value="">No branches available</option>}
        {branches.map(name => <option key={name}>{name}</option>)}
      </select></label>
    </div>} />;
}
