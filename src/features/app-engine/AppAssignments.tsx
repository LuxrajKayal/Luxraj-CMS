import { useEffect, useState } from 'react';
import { Folder, File, Plus, X } from 'lucide-react';
import { PersonAvatar } from '../people/MemberWorkspace';
import { roleName } from '../people/AccountDetails';
import { AppTopbar, useUnsavedApp } from './PreviewChrome';
import type { NativeApp, NativeAssignment, NativeMember, NativeScope } from '../../../supabase/functions/_shared/native-app-contracts';
import { UniversalDraftExplorer } from './UniversalDraftExplorer';
import { useAuth } from '../../core/auth/AuthProvider';
import { mockR2Bucket,mockR2Prefixes,validRelativePath } from '../../../supabase/functions/_shared/universal-drafts';
import type { DraftTarget } from './draft-transport';
import { NativePicker } from './NativePicker';
import { nativeRequest } from './native-client';
import { workspaceError } from '../workspace/api';
const emptyAssignment: NativeAssignment = { appIds: [], access: [] };

export function AppAssignments({ apps }: { apps: NativeApp[] }) {
  const {session}=useAuth();
  const [draftPicker,setDraftPicker]=useState(false);
  const [grantApp,setGrantApp]=useState('');
  const [mockPath,setMockPath]=useState(mockR2Prefixes[0]);
  const [mockKind,setMockKind]=useState<'file'|'folder'>('folder');
  const [query, setQuery] = useState('');
  const [members, setMembers] = useState<NativeMember[]>();
  const [member, setMember] = useState<NativeMember>();
  const [editing, setEditing] = useState(emptyAssignment);
  const [saved, setSaved] = useState(emptyAssignment);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [picker, setPicker] = useState<'file' | 'folder'>();
  const [notice, setNotice] = useState('');
  const dirty = editing !== saved;
  const selectedApp=editing.appIds.includes(grantApp)?grantApp:editing.appIds[0]??'';
  const discard = 'Discard unsaved assignment changes?';
  useUnsavedApp(dirty || busy, discard);
  useEffect(() => {
    const request = new AbortController();
    void nativeRequest({ action: 'native_members' }, request.signal).then(result => {
      if (!request.signal.aborted) { setMembers(result.members); setMember(result.members[0]); }
    }).catch(failure => { if (!request.signal.aborted) { setMembers([]); setError(workspaceError(failure)); } });
    return () => request.abort();
  }, []);
  useEffect(() => {
    if (!member) return;
    const request = new AbortController();
    setLoading(true); setError(''); setNotice('');
    void nativeRequest({ action: 'native_assignment', userId: member.id }, request.signal).then(data => {
      if (!request.signal.aborted) { setSaved(data); setEditing(data); setLoading(false); }
    }).catch(failure => { if (!request.signal.aborted) setError(workspaceError(failure)); });
    return () => request.abort();
  }, [member]);

  function toggleApp(id: string) {
    setNotice('');
    setEditing(current => ({ ...current, appIds: current.appIds.includes(id) ? current.appIds.filter(item => item !== id) : [...current.appIds, id],
      ...(current.draftAccess?{draftAccess:current.draftAccess.filter(g=>g.appId!==id)}:{}),
      ...(current.r2Access?{r2Access:current.r2Access.filter(g=>g.appId!==id)}:{}) }));
  }
  function pickPaths(paths: string[], scope: NativeScope) {
    if (!picker) return;
    const unique = paths.filter(path => !editing.access.some(rule => rule.path === path && rule.kind === picker &&
      rule.repositoryId === scope.repositoryId && rule.branch === scope.branch));
    if (unique.length) {
      setEditing({ ...editing, access: [...editing.access, ...unique.map(path => ({ ...scope, path, kind: picker }))] }); setNotice('');
    }
    setPicker(undefined);
  }

  function grantDraft(targets:DraftTarget[]) {
    if(!selectedApp)return;
    setEditing(current=>{const next=[...(current.draftAccess??[])];for(const t of targets){const grant={...t,appId:selectedApp};if(!next.some(g=>JSON.stringify(g)===JSON.stringify(grant)))next.push(grant);}return {...current,draftAccess:next};});
    setDraftPicker(false);setNotice('');
  }
  return <>
    <AppTopbar title="Assign Apps" back="/app-engine" />
    <div className="app-engine-body app-engine-assignment">
      <section className="app-engine-panel">
        <h2>Members</h2>
        <input type="search" aria-label="Search members" placeholder="Search members" value={query} onChange={event => setQuery(event.target.value)} />
        <div className="app-engine-member-list">
          {!members && <p role="status">Loading members…</p>}
          {members?.filter(item => (item.name + ' ' + roleName[item.role]).toLowerCase().includes(query.trim().toLowerCase())).map(item =>
            <button key={item.id} type="button" disabled={busy} aria-pressed={member?.id === item.id} onClick={() => {
              if (item.id === member?.id || (dirty && !window.confirm(discard))) return;
              setLoading(true); setMember(item); setNotice('');
            }}><span aria-hidden="true"><PersonAvatar name={item.name} url={item.avatar} /></span><span><strong>{item.name}</strong><small>{roleName[item.role]}</small></span></button>)}
        </div>
      </section>
      <section className="app-engine-panel">
        <h2>Assign Apps to Member</h2>
        {error && <p className="app-engine-error" role="alert">{error}</p>}
        {member && <div className="app-engine-member"><PersonAvatar name={member.name} url={member.avatar} />
          <span><strong>{member.name}</strong><small>{roleName[member.role]}</small></span></div>}
        {loading && !error && <p role="status">Loading assignments…</p>}
        {member && !loading && <>
        <fieldset className="app-engine-checks"><legend>Available Apps</legend>
          {apps.map(app => <label key={app.id}><input type="checkbox" disabled={busy} checked={editing.appIds.includes(app.id)}
            onChange={() => toggleApp(app.id)} /> {app.name}</label>)}
          {!apps.length && <p>No installed apps.</p>}
        </fieldset>
        <section>
          <h3>Assigned Apps</h3>
          <div className="app-engine-chips">
            {apps.filter(app => editing.appIds.includes(app.id)).map(app => <button type="button" key={app.id} disabled={busy}
              aria-label={'Remove assignment for ' + app.name} onClick={() => toggleApp(app.id)}>{app.name}<X size={15} /></button>)}
            {!editing.appIds.length && <p>No apps selected.</p>}
          </div>
        </section>
        <section>
          <h3>Authorized Repository Access</h3>
          <div className="app-engine-actions">
            <button type="button" disabled={busy} onClick={() => setPicker('file')}><Plus size={16} /> Add files</button>
            <button type="button" disabled={busy} onClick={() => setPicker('folder')}><Plus size={16} /> Add folder</button>
          </div>
          {!!editing.access.length && <ul className="app-engine-file-list">
            {editing.access.map(rule => <li key={JSON.stringify(rule)}>
              {rule.kind === 'folder' ? <Folder size={18} /> : <File size={18} />}
              <span>{rule.path || '/'} <small>· {rule.branch}</small></span><button type="button" disabled={busy} className="app-engine-icon-button" aria-label={'Remove repository access to ' + rule.path}
                onClick={() => { setEditing({ ...editing, access: editing.access.filter(item => item !== rule) }); setNotice(''); }}><X size={17} /></button>
            </li>)}
          </ul>}
        </section>
        <section>
          <h3>Authorized Draft Access</h3>
          <p>Grant a selected application access to individual private drafts or entire folders.</p>
          <label>Application <select disabled={busy||!editing.appIds.length} value={selectedApp} onChange={e=>setGrantApp(e.target.value)}><option value="">Select assigned app</option>{apps.filter(a=>editing.appIds.includes(a.id)).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <button type="button" disabled={busy||!selectedApp} onClick={()=>setDraftPicker(true)}><Plus size={16}/> Add draft file or folder access</button>
          <ul className="app-engine-file-list">{(editing.draftAccess??[]).map((g,i)=><li key={i}>{g.kind==='folder'?<Folder size={18}/>:<File size={18}/>}<span>{g.path} <small>· {apps.find(a=>a.id===g.appId)?.name??g.appId} · {g.origin}</small></span><button type="button" disabled={busy} aria-label={'Remove draft access to '+g.path} onClick={()=>{setEditing(v=>({...v,draftAccess:(v.draftAccess??[]).filter((_,j)=>i!==j)}));setNotice('');}}><X size={17}/></button></li>)}</ul>
        </section>
        <section>
          <h3>Authorized R2 Access (Mock)</h3>
          <p>No live R2 connection. These grants prepare the application permission contract only.</p>
          <label>Bucket <strong>{mockR2Bucket}</strong></label>
          <label>Path <input value={mockPath} onChange={e=>setMockPath(e.target.value)} list="mock-r2-prefixes"/></label>
          <datalist id="mock-r2-prefixes">{mockR2Prefixes.map(p=><option value={p} key={p}/>)}</datalist>
          <label>Kind <select value={mockKind} onChange={e=>setMockKind(e.target.value as 'file'|'folder')}><option value="file">File</option><option value="folder">Folder</option></select></label>
          <button type="button" disabled={busy||!selectedApp||!validRelativePath(mockPath)} onClick={()=>{setEditing(v=>{const g={appId:selectedApp,bucket:mockR2Bucket,path:mockPath,kind:mockKind};return {...v,r2Access:[...(v.r2Access??[]).filter(x=>JSON.stringify(x)!==JSON.stringify(g)),g]};});setNotice('');}}>Add mock R2 access</button>
          <ul className="app-engine-file-list">{(editing.r2Access??[]).map((g,i)=><li key={i}><span>{g.bucket}/{g.path} <small>· {apps.find(a=>a.id===g.appId)?.name}</small></span><button type="button" disabled={busy} aria-label={'Remove R2 access to '+g.path} onClick={()=>setEditing(v=>({...v,r2Access:(v.r2Access??[]).filter((_,j)=>i!==j)}))}><X size={17}/></button></li>)}</ul>
        </section>
        {notice && <p role="status" className="app-engine-status">{notice}</p>}
        <footer className="app-engine-actions app-engine-assignment-footer">
          <button type="button" disabled={busy || !editing.appIds.length} onClick={() => {
            setEditing({ ...editing, appIds: [], ...(editing.draftAccess?{draftAccess:[]}:{}), ...(editing.r2Access?{r2Access:[]}:{}) }); setNotice('');
          }}>Remove All</button>
          <button type="button" disabled={busy || !dirty} onClick={() => { setEditing(saved); setNotice(''); }}>Cancel</button>
          <button type="button" className="app-engine-primary" disabled={busy || !dirty} onClick={async () => {
            setBusy(true); setError('');
            try {
              const result = await nativeRequest({ action: 'native_assign', userId: member.id, assignment: editing });
              setSaved(result); setEditing(result); setNotice('Assignments saved.');
            } catch (failure) { setError(workspaceError(failure)); }
            finally { setBusy(false); }
          }}>Save</button>
        </footer>
        </>}
      </section>
    </div>
    {draftPicker&&<UniversalDraftExplorer userId={session?.user.id??''} assignment label="Authorize draft files or folders" onPick={(_,targets)=>grantDraft(targets)} onCancel={()=>setDraftPicker(false)}/>}
    {picker && <NativePicker
      label={picker === 'folder' ? 'Authorize repository folder' : 'Authorize repository files'}
      multiple={picker === 'file'} folderOnly={picker === 'folder'}
      onPick={pickPaths} onCancel={() => setPicker(undefined)} />}
  </>;
}
