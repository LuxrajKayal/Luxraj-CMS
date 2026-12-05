import { useState, type ReactNode } from 'react';
import { Pencil, Play, Plus, Trash2, Users } from 'lucide-react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router';
import { useAuth } from '../../core/auth/AuthProvider';
import { usePeopleConfirm } from '../people/PeopleConfirm';
import { AppEditor, AppIcon } from './AppEditor';
import { AppAssignments } from './AppAssignments';
import { AppExecution } from './AppExecution';
import { AppTopbar } from './PreviewChrome';
import { emptyAssignment, initialApps, initialAssignment, initialDrafts, type PreviewApp } from './previewData';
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

function DescriptionEditor({ app, save, close }: { app: PreviewApp; save(description: string): void; close(): void }) {
  const [description, setDescription] = useState(app.description);
  return <form className="app-engine-description" onSubmit={event => { event.preventDefault(); save(description.trim()); }}>
    <label>Description<textarea autoFocus rows={2} value={description} onChange={event => setDescription(event.target.value)} /></label>
    <div className="app-engine-actions"><button type="button" onClick={close}>Cancel</button><button className="app-engine-primary">Save description</button></div>
  </form>;
}

function AppList({ apps, member, notice, update, remove }: {
  apps: PreviewApp[]; member: boolean; notice?: string; update(app: PreviewApp): void; remove(id: string): void;
}) {
  const [editing, setEditing] = useState('');
  const { confirm, confirmation } = usePeopleConfirm();
  const base = member ? memberPath : adminPath + '/run';
  return <>
    <AppTopbar title={member ? 'Assigned Apps' : 'Run Apps'} back={member ? '/member/dashboard' : adminPath} />
    <div className="app-engine-body app-engine-list">
      {notice && <p role="status" className="app-engine-status">{notice}</p>}
      {!apps.length && <p>{member ? 'No native applications are assigned.' : 'No apps installed.'}</p>}
      {apps.map(app => <article className="app-engine-row" key={app.id}>
        <AppIcon file={app.icon} />
        <div className="app-engine-row-details">
          <h2>{app.name}</h2>
          {editing === app.id ? <DescriptionEditor app={app} close={() => setEditing('')} save={description => {
            update({ ...app, description }); setEditing('');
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
            <button type="button" className="app-engine-danger app-engine-icon-button" aria-label={'Delete ' + app.name} title="Delete" onClick={async () => {
              if (await confirm('Remove “' + app.name + '” from this preview and clear its preview assignments?')) remove(app.id);
            }}><Trash2 size={18} /></button>
          </>}
        </div>
      </article>)}
    </div>
    {confirmation}
  </>;
}

function AppById({ apps, fallback, children }: { apps: PreviewApp[]; fallback: string; children(app: PreviewApp): ReactNode }) {
  const { id } = useParams();
  const app = apps.find(item => item.id === id);
  return app ? children(app) : <Navigate to={fallback} replace />;
}

function AppEnginePreview({ member, userId }: { member: boolean; userId: string }) {
  const navigate = useNavigate();
  const [apps, setApps] = useState(initialApps);
  const [assignments, setAssignments] = useState({ riya: initialAssignment, neha: emptyAssignment, amit: emptyAssignment });
  const [drafts, setDrafts] = useState(initialDrafts);
  const [notice, setNotice] = useState('');
  const available = member ? apps.filter(app => initialAssignment.appIds.includes(app.id)) : apps;
  const launcher = member ? memberPath : adminPath + '/run';

  function update(app: PreviewApp) { setApps(current => current.map(item => item.id === app.id ? app : item)); }
  function remove(id: string) {
    setApps(current => current.filter(app => app.id !== id));
    setAssignments(current => Object.fromEntries(Object.entries(current).map(([key, assignment]) =>
      [key, { ...assignment, appIds: assignment.appIds.filter(appId => appId !== id) }])) as typeof current);
    setNotice('Application removed from the preview.');
  }
  function save(app: PreviewApp) {
    if (apps.some(item => item.id === app.id)) update(app);
    else setApps(current => [...current, app]);
    setNotice('Application saved in the preview.');
    navigate(launcher);
  }

  const execution = <AppById apps={available} fallback={launcher}>{app => <AppExecution key={app.id} app={app}
    back={launcher} member={member} access={member ? initialAssignment.access : undefined}
    drafts={drafts} addDraft={draft => setDrafts(current => [...current, draft])} />}</AppById>;
  const launcherPage = <AppList apps={available} member={member} notice={notice} update={update} remove={remove} />;

  return <section className="app-engine" aria-label="App Engine interface preview">
    <Routes>
      {member ? <>
        <Route index element={launcherPage} />
        <Route path=":id" element={execution} />
      </> : <>
        <Route index element={<AppEngineHome />} />
        <Route path="create" element={<AppEditor apps={apps} userId={userId} save={save} />} />
        <Route path="run" element={launcherPage} />
        <Route path="run/:id" element={execution} />
        <Route path="modify/:id" element={<AppById apps={apps} fallback={launcher}>{app => <AppEditor key={app.id}
          app={app} apps={apps} userId={userId} save={save} />}</AppById>} />
        <Route path="assign" element={<AppAssignments apps={apps} assignments={assignments}
          save={(id, assignment) => setAssignments(current => ({ ...current, [id]: assignment }))} />} />
      </>}
      <Route path="*" element={<Navigate to={member ? memberPath : adminPath} replace />} />
    </Routes>
  </section>;
}

export default function AppEngine({ member = false }: { member?: boolean }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return <AppEnginePreview key={userId} member={member} userId={userId} />;
}
