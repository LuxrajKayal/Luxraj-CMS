import { useChatStatus } from '../chat/ChatProvider';
import { TaskDiscussion } from '../chat/ChatPage';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate, useOutletContext, useSearchParams } from 'react-router';
import type { MemberFile, MemberHome, MemberTask, TaskRecord } from '../../../supabase/functions/_shared/member-contracts';
import type { WebsiteLaunch } from '../../../supabase/functions/_shared/workspace-contracts';
import { useAuth } from '../../core/auth/AuthProvider';
import { Brand } from '../../shared/ui/Brand';
import { ModuleTopbar } from '../../shared/ui/ModuleChrome';
import { PagePanel } from '../../shared/ui/PagePanel';
import { ControlRunner, controlInput } from '../website-controls/ControlRunner';
import { memberRequest, workspaceError } from '../workspace/api';
import { AccountDetails, roleName } from './AccountDetails';
import { memberFile, memberOutput } from './memberFiles';
import {usePeopleConfirm} from './PeopleConfirm';
import { maxFileBytes } from '../../../supabase/functions/_shared/workspace-contracts';
import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { LayoutDashboard, ListChecks, AppWindow, FolderOpen, UserRound, LogOut, PanelLeftClose, PanelLeftOpen, File, FileImage, FileCode, Upload, ArrowLeft, Eye, Download, Link2, Unlink, Trash2, Grid2X2, List, X, MessageSquare } from 'lucide-react';
import '../website-controls/website-controls.css';
import './people.css';

const titles = { pending: 'Pending', working: 'Working', finished: 'Finished', submitted: 'Submitted for Review', returned: 'Returned for Correction',
  rejected: 'Rejected', terminated: 'Terminated', completed: 'Completed' } as const;

export function TaskSummary({ item }: { item: MemberTask }) {
  return <>
    <h3>{item.id} <span className={'people-status status-' + item.status}>{titles[item.status]}</span></h3>
    <p><strong>{item.task_type}</strong></p>
    <p className="people-description">{item.description}</p>
    {item.comment && <p className="people-description">Review comment · {item.comment}</p>}
    {item.force_completed_at && <p className="people-description"><strong>Force completed by Super Admin</strong> · {new Date(item.force_completed_at).toLocaleString()} · {item.force_completion_reason}{!item.commit_sha?' (no GitHub commit)':''}</p>}
    {item.commit_sha && <a href={'https://github.com/' + item.commit_repository + '/commit/' + item.commit_sha}
      target="_blank" rel="noreferrer">GitHub commit {item.commit_sha.slice(0, 12)}</a>}
  </>;
}

type Context = { home: MemberHome; refresh(): void };
const useMember = () => useOutletContext<Context>();

export function MemberLayout() {
  const { loading, session, signOut } = useAuth();
  const chat=useChatStatus();
  const [record, setRecord] = useState<{ user: string; section?:string; data?: MemberHome; error?: string }>();
  const [signingOut, setSigningOut] = useState(false);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion(value => value + 1), []);
  const id = session?.user.id;
  const token = session?.access_token;
  const { pathname } = useLocation();
  const section = (pathname.endsWith('/profile') || pathname.endsWith('/chat')) ? 'profile' : pathname.endsWith('/tasks') ? 'tasks' : pathname.endsWith('/drafts') ? 'drafts' : pathname.endsWith('/workstation') ? 'workstation' : 'dashboard';
  const [collapsed, setCollapsed] = useState(()=>window.matchMedia?.('(max-width: 48rem)').matches??false);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    async function load() {
      try {
        const data = await memberRequest({ action: 'member_home', section }, controller.signal);
        if (!controller.signal.aborted) setRecord({ user: id!, section, data });
      } catch (failure) {
        if (!controller.signal.aborted) setRecord({ user: id!, section, error: workspaceError(failure) });
      }
    }
    void load();
    return () => controller.abort();
  }, [id, token, section, version]);
  useEffect(() => {
    if (!id) return;
    let request: AbortController | undefined;
    const interval = window.setInterval(() => {
      if (document.hidden) return;
      request?.abort();
      const current = new AbortController(); request = current;
      void memberRequest({ action: 'member_home', section: 'profile' }, current.signal).then(data => {
        if (!current.signal.aborted) setRecord(previous => previous?.user === id && previous.data
          ? { ...previous, data: { ...previous.data, profile: data.profile, apps: data.apps } } : previous);
      }).catch(failure => { if (!current.signal.aborted && failure instanceof Error && failure.message === 'member_forbidden')
        setRecord({ user: id, error: workspaceError(failure) }); });
    }, 30000);
    window.addEventListener('focus', refresh);
    return () => { request?.abort(); window.clearInterval(interval); window.removeEventListener('focus', refresh); };
  }, [id, refresh]);
  async function logout() {
    setSigningOut(true);
    try { await signOut(); } finally { setSigningOut(false); }
  }
  if (loading) return <PagePanel><p role="status">Checking your session…</p></PagePanel>;
  if (!session) return <Navigate to="/login" replace />;
  if (!record || record.user !== id) return <PagePanel><p role="status">Loading your workspace…</p></PagePanel>;
  if (!record.data) return <PagePanel><p role="alert">{record.error}</p>
    <Link to="/dashboard">Go to sign-in landing page</Link>
    <button type="button" disabled={signingOut} onClick={() => void logout()}>Logout</button></PagePanel>;
  const home = record.data;
  return <div className={'member-layout' + (collapsed ? ' member-layout--collapsed' : '')}>
    <aside>
      <Brand compact={collapsed} />
      <button className="member-collapse" type="button" onClick={() => setCollapsed(v => !v)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>{collapsed ? <PanelLeftOpen size={18}/> : <PanelLeftClose size={18}/>}</button>
      <div className="member-identity"><PersonAvatar name={home.profile.full_name} url={home.profile.approved_picture_url} previousUrl={home.profile.previous_picture_url} />
      {!collapsed && <><strong>{home.profile.full_name}</strong><small>{roleName[home.profile.role]} workspace</small></>}</div>
      <nav aria-label="Member navigation">
        <NavLink to="/member/dashboard" title="Dashboard"><LayoutDashboard size={18}/>{!collapsed&&<span>Dashboard</span>}</NavLink>
        <NavLink to="/member/tasks" title="My Tasks" aria-label="My Tasks"><ListChecks size={18}/>{!collapsed&&<span>My Tasks</span>}</NavLink>
        {home.apps.length ? <NavLink to="/member/workstation" title="Workstation"><AppWindow size={18}/>{!collapsed&&<span>Workstation</span>}</NavLink> : <span aria-disabled="true" title="No assigned applications"><AppWindow size={18}/>{!collapsed&&'Workstation'}</span>}
        {import.meta.env.DEV && <NavLink to="/member/app-engine" title="App Engine" aria-label="App Engine"><AppWindow size={18}/>{!collapsed&&<span>App Engine</span>}</NavLink>}
        <NavLink to="/member/drafts" title="My Drafts"><FolderOpen size={18}/>{!collapsed&&<span>My Drafts</span>}</NavLink>
        <NavLink to="/member/chat" title="Chat" aria-label="Chat"><MessageSquare size={18}/>{!collapsed&&<span>Chat</span>}{chat.unread>0&&<small className="member-chat-count" aria-label={chat.unread+' unread messages'}>{chat.unread>99?'99+':chat.unread}</small>}</NavLink>
        <NavLink to="/member/profile" title="Profile"><UserRound size={18}/>{!collapsed&&<span>Profile</span>}</NavLink>
      </nav>
      <button type="button" disabled={signingOut} onClick={() => void logout()} aria-label="Logout"><LogOut size={18}/>{!collapsed&&'Logout'}</button>
    </aside>
    <main>{record.section===section?<Outlet context={{ home, refresh } satisfies Context} />:<p role="status">Loading section…</p>}</main>
  </div>;
}

export function PersonAvatar({name,url,previousUrl}: {name:string;url?:string|null;previousUrl?:string|null}) {
  const [failed,setFailed] = useState(false);
  const [fallbackFailed,setFallbackFailed] = useState(false);
  useEffect(() => { setFailed(false); setFallbackFailed(false); }, [url, previousUrl]);
  useEffect(() => {
    if (!failed || !url) return;
    let cancelled = false;
    let timer: number;
    let probe: HTMLImageElement | undefined;
    const schedule = () => { timer = window.setTimeout(() => {
      if (cancelled) return;
      probe = new Image();
      probe.referrerPolicy = 'no-referrer';
      probe.onload = () => { if (!cancelled) setFailed(false); };
      probe.onerror = () => { if (!cancelled) schedule(); };
      probe.src = url;
    }, 15000); };
    schedule();
    return () => { cancelled = true; window.clearTimeout(timer); if (probe) { probe.onload = null; probe.onerror = null; } };
  }, [failed, url]);
  const initials = name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('').toUpperCase();
  if (url && !failed) return <img key={url} className="people-avatar" src={url} alt={name + ' profile picture'} referrerPolicy="no-referrer" onError={()=>setFailed(true)} />;
  if (url && previousUrl && previousUrl !== url && !fallbackFailed) return <img key={previousUrl} className="people-avatar" src={previousUrl} alt={name + ' profile picture'} referrerPolicy="no-referrer" onError={()=>setFallbackFailed(true)} />;
  return <span className="people-avatar avatar-fallback" aria-label={name}>{initials || 'U'}</span>;
}

export function MemberLanding() {
  const {home} = useMember();
  return <Navigate replace to={home.profile.onboarding_completed ? '/member/dashboard' : '/member/profile'} />;
}

export function MemberDashboard() {
  const {home,refresh} = useMember();
  const stats = [['Pending','pending'],['Working','working'],['Finished','finished'],['In review','submitted'],['Returned','returned'],['Completed','completed']] as const;
  return <><ModuleTopbar title={roleName[home.profile.role] + ' Dashboard'}><button onClick={refresh}>Refresh</button></ModuleTopbar>
    <div className="module-body people-page"><div className="people-panel people-identity"><PersonAvatar name={home.profile.full_name} url={home.profile.approved_picture_url} previousUrl={home.profile.previous_picture_url}/>
      <div><h2>Welcome, {home.profile.full_name}</h2><p>{roleName[home.profile.role]} · {home.apps.length} assigned applications</p>
      {home.profile.picture_state !== 'published' && <Link to="/member/profile">Profile picture: {home.profile.picture_state === 'unset' ? 'not submitted' : home.profile.picture_state}</Link>}</div></div>
    <div className="people-stats">{stats.map(([label,state])=><Link key={state} to={'/member/tasks?status='+state} className="people-stat"><small>{label}</small><strong>{home.counts?.[state] ?? home.tasks.filter(t=>t.status===state).length}</strong></Link>)}</div>
    <div className="member-dashboard-grid"><section className="people-panel"><div className="people-heading"><h2>Recent tasks</h2><Link to="/member/tasks">View all tasks</Link></div>{home.tasks.length ? <div className="people-table-wrap"><table className="people-table"><thead><tr><th>Task</th><th>Status</th><th>Action</th></tr></thead><tbody>{[...home.tasks].sort((a,b)=>Number(b.status==='returned')-Number(a.status==='returned')).slice(0,5).map(task=><tr key={task.id}><td><strong>{task.task_type}</strong><small>{task.id}</small></td><td><Status task={task}/></td><td><Link to={'/member/tasks?task='+encodeURIComponent(task.id)}>Open</Link></td></tr>)}</tbody></table></div> : <p>No tasks assigned.</p>}</section>
    <section className="people-panel"><h2>Workstation</h2>{home.apps.map(app=><p key={app.id}>{app.name}</p>)}{home.apps.length ? <Link to="/member/workstation">Open Workstation</Link> : <p>No applications assigned.</p>}
    <h2>My drafts</h2><p>{home.draftCount ?? home.drafts.length} private files</p><Link to="/member/drafts">Manage drafts</Link></section></div></div></>;
}

export function PeopleModal({title,children,close,busy=false}:{title:string;children:ReactNode;close():void;busy?:boolean}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const node=ref.current;if(!node)return;const before=document.activeElement as HTMLElement|null;if(typeof node.showModal==='function')node.showModal();else node.setAttribute('open','');return()=>{if(typeof node.close==='function'&&node.open)node.close();before?.focus();};},[]);
  return <dialog ref={ref} className="people-modal" aria-label={title} onCancel={e=>{e.preventDefault();if(!busy)close();}}><header className="people-heading"><h2>{title}</h2><button type="button" aria-label="Close dialog" disabled={busy} onClick={close}><X size={18}/></button></header>{children}</dialog>;
}
export function MemberProfilePage() {
  const {session}=useAuth();const navigate=useNavigate();const {home:{profile},refresh}=useMember();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [open,setOpen]=useState(false),[file,setFile]=useState<File|null>(null),[preview,setPreview]=useState(''),[decoded,setDecoded]=useState(false);
  useEffect(()=>{if(!file){setPreview('');return;}const url=URL.createObjectURL(file);setPreview(url);return()=>URL.revokeObjectURL(url);},[file]);
  function pick(next?:File){setError('');setFile(null);setDecoded(false);if(!next)return;if(next.size<15000||next.size>150000||!/\.webp$/i.test(next.name)){setError('Choose a WebP image between 15 and 150 KB.');return;}setFile(next);}
  async function upload(){if(!file||!decoded)return;setBusy(true);setError('');try{await memberRequest({action:'member_save',appId:null,file:await memberOutput(crypto.randomUUID(),'profile.webp',file)});setNotice('Picture submitted for Super Admin review.');setOpen(false);setFile(null);refresh();}catch(e){setError(workspaceError(e));}finally{setBusy(false);}}
  async function continueToDashboard(){setBusy(true);setError('');try{await memberRequest({action:'member_onboard'});refresh();navigate('/member/dashboard');}catch(e){setError(workspaceError(e));}finally{setBusy(false);}}
  return <><ModuleTopbar title="My Profile"/><div className="module-body people-page">
    <section className="people-panel profile-hero"><PersonAvatar name={profile.full_name} url={profile.approved_picture_url} previousUrl={profile.previous_picture_url}/><div><h2>{profile.full_name}</h2><p>{roleName[profile.role]} · Active account</p><p>{profile.picture_state==='pending'?'Awaiting review or publication':profile.picture_state==='published'?'Profile picture published':profile.picture_state==='returned'?'Returned for correction':'No picture submitted'}</p>{profile.picture_comment&&<p>{profile.picture_comment}</p>}<button className="people-primary" disabled={busy||!!profile.picture_review} onClick={()=>{setOpen(true);setFile(null);setError('');}}>Change Picture</button></div></section>
    <section className="people-panel"><h2>Personal information</h2><AccountDetails fields={{...profile,email:session?.user.email??''}}/><small>Contact Super Admin to request changes.</small></section>
    {!profile.onboarding_completed&&<button className="people-primary" disabled={busy} onClick={()=>void continueToDashboard()}>Continue to Dashboard</button>}
    {notice&&<p role="status">{notice}</p>}{error&&!open&&<p role="alert">{error}</p>}
    {open&&<PeopleModal title="Change profile picture" busy={busy} close={()=>setOpen(false)}><div className="picture-comparison"><div className="picture-preview-card"><small>Current picture</small><PersonAvatar name={profile.full_name} url={profile.approved_picture_url}/></div><div className="picture-preview-card"><small>New picture</small>{preview?<img className="people-avatar" src={preview} alt="New picture preview" onLoad={()=>setDecoded(true)} onError={()=>{setDecoded(false);setError('Invalid image preview.');}}/>:<p>Choose an image</p>}</div></div><label>Choose WebP (15–150 KB)<input type="file" accept="image/webp,.webp" disabled={busy} onChange={e=>pick(e.target.files?.[0])}/></label>{error&&<p role="alert">{error}</p>}<div className="people-toolbar people-footer"><button disabled={busy} onClick={()=>setOpen(false)}>Cancel</button><button className="people-primary" disabled={busy||!file||!decoded} onClick={()=>void upload()}>Submit for Review</button></div></PeopleModal>}
  </div></>;
}
export function MemberWorkstation() {
  const { home, refresh } = useMember();
  const [active, setActive] = useState<{ run: WebsiteLaunch; inputs: File[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const launch = useRef<AbortController>(undefined);
  useEffect(() => () => launch.current?.abort(), []);
  const available = active && home.apps.some(app => app.id === active.run.control.id);
  async function open(appId: string) {
    launch.current?.abort();
    const request = new AbortController();
    launch.current = request;
    setActive(null);
    setLoading(true);
    setError('');
    try {
      const run = await memberRequest({ action: 'member_launch', appId }, request.signal);
      const inputs: File[] = [];
      for (let i=0;i<run.control.inputs.length;i+=4) inputs.push(...await Promise.all(run.control.inputs.slice(i,i+4).map(path=>controlInput(run, undefined, path, request.signal))));
      if (!request.signal.aborted) setActive({ run, inputs });
    } catch (failure) { if (!request.signal.aborted) { setError(workspaceError(failure)); refresh(); } }
    finally { if (!request.signal.aborted) setLoading(false); }
  }
  return <>
    <ModuleTopbar title="Workstation"><button type="button" onClick={refresh}>Refresh assignments</button></ModuleTopbar>
    <section className="module-body">
      {!home.apps.length && <p>No applications are assigned. Your saved work remains in Tasks.</p>}
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Loading assigned application…</p>}
      {available ? <ControlRunner key={active.run.control.id} run={active.run} inputs={active.inputs} onMemberSave={refresh} privateDrafts={home.drafts}
        memberTasks={home.tasks}
        close={() => setActive(null)} /> :
        <div className="website-cards member-launcher">{home.apps.map(app => <article key={app.id}>
          <AppWindow size={32}/><h2>{app.name}</h2><small>Application assigned by Super Admin</small><button className="people-primary" type="button" disabled={loading} onClick={() => void open(app.id)}>Launch Application</button>
        </article>)}</div>}
    </section>
  </>;
}

function Status({task}:{task:MemberTask}){return <span className={'people-status status-'+task.status}>{titles[task.status]}</span>;}
const editableStates=['pending','working','finished','returned'];
const uploadStates=['pending','working','returned'];
function DraftIcon({name}:{name:string}){const Icon=/\.(png|jpe?g|webp|gif|avif)$/i.test(name)?FileImage:/\.(html|js|css|ts|json|md)$/i.test(name)?FileCode:File;return <Icon size={19}/>;}
function DraftSize({file}:{file:MemberFile}){return <>{file.size_bytes===undefined?'—':(file.size_bytes/1000).toFixed(1)+' KB'}</>;}
function useDraftPreview(){
  const [preview,setPreview]=useState<{name:string;text?:string;url?:string}>();
  const [busy,setBusy]=useState(''),[error,setError]=useState('');
  useEffect(()=>()=>{if(preview?.url)URL.revokeObjectURL(preview.url);},[preview]);
  async function view(id:string,download=false){setBusy(id);setError('');try{const {file}=await memberRequest({action:'member_read_draft',fileId:id});const blob=await memberFile(file);
    if(download){const url=URL.createObjectURL(new Blob([blob],{type:'application/octet-stream'}));const a=document.createElement('a');a.href=url;a.download=blob.name;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),30000);}
    else if(['image/png','image/jpeg','image/webp','image/gif','image/avif'].includes(blob.type))setPreview({name:blob.name,url:URL.createObjectURL(blob)});
    else if(blob.type.startsWith('text/')||/\.(md|json|js|ts|css|html|txt|csv|xml)$/i.test(blob.name))setPreview({name:blob.name,text:await blob.slice(0,200000).text()});
    else setPreview({name:blob.name,text:'Preview unavailable for this format. Download the original file.'});
  }catch(e){setError(workspaceError(e));}finally{setBusy('');}}
  const dialog=preview?<PeopleModal title={preview.name} close={()=>setPreview(undefined)}>{preview.url?<img className="people-preview" src={preview.url} alt={preview.name}/>:<pre className="people-preview-text">{preview.text}</pre>}</PeopleModal>:null;
  return {view,busy,error,dialog};
}
function DraftUpload({home,taskId,close,done}:{home:MemberHome;taskId?:string;close():void;done(ids:string[]):void}){
  const [selection,setSelection]=useState<{file:File;id:string}[]>([]),[chosenTask,setChosenTask]=useState(taskId??''),[busy,setBusy]=useState(false),[progress,setProgress]=useState(''),[error,setError]=useState('');
  const [saved,setSaved]=useState<string[]>([]);const [allowDuplicate,setAllowDuplicate]=useState(false);
  const duplicates=selection.some((f,i)=>home.drafts.some(d=>d.name===f.file.name)||selection.some((g,j)=>j!==i&&g.file.name===f.file.name));
  function add(list:File[]){setError('');const invalid=list.find(f=>!filePath([f.name])||f.size>maxFileBytes);if(invalid){setError('Invalid filename or file exceeds '+(maxFileBytes/1048576)+' MiB: '+invalid.name);return;}setSelection(v=>[...v,...list.map(file=>({file,id:crypto.randomUUID()}))]);setAllowDuplicate(false);}
  async function upload(){if(!selection.length||duplicates&&!allowDuplicate)return;setBusy(true);setError('');const ids=[...saved];const remaining=[...selection];let count=0;
    try{for(const {file:f,id} of selection){setProgress('Uploading '+(++count)+' of '+selection.length+': '+f.name);const r=await memberRequest({action:'member_upload_draft',file:await memberOutput(id,f.name,f),...(chosenTask?{taskId:chosenTask}:{})});ids.push(r.id);remaining.shift();setSaved([...ids]);setSelection([...remaining]);}done(ids);}
    catch(e){setError(workspaceError(e));setProgress(''+ids.length+' file(s) saved. Retry the remaining files.');}finally{setBusy(false);}}
  return <PeopleModal title="Upload Draft Files" busy={busy} close={()=>saved.length?done(saved):close()}>
    <label className="draft-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)add(Array.from(e.dataTransfer.files));}}><Upload size={30}/><strong>Drop files here or browse</strong><small>Multiple files · Maximum {maxFileBytes/1048576} MiB each</small><input type="file" multiple disabled={busy} onChange={e=>{add(Array.from(e.target.files??[]));e.target.value='';}}/></label>
    {selection.map(({file:f,id},i)=><div className="draft-upload-row" key={id}><DraftIcon name={f.name}/><span>{f.name}<small>{(f.size/1000).toFixed(1)} KB</small></span><button disabled={busy} aria-label={'Remove '+f.name} onClick={()=>setSelection(v=>v.filter((_,j)=>j!==i))}><X size={16}/></button></div>)}
    {!taskId&&<label>Link to assigned task (optional)<select value={chosenTask} disabled={busy||saved.length>0} onChange={e=>setChosenTask(e.target.value)}><option value="">Save as unlinked drafts</option>{home.tasks.filter(t=>uploadStates.includes(t.status)).map(t=><option key={t.id} value={t.id}>{t.task_type} · {t.id}</option>)}</select></label>}
    {taskId&&<p>Files will be saved privately and linked to this task.</p>}
    {duplicates&&<label className="people-check"><input type="checkbox" checked={allowDuplicate} onChange={e=>setAllowDuplicate(e.target.checked)} disabled={busy}/> Keep duplicate filenames as separate drafts (no overwrite)</label>}
    {progress&&<p role="status">{progress}</p>}{error&&<p role="alert">{error}</p>}
    <div className="people-toolbar people-footer"><button disabled={busy} onClick={()=>saved.length?done(saved):close()}>{saved.length?'Done':'Cancel'}</button><button className="people-primary" disabled={busy||!selection.length||duplicates&&!allowDuplicate} onClick={()=>void upload()}>Upload & Save</button></div>
  </PeopleModal>;
}
function DraftSelection({drafts,selected,close,apply}:{drafts:MemberFile[];selected:string[];close():void;apply(ids:string[]):void}){
  const [ids,setIds]=useState(selected),[query,setQuery]=useState('');
  return <PeopleModal title="Select from My Drafts" close={close}><input type="search" placeholder="Search drafts" aria-label="Search private drafts" value={query} onChange={e=>setQuery(e.target.value)}/><div className="draft-select-list">{drafts.filter(d=>d.name.toLowerCase().includes(query.toLowerCase())).map(d=><label className="people-check" key={d.id}><input type="checkbox" checked={ids.includes(d.id)} onChange={e=>setIds(v=>e.target.checked?[...v,d.id]:v.filter(x=>x!==d.id))}/><DraftIcon name={d.name}/>{d.name}<small><DraftSize file={d}/></small></label>)}</div><div className="people-toolbar people-footer"><button onClick={close}>Cancel</button><button className="people-primary" onClick={()=>apply(ids)}>Use selected files ({ids.length})</button></div></PeopleModal>;
}
export function MemberTasksPage(){
  const {home,refresh}=useMember();const [params,setParams]=useSearchParams();const taskId=params.get('task')??'';
  const [query,setQuery]=useState(''),[page,setPage]=useState(0),[tab,setTab]=useState('overview'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [modal,setModal]=useState<'upload'|'select'|null>(null);
  const [record,setRecord]=useState<TaskRecord>();
  const [recordError,setRecordError]=useState('');
  useEffect(()=>{if(!taskId||!['feedback','history'].includes(tab))return;const controller=new AbortController();setRecord(undefined);setRecordError('');memberRequest({action:'member_task_record',taskId},controller.signal).then(r=>{if(!controller.signal.aborted)setRecord(r);}).catch(e=>{if(!controller.signal.aborted)setRecordError(workspaceError(e));});return()=>controller.abort();},[taskId,tab,home.tasks]);
  const [files,setFiles]=useState<string[]>([]);
  const preview=useDraftPreview();const {confirm,confirmation}=usePeopleConfirm();
  const selected=home.tasks.find(t=>t.id===taskId),filter=params.get('status')??'';
  const saved=(home.links??[]).filter(l=>l.task_id===taskId).map(l=>l.file_id);
  const key=saved.join('|');
  useEffect(()=>{setFiles(key?key.split('|'):[]);},[taskId,key]);
  const editable=!!selected&&editableStates.includes(selected.status)&&!selected.active_review;
  const canUpload=!!selected&&uploadStates.includes(selected.status)&&!selected.active_review;
  const linked=home.drafts.filter(d=>files.includes(d.id));const linksChanged=files.length!==saved.length||files.some(id=>!saved.includes(id));
  const filtered=home.tasks.filter(t=>(!filter||filter==='active'&&editableStates.includes(t.status)||filter==='closed'&&['rejected','terminated'].includes(t.status)||t.status===filter)&&(!query||(t.id+' '+t.task_type+' '+t.description).toLowerCase().includes(query.toLowerCase())));
  function open(id:string){setParams({...(filter?{status:filter}:{}),task:id});setTab('overview');setError('');setNotice('');}
  function back(){setParams(filter?{status:filter}:{});setError('');setNotice('');}
  async function progress(status:'working'|'finished',ids=files){if(!selected)return;setBusy(true);setError('');setNotice('');try{await memberRequest({action:'member_progress',taskId,status,files:ids});setFiles(ids);setNotice(status==='finished'?'Task marked finished.':'Work files saved.');refresh();}catch(e){setError(workspaceError(e));}finally{setBusy(false);}}
  async function submit(){if(!selected||selected.status!=='finished'||linksChanged||!files.length)return;if(!await confirm('Submit '+files.length+' linked file(s) for review? Submitted revisions will be retained.'))return;setBusy(true);setError('');try{await memberRequest({action:'member_submit',taskId,files});setNotice(taskId+' submitted for review.');setParams(filter?{status:filter}:{});refresh();}catch(e){setError(workspaceError(e));}finally{setBusy(false);}}
  return <><ModuleTopbar title="My Tasks"><button onClick={refresh}>Refresh tasks</button></ModuleTopbar><div className="module-body people-page">
    {confirmation}{notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}{preview.error&&<p role="alert">{preview.error}</p>}
    {!selected?<section className="people-panel"><div className="people-heading"><h2>Assigned tasks</h2></div><nav className="people-tabs">{[['','All Tasks'],['active','Active'],['submitted','In Review'],['completed','Completed'],['closed','Closed']].map(([value,label])=><button key={label} aria-pressed={filter===value} onClick={()=>{setParams(value?{status:value}:{});setPage(0);}}>{label}</button>)}</nav><div className="people-toolbar"><input type="search" aria-label="Search tasks" placeholder="Search tasks" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/><select aria-label="Filter task status" value={filter} onChange={e=>{setParams(e.target.value?{status:e.target.value}:{});setPage(0);}}><option value="">All statuses</option><option value="active">Active</option><option value="closed">Closed</option>{Object.entries(titles).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></div>
      <div className="people-table-wrap"><table className="people-table"><thead><tr><th>Task</th><th>Assigned date</th><th>Status</th><th>Action</th></tr></thead><tbody>{filtered.slice(page*10,page*10+10).map(t=><tr key={t.id}><td><strong>{t.task_type}</strong><small>{t.id}</small></td><td>{new Date(t.created_at).toLocaleDateString()}</td><td><Status task={t}/></td><td><button onClick={()=>open(t.id)} aria-label={'Open task '+t.task_type}>Open</button></td></tr>)}</tbody></table></div>{!filtered.length&&<p>No matching tasks.</p>}
      <div className="people-toolbar"><button disabled={!page} onClick={()=>setPage(p=>p-1)}>Previous</button><small>Page {page+1} of {Math.max(1,Math.ceil(filtered.length/10))}</small><button disabled={(page+1)*10>=filtered.length} onClick={()=>setPage(p=>p+1)}>Next</button></div></section>:<section className="people-panel task-workspace">
      <button className="people-back" onClick={back}><ArrowLeft size={16}/> All tasks</button><div className="people-heading"><div><h2>{selected.task_type}</h2><small>{selected.id}</small></div><Status task={selected}/></div>
      <nav className="people-tabs">{[['overview','Overview'],['files','Work Files'],['discussion','Discussion'],['feedback','Feedback'],['history','History']].map(([value,label])=><button key={value} aria-pressed={tab===value} onClick={()=>setTab(value)}>{label}</button>)}</nav>
      {tab==='discussion'&&<TaskDiscussion taskId={selected.id}/>}
      {tab==='overview'&&<><h3>Task instructions</h3><p className="people-description">{selected.description}</p><small>Assigned on {new Date(selected.created_at).toLocaleString()}</small>{selected.comment&&<p className="people-feedback"><strong>Review feedback:</strong> {selected.comment}</p>}<div className="people-toolbar"><button onClick={()=>setTab('files')}>Manage work files ({linked.length})</button>{canUpload&&<button onClick={()=>setModal('upload')}><Upload size={16}/> Upload Files</button>}</div></>}
      {tab==='files'&&<><div className="people-heading"><h3>Linked work files ({linked.length})</h3>{canUpload&&<div className="people-toolbar"><button className="people-primary" disabled={busy} onClick={()=>setModal('upload')}><Upload size={16}/> Upload Files</button><button disabled={busy} onClick={()=>setModal('select')}><FolderOpen size={16}/> Select from My Drafts</button></div>}</div>
      <div className="people-table-wrap"><table className="people-table"><thead><tr><th>Filename</th><th>Source</th><th>Size</th><th>Actions</th></tr></thead><tbody>{linked.map(d=><tr key={d.id}><td><span className="people-inline"><DraftIcon name={d.name}/>{d.name}</span></td><td>{d.application_id?'Workstation':'Manual upload'}</td><td><DraftSize file={d}/></td><td><div className="people-toolbar"><button disabled={!!preview.busy} aria-label={'Preview '+d.name} onClick={()=>void preview.view(d.id)}><Eye size={16}/></button><button disabled={!!preview.busy} aria-label={'Download '+d.name} onClick={()=>void preview.view(d.id,true)}><Download size={16}/></button>{canUpload&&<button disabled={busy} aria-label={'Unlink '+d.name} onClick={()=>void progress('working',files.filter(id=>id!==d.id))}><Unlink size={16}/></button>}</div></td></tr>)}</tbody></table></div>{!linked.length&&<p>No files linked. Upload new files or select existing drafts.</p>}<small>Unlinking does not delete the private draft.</small></>}
      {tab==='feedback'&&<><h3>Review feedback</h3><p>{selected.comment||'No current review feedback.'}</p>{record?.activity.filter(a=>a.detail&&['returned','rejected','terminated'].includes(a.status)).map(a=><div className="people-feedback" key={a.id}><small>{new Date(a.created_at).toLocaleString()} · {titles[a.status]}</small><p>{a.detail}</p></div>)}{recordError&&<p role="alert">{recordError}</p>}</>}
      {tab==='history'&&<><h3>Task record</h3><p>Assigned · {new Date(selected.created_at).toLocaleString()}</p><p>Current state · {titles[selected.status]}</p>{recordError&&<p role="alert">{recordError}</p>}{!record&&!recordError&&<p role="status">Loading activity…</p>}{record&&<><div className="task-activity">{record.activity.map(a=><article key={a.id}><strong>{a.event} · {titles[a.status]}</strong><small>{new Date(a.created_at).toLocaleString()}</small>{a.detail&&<p>{a.detail}</p>}</article>)}</div><h3>Submission history</h3>{record.submissions.map(sub=><details key={sub.id}><summary>{new Date(sub.created_at).toLocaleString()} · {sub.files.length} files</summary>{sub.files.map(f=><div className="people-toolbar" key={f.id}><span>{f.name}</span><button onClick={()=>void preview.view(f.id)}>Preview</button><button onClick={()=>void preview.view(f.id,true)}>Download</button></div>)}</details>)}</>}{selected.submission_id&&<p>Latest submission · {selected.submission_id}</p>}{selected.commit_sha&&<a href={'https://github.com/'+selected.commit_repository+'/commit/'+selected.commit_sha} target="_blank" rel="noreferrer">View published commit</a>}{selected.force_completed_at&&<p>Force completed · {selected.force_completion_reason}</p>}</>}
      <div className="people-toolbar people-footer">{editable&&<>
        {['pending','returned','finished'].includes(selected.status)&&<button disabled={busy} onClick={()=>void progress('working')}>{selected.status==='pending'?'Start Working':'Resume Working'}</button>}
        {selected.status!=='finished'&&<button className="people-primary" disabled={busy||!files.length} onClick={()=>void progress('finished')}>Mark Finished</button>}
        {selected.status==='finished'&&<button className="people-primary" disabled={busy||!files.length||linksChanged} onClick={()=>void submit()}>Submit for Review</button>}</>}
        {!editable&&<small>{selected.status==='submitted'?'Awaiting Super Admin review':'Read-only task'}</small>}</div>
    </section>}
    {modal==='upload'&&selected&&<DraftUpload home={home} taskId={taskId} close={()=>setModal(null)} done={ids=>{setFiles(v=>[...new Set([...v,...ids])]);setModal(null);setTab('files');setNotice(ids.length+' file(s) saved and linked.');refresh();}}/>}
    {modal==='select'&&<DraftSelection drafts={home.drafts} selected={files} close={()=>setModal(null)} apply={ids=>{setModal(null);void progress('working',ids);}}/>}
    {preview.dialog}
  </div></>;
}
export function MemberDraftsPage(){
  const {home,refresh}=useMember();const {confirm,confirmation}=usePeopleConfirm();const preview=useDraftPreview();
  const [query,setQuery]=useState(''),[page,setPage]=useState(0),[view,setView]=useState<'details'|'icons'>('details'),[selected,setSelected]=useState(''),[modal,setModal]=useState<'upload'|'link'|null>(null),[taskId,setTaskId]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const drafts=home.drafts.filter(d=>d.name.toLowerCase().includes(query.toLowerCase()));const current=home.drafts.find(d=>d.id===selected);
  const links=(id:string)=>(home.links??[]).filter(l=>l.file_id===id);
  async function remove(){if(!current||links(current.id).length||!await confirm('Permanently delete this unlinked private draft?'))return;setBusy(true);setError('');try{await memberRequest({action:'member_delete_draft',fileId:current.id});setSelected('');refresh();}catch(e){setError(workspaceError(e));}finally{setBusy(false);}}
  async function link(){if(!current||!taskId)return;setBusy(true);setError('');try{await memberRequest({action:'member_progress',taskId,status:'working',files:[current.id],append:true});setModal(null);setNotice('File linked to task.');refresh();}catch(e){setError(workspaceError(e));}finally{setBusy(false);}}
  return <><ModuleTopbar title="My Drafts"><button onClick={refresh}>Refresh drafts</button></ModuleTopbar><div className="module-body people-page"><section className="people-panel">
    <div className="people-heading"><div><h2>Private work files</h2><small>{home.draftCount??home.drafts.length} saved files{home.draftBytes!==undefined?' · '+(home.draftBytes/1000000).toFixed(2)+' MB':''} · Private storage</small></div><button className="people-primary" onClick={()=>setModal('upload')}><Upload size={16}/> Upload Files</button></div>
    <div className="people-toolbar"><input type="search" aria-label="Search drafts" placeholder="Search drafts" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/><button aria-pressed={view==='details'} onClick={()=>setView('details')}><List size={16}/> Details</button><button aria-pressed={view==='icons'} onClick={()=>setView('icons')}><Grid2X2 size={16}/> Icons</button></div>
    <div className="people-toolbar draft-toolbar"><button disabled={!current||!!preview.busy} onClick={()=>void preview.view(selected)}><Eye size={16}/> Preview</button><button disabled={!current||!!preview.busy} onClick={()=>void preview.view(selected,true)}><Download size={16}/> Download</button><button disabled={!current||busy} onClick={()=>{setTaskId('');setModal('link');}}><Link2 size={16}/> Link to task</button><button className="people-danger" disabled={!current||busy||!!links(selected).length} onClick={()=>void remove()}><Trash2 size={16}/> Delete</button></div>
    {view==='details'?<div className="people-table-wrap"><table className="people-table"><thead><tr><th>Name</th><th>Source</th><th>Size</th><th>Saved</th><th>Task association</th></tr></thead><tbody>{drafts.slice(page*15,page*15+15).map(d=><tr key={d.id} className={selected===d.id?'is-selected':''}><td><button className="people-file-select" aria-pressed={selected===d.id} onClick={()=>setSelected(d.id)}><DraftIcon name={d.name}/>{d.name}</button></td><td>{d.application_id?'Workstation':'Manual upload'}</td><td><DraftSize file={d}/></td><td>{new Date(d.created_at).toLocaleDateString()}</td><td>{links(d.id).length?links(d.id).map(l=>l.task_id).join(', '):'Unlinked'}</td></tr>)}</tbody></table></div>:<div className="draft-icon-grid">{drafts.slice(page*15,page*15+15).map(d=><button key={d.id} aria-pressed={selected===d.id} onClick={()=>setSelected(d.id)}><DraftIcon name={d.name}/><span>{d.name}</span><small><DraftSize file={d}/></small></button>)}</div>}
    {!drafts.length&&<p>No matching drafts.</p>}<div className="people-toolbar"><small>{current?'Selected: '+current.name:'Select a file'}</small><button disabled={!page} onClick={()=>setPage(p=>p-1)}>Previous</button><small>Page {page+1} of {Math.max(1,Math.ceil(drafts.length/15))}</small><button disabled={(page+1)*15>=drafts.length} onClick={()=>setPage(p=>p+1)}>Next</button></div></section>
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}{preview.error&&<p role="alert">{preview.error}</p>}{confirmation}{preview.dialog}
    {modal==='upload'&&<DraftUpload home={home} close={()=>setModal(null)} done={ids=>{setModal(null);setNotice(ids.length+' draft file(s) saved.');refresh();}}/>}
    {modal==='link'&&current&&<PeopleModal title="Link private draft to task" busy={busy} close={()=>setModal(null)}><p>{current.name}</p><label>Assigned task<select value={taskId} onChange={e=>setTaskId(e.target.value)}><option value="">Choose task</option>{home.tasks.filter(t=>uploadStates.includes(t.status)).map(t=><option key={t.id} value={t.id}>{t.task_type} · {t.id}</option>)}</select></label>{error&&<p role="alert">{error}</p>}<div className="people-toolbar people-footer"><button disabled={busy} onClick={()=>setModal(null)}>Cancel</button><button className="people-primary" disabled={busy||!taskId} onClick={()=>void link()}>Link File</button></div></PeopleModal>}
  </div></>;
}
