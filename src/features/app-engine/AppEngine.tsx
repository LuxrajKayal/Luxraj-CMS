import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pencil, Play, Plus, Trash2, Users } from 'lucide-react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router';
import { useAuth } from '../../core/auth/AuthProvider';
import { usePeopleConfirm } from '../people/PeopleConfirm';
import { AppEditor, InstalledAppIcon } from './AppEditor';
import { AppAssignments } from './AppAssignments';
import { AppExecution } from './AppExecution';
import { AppTopbar } from './PreviewChrome';
import type { NativeApp } from '../../../supabase/functions/_shared/native-app-contracts';
import { nativeRequest, removePreferences } from './native-client';
import { removeSandboxStorage } from '../website-controls/sandbox-storage';
import { removeSandboxDatabases } from '../website-controls/sandbox-idb-host';
import { workspaceError } from '../workspace/api';
import '../website-controls/website-controls.css';
import './app-engine.css';

const adminPath = '/app-engine';
const memberPath = '/member/app-engine';

function AppEngineHome() {
  const cards = [
    { title: 'Create App', detail: 'Add an icon and application source files', path: 'create', icon: Plus },
    { title: 'Run App', detail: 'Open and manage installed applications', path: 'run', icon: Play },
    { title: 'Assign Apps to Members', detail: 'Manage application and repository access', path: 'assign', icon: Users },
  ];
  return <>
    <AppTopbar title="App Engine" />
    <nav aria-label="App Engine pages" className="app-engine-cards app-engine-body">
      {cards.map(({ title, detail, path, icon: Icon }) => <Link key={path} to={adminPath + '/' + path} className={'app-engine-card app-engine-card--' + path}>
        <span className="app-engine-card-icon"><Icon size={28} aria-hidden="true" /></span>
        <span><strong>{title}</strong><small>{detail}</small></span>
      </Link>)}
    </nav>
  </>;
}

function DescriptionEditor({ app, save, close }: { app: NativeApp; save(description: string): Promise<void>; close(): void }) {
  const [description, setDescription] = useState(app.description);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="app-engine-description" onSubmit={async event => {
    event.preventDefault();
    setBusy(true); setError('');
    try { await save(description.trim()); close(); }
    catch (failure) { setError(workspaceError(failure)); }
    finally { setBusy(false); }
  }}>
    <label>Description<textarea autoFocus rows={2} maxLength={2000} disabled={busy} value={description} onChange={event => setDescription(event.target.value)} /></label>
    {error && <p role="alert">{error}</p>}
    <div className="app-engine-actions"><button type="button" disabled={busy} onClick={close}>Cancel</button><button disabled={busy} className="app-engine-primary">Save description</button></div>
  </form>;
}

function AppList({ apps, member, notice, update, remove }: {
  apps: NativeApp[]; member: boolean; notice?: string; update(app: NativeApp): void; remove(app: NativeApp): Promise<void>;
}) {
  const [editing, setEditing] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const { confirm, confirmation } = usePeopleConfirm();
  const base = member ? memberPath : adminPath + '/run';
  return <>
    <AppTopbar title={member ? 'Assigned Apps' : 'Run Apps'} back={member ? '/member/dashboard' : adminPath} />
    <div className="app-engine-body app-engine-list">
      {notice && <p role="status" className="app-engine-status">{notice}</p>}
      {error && <p role="alert" className="app-engine-error">{error}</p>}
      {!apps.length && <p>{member ? 'No native applications are assigned.' : 'No apps installed.'}</p>}
      {apps.map(app => <article className="app-engine-row" key={app.id}>
        <InstalledAppIcon app={app} member={member} />
        <div className="app-engine-row-details">
          <h2>{app.name}</h2>
          {editing === app.id ? <DescriptionEditor app={app} close={() => setEditing('')} save={async description => {
            const result = await nativeRequest({ action: 'native_description', id: app.id, description });
            update(result.app);
          }} /> : <div className="app-engine-row-description">
            {app.description && <p>{app.description}</p>}
            {!member && <button type="button" className="app-engine-text-button" onClick={() => setEditing(app.id)}
              aria-label={'Edit description for ' + app.name}>{app.description ? 'Edit description' : 'Add description'}</button>}
          </div>}
        </div>
        <div className="app-engine-actions">
          <Link className="app-engine-button app-engine-primary" to={base + '/' + app.id} aria-label={'Run ' + app.name}><Play size={17} /> Run</Link>
          {!member && <>
            <Link className="app-engine-button app-engine-icon-button" to={adminPath + '/modify/' + app.id} aria-label={'Modify ' + app.name} title="Modify"><Pencil size={18} /></Link>
            <button type="button" disabled={deleting} className="app-engine-danger app-engine-icon-button" aria-label={'Delete ' + app.name} title="Delete" onClick={async () => {
              if (!await confirm('Delete “' + app.name + '” and revoke its assignments? This removes its installed files from the CMS repository.')) return;
              setDeleting(true); setError('');
              try { await remove(app); } catch (failure) { setError(workspaceError(failure)); }
              finally { setDeleting(false); }
            }}><Trash2 size={18} /></button>
          </>}
        </div>
      </article>)}
    </div>
    {confirmation}
  </>;
}

function AppById({ apps, fallback, children }: { apps: NativeApp[]; fallback: string; children(app: NativeApp): ReactNode }) {
  const { id } = useParams();
  const app = apps.find(item => item.id === id);
  return app ? children(app) : <Navigate to={fallback} replace />;
}

function AppEngineRoutes({ member, userId, independent }: { member: boolean; userId: string; independent: boolean }) {
  const navigate = useNavigate();
  const [apps, setApps] = useState<NativeApp[]>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const refreshGeneration = useRef(0);
  const launcher = member ? memberPath : adminPath + '/run';

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const generation = ++refreshGeneration.current;
    try {
      const result = await nativeRequest({ action: 'native_list', member }, signal);
      if (!signal?.aborted && generation === refreshGeneration.current) {
        setApps(result.apps); setPending(result.pending); setError('');
      }
    } catch (failure) {
      if (signal?.aborted || generation !== refreshGeneration.current) return;
      if (failure instanceof Error && ['member_forbidden', 'forbidden'].includes(failure.message)) setApps([]);
      setError(workspaceError(failure));
    }
  }, [member]);
  useEffect(() => {
    const request = new AbortController();
    const check = () => { if (!document.hidden) void refresh(request.signal); };
    void refresh(request.signal);
    const interval = (member || pending) ? window.setInterval(check, 12000) : undefined;
    window.addEventListener('focus', check);
    return () => { request.abort(); window.clearInterval(interval); window.removeEventListener('focus', check); };
  }, [member, pending, refresh]);
  const revoke = useCallback((id: string) => {
    setApps(current => current?.filter(app => app.id !== id));
    setNotice('Application access has been revoked.');
    navigate(launcher, { replace: true });
    void refresh();
  }, [launcher, navigate, refresh]);

  function update(app: NativeApp) {
    refreshGeneration.current++;
    setApps(current => [...(current ?? []).filter(item => item.id !== app.id), app].sort((a, b) => a.name.localeCompare(b.name)));
  }
  async function remove(app: NativeApp) {
    await nativeRequest({ action: 'native_delete', id: app.id, revision: app.revision });
    refreshGeneration.current++;
    setApps(current => current?.filter(item => item.id !== app.id));
    removePreferences(userId, app.id);
    try { removeSandboxStorage([userId, 'app-engine', app.id]); } catch { /* Local browser storage may be unavailable. */ }
    try {
      await removeSandboxDatabases([userId, 'app-engine', app.id]);
      setNotice('Application deleted.');
    } catch { setNotice('Application deleted. Close other running instances to finish local database cleanup.'); }
  }
  function save(app: NativeApp) {
    update(app);
    setNotice('Application saved.');
    navigate(launcher);
  }

  const available = apps ?? [];
  const loading = !apps && !error;
  const waits = (element: ReactNode) => loading || (!apps && error) ? null : element;
  const execution = waits(<AppById apps={available} fallback={launcher}>{app => <AppExecution key={app.id} app={app}
    back={launcher} member={member} userId={userId} revoke={revoke} independent={independent} />}</AppById>);
  const launcherPage = waits(<AppList apps={available} member={member} notice={notice} update={update} remove={remove} />);

  return <section className="app-engine" aria-label="App Engine">
    {error && <p role="alert" className="app-engine-error">{error} <button type="button" onClick={() => void refresh()}>Retry</button></p>}
    {loading && <p role="status" className="app-engine-body">Loading applications…</p>}
    {pending && <p role="status" className="app-engine-status">An application change is awaiting GitHub reconciliation.</p>}
    <Routes>
      {member ? <>
        <Route index element={launcherPage} />
        <Route path=":id" element={execution} />
      </> : <>
        <Route index element={<AppEngineHome />} />
        <Route path="create" element={<AppEditor userId={userId} save={save} />} />
        <Route path="run" element={launcherPage} />
        <Route path="run/:id" element={execution} />
        <Route path="modify/:id" element={waits(<AppById apps={available} fallback={launcher}>{app => <AppEditor key={app.id}
          app={app} userId={userId} save={save} />}</AppById>)} />
        <Route path="assign" element={waits(<AppAssignments apps={available} />)} />
      </>}
      <Route path="*" element={<Navigate to={member ? memberPath : adminPath} replace />} />
    </Routes>
  </section>;
}

export default function AppEngine({ member = false, independent = false }: { member?: boolean; independent?: boolean }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return <AppEngineRoutes key={userId} member={member} userId={userId} independent={independent} />;
}
