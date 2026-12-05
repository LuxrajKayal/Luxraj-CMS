import { useState } from 'react';
import { Folder, File, Plus, X } from 'lucide-react';
import { PersonAvatar } from '../people/MemberWorkspace';
import { RepositoryFilePicker } from '../website-controls/RepositoryFilePicker';
import { AppTopbar, useUnsavedPreview } from './PreviewChrome';
import { emptyAssignment, inputRepository, inputScope, loadInputFolder, previewMembers, type PreviewApp, type PreviewAssignment } from './previewData';

const loadAssignmentFolder = (path: string) => loadInputFolder(path);

export function AppAssignments({ apps, assignments, save }: {
  apps: PreviewApp[]; assignments: Record<string, PreviewAssignment>; save(id: string, assignment: PreviewAssignment): void;
}) {
  const [query, setQuery] = useState('');
  const [member, setMember] = useState(previewMembers[0]);
  const [editing, setEditing] = useState(assignments[member.id] ?? emptyAssignment);
  const [picker, setPicker] = useState<'file' | 'folder'>();
  const [notice, setNotice] = useState('');
  const saved = assignments[member.id] ?? emptyAssignment;
  const dirty = editing !== saved;
  const discard = 'Discard unsaved assignment changes?';
  useUnsavedPreview(dirty, discard);

  function toggleApp(id: string) {
    setNotice('');
    setEditing(current => ({ ...current, appIds: current.appIds.includes(id) ? current.appIds.filter(item => item !== id) : [...current.appIds, id] }));
  }
  function pickPaths(paths: string[]) {
    if (!picker) return;
    const unique = paths.filter(path => !editing.access.some(rule => rule.path === path && rule.kind === picker));
    if (unique.length) { setEditing({ ...editing, access: [...editing.access, ...unique.map(path => ({ path, kind: picker }))] }); setNotice(''); }
    setPicker(undefined);
  }

  return <>
    <AppTopbar title="Assign Apps" back="/app-engine" />
    <div className="app-engine-body app-engine-assignment">
      <section className="app-engine-panel">
        <h2>Members</h2>
        <input type="search" aria-label="Search members" placeholder="Search members" value={query} onChange={event => setQuery(event.target.value)} />
        <div className="app-engine-member-list">
          {previewMembers.filter(item => (item.name + ' ' + item.role).toLowerCase().includes(query.trim().toLowerCase())).map(item =>
            <button key={item.id} type="button" aria-pressed={member.id === item.id} onClick={() => {
              if (item.id === member.id || (dirty && !window.confirm(discard))) return;
              setMember(item); setEditing(assignments[item.id] ?? emptyAssignment); setNotice('');
            }}><span aria-hidden="true"><PersonAvatar name={item.name} /></span><span><strong>{item.name}</strong><small>{item.role}</small></span></button>)}
        </div>
      </section>
      <section className="app-engine-panel">
        <h2>Assign Apps to Member</h2>
        <div className="app-engine-member"><PersonAvatar name={member.name} /><span><strong>{member.name}</strong><small>{member.role}</small></span></div>
        <fieldset className="app-engine-checks"><legend>Available Apps</legend>
          {apps.map(app => <label key={app.id}><input type="checkbox" checked={editing.appIds.includes(app.id)}
            onChange={() => toggleApp(app.id)} /> {app.name}</label>)}
          {!apps.length && <p>No installed apps.</p>}
        </fieldset>
        <section>
          <h3>Assigned Apps</h3>
          <div className="app-engine-chips">
            {apps.filter(app => editing.appIds.includes(app.id)).map(app => <button type="button" key={app.id}
              aria-label={'Remove assignment for ' + app.name} onClick={() => toggleApp(app.id)}>{app.name}<X size={15} /></button>)}
            {!editing.appIds.length && <p>No apps selected.</p>}
          </div>
        </section>
        <section>
          <h3>Authorized Repository Access</h3>
          <div className="app-engine-actions">
            <button type="button" onClick={() => setPicker('file')}><Plus size={16} /> Add files</button>
            <button type="button" onClick={() => setPicker('folder')}><Plus size={16} /> Add folder</button>
          </div>
          {!!editing.access.length && <ul className="app-engine-file-list">
            {editing.access.map(rule => <li key={rule.kind + ':' + rule.path}>
              {rule.kind === 'folder' ? <Folder size={18} /> : <File size={18} />}
              <span>{rule.path}</span><button type="button" className="app-engine-icon-button" aria-label={'Remove repository access to ' + rule.path}
                onClick={() => { setEditing({ ...editing, access: editing.access.filter(item => item !== rule) }); setNotice(''); }}><X size={17} /></button>
            </li>)}
          </ul>}
        </section>
        {notice && <p role="status" className="app-engine-status">{notice}</p>}
        <footer className="app-engine-actions app-engine-assignment-footer">
          <button type="button" disabled={!editing.appIds.length} onClick={() => {
            setEditing({ ...editing, appIds: [] }); setNotice('');
          }}>Remove All</button>
          <button type="button" disabled={!dirty} onClick={() => { setEditing(saved); setNotice(''); }}>Cancel</button>
          <button type="button" className="app-engine-primary" disabled={!dirty} onClick={() => {
            save(member.id, editing); setNotice('Assignments saved in the preview.');
          }}>Save</button>
        </footer>
      </section>
    </div>
    {picker && <RepositoryFilePicker scope={inputScope} repositoryLabel={inputRepository} loadDirectory={loadAssignmentFolder}
      label={picker === 'folder' ? 'Authorize repository folder' : 'Authorize repository files'}
      multiple={picker === 'file'} folderOnly={picker === 'folder'}
      onPick={pickPaths} onCancel={() => setPicker(undefined)} />}
  </>;
}
