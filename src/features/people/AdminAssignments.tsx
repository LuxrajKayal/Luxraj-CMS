import { useEffect, useState, type FormEvent } from 'react';
import type { Assignment } from '../../../supabase/functions/_shared/member-contracts';
import type { WebsiteControl } from '../../../supabase/functions/_shared/workspace-contracts';
import { RepositoryFilePicker } from '../website-controls/RepositoryFilePicker';
import { memberRequest, workspaceError, workspaceRequest, type Workspace } from '../workspace/api';
import '../website-controls/website-controls.css';
import {usePeopleConfirm} from './PeopleConfirm';

export function AdminAssignments({ userId }: { userId: string }) {
  const {confirm,confirmation}=usePeopleConfirm();
  const [formOpen,setFormOpen]=useState(false);
  const [apps, setApps] = useState<Assignment[]>([]);
  const [workspace, setWorkspace] = useState<Workspace>();
  const [controls, setControls] = useState<WebsiteControl[]>([]);
  const [name, setName] = useState('');
  const [application, setApplication] = useState('');
  const [inputs, setInputs] = useState('');
  const [picker, setPicker] = useState<'app' | 'inputs' | null>(null);
  const [editing, setEditing] = useState<Assignment | null>(null);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const selection = workspace?.selection;
  const repository = workspace?.repositories.find(repo => repo.id === (editing?.repository_id ?? selection?.repositoryId));
  const branch = editing?.branch ?? selection?.branch;
  const scope = branch && repository ? { repositoryId: repository.id, branch } : null;
  const browsingAllowed=!!scope && selection?.repositoryId===scope.repositoryId && selection?.branch===scope.branch;
  useEffect(() => {
    const request = new AbortController();
    memberRequest({ action: 'people_apps', userId }, request.signal).then(result => {
      if (!request.signal.aborted) setApps(result.apps);
    }).catch(failure => { if (!request.signal.aborted) setError(workspaceError(failure)); });
    return () => request.abort();
  }, [userId, reload]);
  useEffect(() => {
    const request = new AbortController();
    workspaceRequest({ action: 'load' }, request.signal).then(async result => {
      if (request.signal.aborted) return;
      setWorkspace(result);
      const selected = result.selection;
      if (selected?.branch) {
        const data = await workspaceRequest({ action: 'website_list', repositoryId: selected.repositoryId, branch: selected.branch }, request.signal);
        if (!request.signal.aborted) setControls(data.controls);
      }
    }).catch(failure => { if (!request.signal.aborted) setError(workspaceError(failure)); });
    return () => request.abort();
  }, []);

  async function selectWorkspace(repositoryId:number,branch?:string){setWorking(true);setError('');try{if(!await confirm('Switch the active repository workspace? Saved drafts are kept.'))return;const next=await workspaceRequest({action:'select',repositoryId,branch});setWorkspace(next);if(next.selection?.branch){const data=await workspaceRequest({action:'website_list',repositoryId:next.selection.repositoryId,branch:next.selection.branch});setControls(data.controls);}else setControls([]);}catch(e){setError(workspaceError(e));}finally{setWorking(false);}}
  function clear() { setEditing(null); setApplication(''); setName(''); setInputs(''); setFormOpen(false); }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scope) return;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      await memberRequest({ action: 'people_assign', userId, id: editing?.id, ...scope, name, application, inputs: inputs.split(/\r?\n/).filter(Boolean) });
      clear();
      setNotice(editing ? 'Application assignment updated.' : 'Application assigned.');
      setReload(value => value + 1);
    } catch (failure) { setError(workspaceError(failure)); }
    finally { setWorking(false); }
  }
  async function remove(app: Assignment) {
    if (!await confirm('Remove ' + app.name + ' from this user? Saved work and tasks will be kept.')) return;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      await memberRequest({ action: 'people_unassign', userId, id: app.id });
      setNotice('Application access revoked.');
      if (editing?.id === app.id) clear();
      setReload(value => value + 1);
    } catch (failure) { setError(workspaceError(failure)); }
    finally { setWorking(false); }
  }
  return <section className="people-panel">
    <h2>Application assignments</h2><button type="button" className="people-primary" disabled={!workspace||working} onClick={()=>{clear();setFormOpen(true);}}>Assign application</button>
    {!apps.length && <p>No applications are assigned. The Workstation is disabled.</p>}
    {apps.map(app => {
      return <article className="people-item" key={app.id}>
        <h3>{app.name}</h3><p><code>{app.application}</code> · {workspace?.repositories.find(r=>r.id===app.repository_id)?.name ?? 'Repository #'+app.repository_id} / {app.branch} · {app.inputs.length} assigned inputs</p>
        <div className="workspace-actions">
          <button type="button" disabled={working || !workspace?.repositories.some(r=>r.id===app.repository_id)}
            onClick={() => { setFormOpen(true); setEditing(app); setName(app.name); setApplication(app.application); setInputs(app.inputs.join('\n')); }}>Modify assignment</button>
          <button type="button" disabled={working} onClick={() => void remove(app)}>Remove assignment</button>
        </div>
      </article>;
    })}
    {formOpen&&workspace&&<div className="people-form-grid"><label>Repository<select disabled={working||!!editing} value={selection?.repositoryId??''} onChange={e=>void selectWorkspace(Number(e.target.value))}><option value="">Choose repository</option>{workspace.repositories.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label><label>Branch<select disabled={working||!selection||!!editing} value={selection?.branch??''} onChange={e=>void selectWorkspace(selection!.repositoryId,e.target.value)}><option value="">Choose branch</option>{workspace.branches.map(b=><option key={b}>{b}</option>)}</select></label>{editing&&!browsingAllowed&&scope&&<button disabled={working} onClick={()=>void selectWorkspace(scope.repositoryId,scope.branch)}>Use assignment repository and branch</button>}</div>}
    {formOpen && scope && <form onSubmit={event => void save(event)}>
      <h3>{editing ? 'Modify application assignment' : 'Assign an HTML application'}</h3>
      <p><strong>Assignment target:</strong> {repository?.name} / {scope.branch}</p>
      {!browsingAllowed && <p>Editing the original scope. Use the assignment repository and branch above to browse files. Saving does not change the target.</p>}
      {browsingAllowed && !!controls.length && <label>Use a registered control<select value="" onChange={event => {
        const control = controls.find(item => item.id === event.target.value);
        if (control) { setName(control.name); setApplication(control.application); setInputs(control.inputs.join('\n')); }
      }}><option value="">Choose a control</option>
        {controls.map(control => <option key={control.id} value={control.id}>{control.name}</option>)}
      </select></label>}
      <label>Application name<input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
      <label>HTML application path<input required value={application} onChange={event => setApplication(event.target.value)} /></label>
      <label>Authorized repository inputs (one per line)<textarea value={inputs} onChange={event => setInputs(event.target.value)} /></label>
      <div className="workspace-actions">
        <button type="button" disabled={!browsingAllowed} onClick={() => setPicker('app')}>Browse HTML applications</button>
        <button type="button" disabled={!browsingAllowed} onClick={() => setPicker('inputs')}>Browse input files</button>
        <button type="submit" disabled={working}>{editing ? 'Save assignment' : 'Assign application'}</button>
        <button type="button" disabled={working} onClick={()=>void (async()=>{if((name||application||inputs)&&!await confirm('Discard assignment changes?'))return;clear();})()}>Cancel</button>
      </div>
      {picker && <RepositoryFilePicker scope={scope} label={picker === 'app' ? 'HTML applications' : 'Allowed repository files'}
        htmlOnly={picker === 'app'} multiple={picker === 'inputs'} onCancel={() => setPicker(null)} onPick={paths => {
          if (picker === 'app') setApplication(paths[0]);
          else setInputs(current => [...new Set([...current.split(/\r?\n/).filter(Boolean), ...paths])].join('\n'));
          setPicker(null);
        }} />}
    </form>}
    {confirmation}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
