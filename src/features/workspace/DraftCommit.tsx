import { useEffect, useRef, useState } from 'react';
import { Link, useHref, useOutletContext, useSearchParams } from 'react-router';
import type { DraftCommitScope, PendingDraftCommit, StagedDraft } from '../../../supabase/functions/_shared/draft-filesystem';
import type { CommitReceipt, CommitReview, Directory, Repository } from '../../../supabase/functions/_shared/workspace-contracts';
import { ModulePanel, ModuleTopbar } from '../../shared/ui/ModuleChrome';
import { workspaceError, workspaceRequest } from './api';
import { CompareFiles } from '../file-manager/FileComparison';
import type { FilePayload, ReviewFile } from '../../../supabase/functions/_shared/workspace-contracts';
import { draftFilesEvent, draftRequest } from './draftFiles';
import { UniversalFilePicker } from '../file-manager/UniversalFilePicker';
import type { RepositoryScope } from '../file-manager/editorStorage';
import type { EditorTheme } from './EditorTheme';
import type { WorkspaceContext } from './WorkspaceLayout';

const intentKey = 'luxraj:working-commit-intent';
export type Intent = { message: string; revisions: string[] };

function readIntent(): Intent | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(intentKey) ?? 'null');
    return typeof value?.message === 'string' && Array.isArray(value.revisions) ? value : null;
  } catch { return null; }
}

export function DraftCommitControls({ files, onIntent }: { files: StagedDraft[]; onIntent?(intent: Intent): void }) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const href = useHref('/source-control/commit');
  function open() {
    setError('');
    if (onIntent) { onIntent({ message: message.trim(), revisions: files.map(file => file.revision) }); return; }
    const tab = window.open('about:blank', '_blank');
    if (!tab) { setError('Allow pop-ups for the CMS to open Repository Explorer.'); return; }
    try {
      const intent: Intent = { message: message.trim(), revisions: files.map(file => file.revision) };
      tab.sessionStorage.setItem(intentKey, JSON.stringify(intent));
      tab.opener = null;
      tab.location.replace(new URL(href, window.location.href).href);
    } catch {
      tab.close();
      setError('Repository Explorer could not open.');
    }
  }
  return <div className="commit-controls">
    <label>Commit message<textarea value={message} rows={2} maxLength={1000}
      onChange={event => setMessage(event.target.value)} /></label>
    <button type="button" disabled={!message.trim() || !files.length} onClick={open}>Commit</button>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function PendingDraftCommits({ integrated = false }: { integrated?: boolean } = {}) {
  const [pending, setPending] = useState<PendingDraftCommit[]>([]);
  useEffect(() => {
    const changes = () => void draftRequest({ action: 'fs_publish_pending' })
      .then(result => setPending(result.reviews)).catch(() => undefined);
    changes();
    window.addEventListener('focus', changes);
    window.addEventListener(draftFilesEvent, changes);
    return () => {
      window.removeEventListener('focus', changes);
      window.removeEventListener(draftFilesEvent, changes);
    };
  }, []);
  if (!pending.length) return null;
  return <ModulePanel title="Pending publication verification">
    <ul>{pending.map(item => <li key={item.id}>
      <Link target={integrated ? undefined : '_blank'} rel="noopener" to={integrated ? `/file-manager?activity=source&review=${item.id}` : `/source-control/commit?review=${item.id}`}>
        Verify {item.repository} · {item.branch}
      </Link>
    </li>)}</ul>
  </ModulePanel>;
}

function ReviewDialog({ review, busy, confirm, cancel, inspectScope }: {
  review: CommitReview; busy: boolean; confirm(): void; cancel(): void; inspectScope?: DraftCommitScope;
}) {
  const workspace = useOutletContext<WorkspaceContext | null>();
  const [selected, setSelected] = useState<ReviewFile | null>(null);
  const [retry, setRetry] = useState(0);
  const [switching, setSwitching] = useState(false);
  const needsScope = !!selected?.file?.originalBlob && !!inspectScope && (workspace?.workspace.selection?.repositoryId !== inspectScope.repositoryId || workspace?.workspace.selection?.branch !== inspectScope.branch);
  const [comparison, setComparison] = useState<{ original: FilePayload | null; proposed: FilePayload } | null>(null);
  const [inspectError, setInspectError] = useState('');
  useEffect(() => {
    if (!selected?.working || !selected.file || !inspectScope || needsScope) return;
    const controller = new AbortController(); setComparison(null); setInspectError('');
    const working = selected.working; const metadata = selected.file;
    void (async () => {
      const draft = await draftRequest({ action: 'fs_read', id: working.entryId }, controller.signal);
      if (draft.entry.generation !== working.generation || draft.file.sha256 !== metadata.sha256) throw new Error('draft_changed');
      const original = metadata.originalBlob ? (await workspaceRequest({ action: 'file_inspect', ...inspectScope, path: selected.path.split('/'), commit: review.head }, controller.signal)).original : null;
      if (metadata.originalBlob && original?.blob !== metadata.originalBlob) throw new Error('commit_file_conflict');
      if (!controller.signal.aborted) setComparison({ original, proposed: draft.file });
    })().catch(error => { if (!controller.signal.aborted) setInspectError(workspaceError(error)); });
    return () => controller.abort();
  }, [selected, inspectScope?.repositoryId, inspectScope?.branch, review.head, needsScope, retry]);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (dialog.current?.showModal) dialog.current.showModal();
    else dialog.current?.setAttribute('open', '');
  }, []);
  return <dialog ref={dialog} className="commit-dialog" aria-labelledby="draft-review-name"
    onCancel={event => { event.preventDefault(); if (!busy) cancel(); }}>
    <h2 id="draft-review-name">Confirm GitHub commit</h2>
    <dl><dt>Repository</dt><dd>{review.repository}</dd><dt>Branch</dt><dd>{review.branch}</dd>
      <dt>Reviewed head</dt><dd><code>{review.head.slice(0, 12)}</code></dd></dl>
    <pre>{review.message}</pre>
    <ul>{review.files.map(item => <li key={item.path}>
      <span>{item.path}</span> <small>{item.file?.originalBlob ? 'Update' : 'New file'} · {item.file?.size} bytes</small>
      {inspectScope && item.working && <button type="button" disabled={busy} onClick={() => { setComparison(null); setInspectError(''); setSelected(item); }}>Compare {item.path}</button>}
    </li>)}</ul>
    {selected && <section><button type="button" onClick={() => { setSelected(null); setComparison(null); setInspectError(''); }}>Close comparison</button>{needsScope && workspace && inspectScope && <><p>Select the reviewed repository and branch as the active workspace to inspect its existing file.</p><button type="button" disabled={busy || switching} onClick={() => {setSwitching(true); void workspace.select(inspectScope.repositoryId, inspectScope.branch).then(ok=>{if(ok)setRetry(v=>v+1);else setInspectError('Could not select the reviewed destination.')}).finally(()=>setSwitching(false))}}>Select reviewed destination for comparison</button></>}{inspectError && <p role="alert">{inspectError}</p>}{comparison && <CompareFiles path={selected.path} {...comparison} textDiff/>}</section>}
    <div className="workspace-actions">
      <button type="button" disabled={busy || switching} onClick={confirm}>{busy ? 'Publishing…' : 'Confirm commit'}</button>
      <button type="button" disabled={busy || switching} onClick={cancel}>Cancel review</button>
    </div>
  </dialog>;
}

export function RepositoryExplorerPage({ integrated = false, initialIntent, theme = 'dark', onClose }: { integrated?: boolean; initialIntent?: Intent; theme?: EditorTheme; onClose?(): void } = {}) {
  const [search] = useSearchParams();
  const pendingId = search.get('review');
  const [intent, setIntent] = useState<Intent | null>(() => initialIntent ?? readIntent());
  const [picker, setPicker] = useState(integrated && !pendingId);
  const [chosenScope, setChosenScope] = useState<RepositoryScope | null>(null);
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [repositoryId, setRepository] = useState(0);
  const [branches, setBranches] = useState<string[]>([]);
  const [branch, setBranch] = useState('');
  const [directory, setDirectory] = useState<string[]>([]);
  const [additional, setAdditional] = useState('');
  const [tree, setTree] = useState<Directory | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<CommitReview | null>(null);
  const [receipt, setReceipt] = useState<CommitReceipt | null>(null);
  const [pending, setPending] = useState<PendingDraftCommit | null>(null);
  const [sha, setSha] = useState('');
  const path = directory.join('/');
  useEffect(() => {
    const controller = new AbortController();
    if (pendingId) {
      draftRequest({ action: 'fs_publish_pending' }, controller.signal).then(result => {
        if (controller.signal.aborted) return;
        const item = result.reviews.find(candidate => candidate.id === pendingId);
        if (!item) throw new Error('review_expired');
        setPending(item);
        setSha(item.sha ?? '');
      }).catch(error => { if (!controller.signal.aborted) setError(workspaceError(error)); });
    } else if (intent && !integrated) {
      draftRequest({ action: 'fs_publish_repositories' }, controller.signal)
        .then(result => { if (!controller.signal.aborted) setRepositories(result.repositories); })
        .catch(error => { if (!controller.signal.aborted) setError(workspaceError(error)); });
    }
    return () => controller.abort();
  }, [intent, pendingId, integrated]);
  useEffect(() => {
    if (integrated || !repositoryId) return;
    const controller = new AbortController();
    draftRequest({ action: 'fs_publish_branches', repositoryId }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setBranches(result.branches); })
      .catch(error => { if (!controller.signal.aborted) setError(workspaceError(error)); });
    return () => controller.abort();
  }, [repositoryId, integrated]);
  useEffect(() => {
    if (integrated || !repositoryId || !branch) return;
    const controller = new AbortController();
    setTree(null);
    draftRequest({ action: 'fs_publish_tree', repositoryId, branch, directory: path ? path.split('/') : [] }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setTree(result); })
      .catch(error => { if (!controller.signal.aborted) setError(workspaceError(error)); });
    return () => controller.abort();
  }, [repositoryId, branch, path, integrated]);

  async function run(operation: () => Promise<void>) {
    setError('');
    setBusy(true);
    try { await operation(); }
    catch (error) { setError(workspaceError(error)); }
    finally { setBusy(false); }
  }
  function completed(result: CommitReceipt, scope: DraftCommitScope, reviewId: string, repository: string) {
    setReview(null);
    setReceipt(result);
    setIntent(null);
    sessionStorage.removeItem(intentKey);
    setPending(result.cleanupPending ? { ...scope, id: reviewId, repository, sha: result.sha } : null);
    setSha(result.sha);
  }
  async function confirm(active: CommitReview) {
    await run(async () => {
      try {
        const result = await draftRequest({ action: 'fs_publish_confirm', repositoryId, branch, reviewId: active.id });
        completed(result, { repositoryId, branch }, active.id, active.repository);
      } catch (error) {
        setReview(null);
        if (error instanceof Error && ['commit_unknown', 'unavailable'].includes(error.message)) {
          setPending({ id: active.id, repositoryId, branch, repository: active.repository, sha: null });
          setIntent(null);
          sessionStorage.removeItem(intentKey);
        }
        throw error;
      }
    });
  }

  return <div className="module-stack workspace">
    <ModuleTopbar title={integrated ? 'Commit destination and review' : 'Repository Explorer'}>{integrated ? <button type="button" disabled={busy || !!review} onClick={onClose}>Back to staged files</button> : <Link to="/source-control">Back to Source Control</Link>}</ModuleTopbar>
    {error && <p className="module-body" role="alert">{error}
      {pendingId && !pending && <> <Link to={'/source-control/repository-changes?recover=' + pendingId}>Open repository-bound review</Link></>}</p>}
    {!intent && !pendingId && !pending && !receipt && <p className="module-body">Stage files and press Commit in Source Control to choose a destination.</p>}
    {integrated && intent && !pendingId && <ModulePanel title="Commit destination">
      <button type="button" disabled={busy || !!review} onClick={() => setPicker(true)}>{chosenScope ? chosenScope.repository + ' / ' + chosenScope.branch + ' / ' + (path || '/') : 'Choose repository, branch and folder…'}</button>
      {picker && <UniversalFilePicker mode="folder" repositoryOnly theme={theme} initial={chosenScope ? { provider: 'repository', scope: chosenScope, path: directory } : undefined}
        onCancel={() => setPicker(false)} onPick={location => { if (location.provider !== 'repository') return; setChosenScope(location.scope); setRepository(location.scope.repositoryId); setBranch(location.scope.branch); setDirectory(location.path); setAdditional(''); setPicker(false); }}/>} 
      {chosenScope && <div className="workspace-actions"><label>New subfolder path (optional)<input value={additional} disabled={busy || !!review} onChange={event => setAdditional(event.target.value)}/></label>
        <button type="button" disabled={busy || !!review} onClick={() => void run(async () => setReview(await draftRequest({ action: 'fs_publish_review', repositoryId, branch, directory: [...directory, ...(additional ? additional.split('/') : [])], ...intent })))}>Review commit</button></div>}
    </ModulePanel>}
    {!integrated && intent && !pendingId && <ModulePanel title="Commit destination">
      <div className="workspace-actions">
        <label>Repository <select value={repositoryId} disabled={busy} onChange={event => {
          setRepository(Number(event.target.value)); setBranches([]); setBranch(''); setDirectory([]); setTree(null); setError('');
        }}>
          <option value={0}>Choose repository</option>{repositories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Branch <select value={branch} disabled={!branches.length || busy} onChange={event => {
          setBranch(event.target.value); setDirectory([]); setTree(null); setError('');
        }}>
          <option value="">Choose branch</option>{branches.map(item => <option key={item}>{item}</option>)}
        </select></label>
      </div>
      {!!branch && <nav aria-label="Repository destination" className="draft-breadcrumbs">
        <button type="button" disabled={!directory.length} onClick={() => setDirectory([])}>Repository root</button>
        {directory.map((name, index) => <button type="button" key={index} disabled={index === directory.length - 1}
          onClick={() => setDirectory(directory.slice(0, index + 1))}>{name}</button>)}
      </nav>}
      <ul className="source-tree">{tree?.entries.filter(entry => entry.kind === 'folder').map(folder =>
        <li key={folder.name}><button type="button" onClick={() => setDirectory([...directory, folder.name])}>{folder.name}</button></li>)}</ul>
      {tree && <div className="workspace-actions">
        <label>New subfolder path (optional)<input value={additional} onChange={event => setAdditional(event.target.value)} /></label>
        <button type="button" disabled={busy} onClick={() => void run(async () =>
          setReview(await draftRequest({ action: 'fs_publish_review', repositoryId, branch,
            directory: [...directory, ...(additional ? additional.split('/') : [])], ...intent })))}>Review commit</button>
      </div>}
    </ModulePanel>}
    {review && <ReviewDialog review={review} busy={busy} inspectScope={integrated ? { repositoryId, branch } : undefined} confirm={() => void confirm(review)} cancel={() => void run(async () => {
      await draftRequest({ action: 'fs_publish_cancel', reviewId: review.id });
      setReview(null);
    })} />}
    {receipt && <p className="module-body" role="status">Published <a target="_blank" rel="noreferrer"
      href={receipt.url}>{receipt.sha.slice(0, 12)}</a>.
      {receipt.cleanupPending && ' Draft verification or cleanup is pending.'}
      {!!receipt.retained && ' Newer unpublished draft content was kept.'}</p>}
    {pending && <ModulePanel title="Verify publication">
      <p>{pending.repository} · {pending.branch}</p>
      <label>GitHub commit SHA<input value={sha} onChange={event => setSha(event.target.value)} maxLength={40} /></label>
      <button type="button" disabled={busy || !/^[a-f\d]{40}$/i.test(sha.trim())} onClick={() => void run(async () => {
        const result = await draftRequest({ action: 'fs_publish_reconcile', repositoryId: pending.repositoryId,
          branch: pending.branch, reviewId: pending.id, sha: sha.trim().toLowerCase() });
        completed(result, pending, pending.id, pending.repository);
      })}>Verify and clean up drafts</button>
      {!pending.sha && <button type="button" disabled={busy} onClick={() => {
        if (!window.confirm('Release this review after checking that the GitHub commit did not happen?')) return;
        void run(async () => {
          await draftRequest({ action: 'fs_publish_release', repositoryId: pending.repositoryId, branch: pending.branch, reviewId: pending.id });
          setPending(null);
        });
      }}>Release unchanged review</button>}
    </ModulePanel>}
  </div>;
}
