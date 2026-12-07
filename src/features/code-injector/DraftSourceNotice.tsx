import { lazy, Suspense, useEffect, useState } from 'react';
import type { DraftFile } from '../../../supabase/functions/_shared/draft-filesystem';
import { workspaceError } from '../workspace/api';
import { draftFilesEvent, draftRequest, readDraftText } from '../workspace/draftFiles';

const MonacoDiff = lazy(() => import('../workspace/MonacoViews').then(module => ({ default: module.MonacoDiff })));

export function DraftSourceNotice({ opened }: { opened: DraftFile }) {
  const { id, generation, name } = opened.entry;
  const [latest, setLatest] = useState('');
  const [dismissed, setDismissed] = useState('');
  const [source, setSource] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      if (document.visibilityState === 'hidden') return;
      try {
        const { entry } = await draftRequest({ action: 'fs_stat', id }, controller.signal);
        if (!controller.signal.aborted) setLatest(entry.generation === generation ? '' : entry.generation ?? '');
      } catch (error) {
        if (!controller.signal.aborted && error instanceof Error && error.message === 'draft_missing') setLatest('deleted');
      }
    }
    void check();
    const timer = window.setInterval(check, 8000);
    window.addEventListener(draftFilesEvent, check);
    window.addEventListener('focus', check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener(draftFilesEvent, check);
      window.removeEventListener('focus', check);
    };
  }, [id, generation]);
  async function inspect() {
    try { setSource(readDraftText(await draftRequest({ action: 'fs_read', id })).source); }
    catch (error) { setError(workspaceError(error)); }
  }
  return <>
    {latest && latest !== dismissed && <div className="workspace-actions" role="status">
      {latest === 'deleted' ? 'The source draft was deleted.' : 'The source Origin changed in another session.'}
      <button type="button" onClick={() => setDismissed(latest)}>Dismiss</button>
      {latest !== 'deleted' && <button type="button" onClick={() => void inspect()}>Inspect Changes</button>}
    </div>}
    {error && <p role="alert">{error}</p>}
    {source !== null && <>
      <button type="button" onClick={() => setSource(null)}>Close comparison</button>
      <Suspense fallback={<p role="status">Loading comparison…</p>}>
        <MonacoDiff path={name} original={readDraftText(opened).source} proposed={source} />
      </Suspense>
    </>}
  </>;
}
