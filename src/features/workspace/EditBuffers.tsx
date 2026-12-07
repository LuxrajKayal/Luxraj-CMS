import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../../core/auth/AuthProvider';
import { emptyEditorSession, hasUnsavedEditorContent, type UnifiedEditorSession } from './editorSession';
import type { DraftFile } from '../../../supabase/functions/_shared/draft-filesystem';

export type EditBuffer = { source: string; commit: string; revision: string | null; baseline?: DraftFile };
export type EditorPosition = {
  selection: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number };
  scrollTop: number; scrollLeft: number;
};
export type WorkspaceView = {
  file: string[] | null;
  diff: string | null;
  historyDiff: { sha: string; path: string } | null;
  tab: 'changes' | 'history';
  showFiles: boolean; showChanges: boolean; focus: boolean;
  changesSide?: 'left' | 'right';
};
type Snapshot = {
  buffers: Record<string, EditBuffer>;
  views: Record<string, WorkspaceView>;
  positions: Record<string, EditorPosition>;
  editing: Record<string, boolean>;
  draftLinks: Record<string, string>;
  unified: UnifiedEditorSession;
};
const prefix = 'luxraj-cms-editor-session-v1:';
const empty = (): Snapshot => ({ buffers: {}, views: {}, positions: {}, editing: {}, draftLinks: {}, unified: emptyEditorSession() });
const storageKey = (userId: string) => prefix + userId;

export function readEditorRecovery(userId: string): Snapshot {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(storageKey(userId)) || 'null');
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const object = (field: string) => value[field] && typeof value[field] === 'object' &&
        !Array.isArray(value[field]) ? value[field] : {};
      return { buffers: object('buffers'), views: object('views'),
        positions: object('positions'), editing: object('editing'), draftLinks: object('draftLinks'),
        unified: Array.isArray(value.unified?.documents) ? { ...emptyEditorSession(), ...value.unified } : emptyEditorSession() };
    }
  } catch {
    // Session storage might be unavailable or a previous snapshot corrupted.
  }
  return empty();
}

const Context = createContext<{
  buffers: Snapshot['buffers'];
  put(key: string, buffer: EditBuffer): void;
  remove(key: string, expected?: EditBuffer): void;
  views: Snapshot['views'];
  putView(key: string, view: WorkspaceView): void;
  positions: Snapshot['positions'];
  putPosition(key: string, position: EditorPosition): void;
  editing: Snapshot['editing'];
  setEditing(key: string, enabled: boolean): void;
  draftLinks: Snapshot['draftLinks'];
  linkDraft(key: string, id: string | null): void;
  recoveryError: boolean;
  unified: UnifiedEditorSession;
  setUnified(update: (current: UnifiedEditorSession) => UnifiedEditorSession): void;
} | null>(null);

function SessionBuffers({ userId, children }: { userId: string | null; children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<Snapshot>(() => userId ? readEditorRecovery(userId) : empty());
  const [recoveryError, setRecoveryError] = useState(false);
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const flush = useCallback(() => {
    if (!userId) return;
    try {
      window.sessionStorage.setItem(storageKey(userId), JSON.stringify(latest.current));
      setRecoveryError(false);
    } catch {
      setRecoveryError(true);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const timeout = window.setTimeout(flush, 250);
    return () => window.clearTimeout(timeout);
  }, [userId, snapshot, flush]);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      flush();
      if (Object.keys(latest.current.buffers).length || hasUnsavedEditorContent(latest.current.unified)) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [flush]);

  const put = useCallback((key: string, buffer: EditBuffer) => {
    setSnapshot(current => ({ ...current, buffers: { ...current.buffers, [key]: buffer } }));
  }, []);
  const remove = useCallback((key: string, expected?: EditBuffer) => {
    setSnapshot(current => {
      if (!current.buffers[key] || (expected && current.buffers[key] !== expected)) return current;
      const buffers = { ...current.buffers };
      delete buffers[key];
      return { ...current, buffers };
    });
  }, []);
  const putView = useCallback((key: string, view: WorkspaceView) => {
    setSnapshot(current => ({ ...current, views: { ...current.views, [key]: view } }));
  }, []);
  const putPosition = useCallback((key: string, position: EditorPosition) => {
    setSnapshot(current => ({ ...current, positions: { ...current.positions, [key]: position } }));
  }, []);
  const setEditing = useCallback((key: string, enabled: boolean) => {
    setSnapshot(current => ({ ...current, editing: { ...current.editing, [key]: enabled } }));
  }, []);
  const linkDraft = useCallback((key: string, id: string | null) => {
    setSnapshot(current => {
      const draftLinks = { ...current.draftLinks };
      if (id) draftLinks[key] = id;
      else delete draftLinks[key];
      return { ...current, draftLinks };
    });
  }, []);

  const setUnified = useCallback((update: (current: UnifiedEditorSession) => UnifiedEditorSession) => {
    setSnapshot(current => ({ ...current, unified: update(current.unified) }));
  }, []);
  // Existing injector/review consumers still recognize an open unsaved editor document.
  const visibleBuffers = { ...snapshot.buffers };
  for (const item of snapshot.unified.documents) {
    if (item.current === item.document.source) continue;
    const doc = item.document;
    const key = doc.provider === 'repository' ? JSON.stringify([doc.location.scope.repositoryId, doc.location.scope.branch, doc.location.path.join('/')]) : doc.id;
    visibleBuffers[key] = { source: item.current, commit: doc.provider === 'repository' ? doc.version.commit : '', revision: null,
      ...(doc.provider === 'draft' ? { baseline: doc.draft } : {}) };
  }
  return <Context.Provider value={{
    buffers: visibleBuffers, put, remove, views: snapshot.views, putView,
    positions: snapshot.positions, putPosition, editing: snapshot.editing, setEditing, draftLinks: snapshot.draftLinks,
    linkDraft, recoveryError, unified: snapshot.unified, setUnified,
  }}>{children}</Context.Provider>;
}

export function EditBuffers({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const previousUser = useRef<string | null>(userId);
  useEffect(() => {
    if (previousUser.current && previousUser.current !== userId) {
      try { window.sessionStorage.removeItem(storageKey(previousUser.current)); } catch { /* unavailable */ }
    }
    previousUser.current = userId;
  }, [userId]);
  return <SessionBuffers key={userId ?? 'signed-out'} userId={userId}>{children}</SessionBuffers>;
}

export function useEditBuffers() {
  const buffers = useContext(Context);
  if (!buffers) throw new Error('Edit buffers are unavailable.');
  return buffers;
}
