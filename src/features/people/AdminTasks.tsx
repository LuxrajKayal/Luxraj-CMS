import { TaskDiscussion } from '../chat/ChatPage';
import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import {Trash2, Plus, ArrowLeft, ChevronDown} from 'lucide-react';
import {usePeopleConfirm} from './PeopleConfirm';
import type { MemberAccount, MemberTask, Submission, TaskRecord } from '../../../supabase/functions/_shared/member-contracts';
import { memberRequest, workspaceError } from '../workspace/api';
import { memberFile } from './memberFiles';
import type { MemberFile, MemberOutput } from '../../../supabase/functions/_shared/member-contracts';
import { roleName } from './AccountDetails';
import { TaskSummary, PeopleModal } from './MemberWorkspace';

const FileSide=lazy(()=>import('../file-manager/FileComparison').then(m=>({default:m.FileSide})));
function SubmissionFileActions({submission,file,current,compact=false}:{submission:Submission;file:MemberFile;current:boolean;compact?:boolean}){
  const [preview,setPreview]=useState<MemberOutput>();
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const params=new URLSearchParams({submission:submission.id,file:file.id});
  async function read(download:boolean){
    setBusy(true);setError('');
    try{
      const {file:output}=await memberRequest({action:'people_read_submission',submissionId:submission.id,fileId:file.id});
      const blob=await memberFile(output);
      if(download){const url=URL.createObjectURL(new Blob([blob],{type:'application/octet-stream'}));const a=document.createElement('a');a.href=url;a.download=blob.name;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),30000);}
      else setPreview(output);
    }catch(failure){setError(workspaceError(failure));}finally{setBusy(false);}
  }
  return <li className="people-item submission-file"><strong>{file.name}</strong>
    <div className="people-toolbar"><button type="button" disabled={busy} onClick={()=>void read(false)}>Preview</button><button type="button" disabled={busy} onClick={()=>void read(true)}>Download</button>
      {current&&compact&&<details className="submission-menu"><summary>File actions <ChevronDown size={14}/></summary><div><Link to={'/code-editor?'+params}>Open in Code Editor</Link><Link to={'/file-manager?'+params}>Open in File Manager</Link><Link to={'/file-manager?'+params+'&prepare=1'}>Prepare for Commit</Link></div></details>}{current&&!compact&&<><Link to={'/code-editor?'+params}>Open in Code Editor</Link><Link to={'/file-manager?'+params}>Open in File Manager</Link><Link to={'/file-manager?'+params+'&prepare=1'}>Prepare for Commit</Link></>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {preview&&<section><button type="button" onClick={()=>setPreview(undefined)}>Close preview</button><Suspense fallback={<p role="status">Loading preview…</p>}><FileSide name="Submitted file" path={file.name} value={preview}/></Suspense></section>}
  </li>;
}
const reviewNoticeEvent = 'luxraj:review-notices';
export { reviewNoticeEvent };

export function AdminTasks({ accounts, mode='all' }: { accounts: MemberAccount[]; mode?:'all'|'manage'|'terminated'|'review'|'history' }) {
  const [params]=useSearchParams();
  const [filter,setFilter]=useState('');const [query,setQuery]=useState('');const [page,setPage]=useState(0);const [showForm,setShowForm]=useState(mode==='all');
  const {confirm,confirmation}=usePeopleConfirm();
  const [tasks, setTasks] = useState<MemberTask[]>([]);
  const [total,setTotal]=useState(0);
  const [loading,setLoading]=useState(true);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [userId, setUserId] = useState('');
  const [type, setType] = useState('');
  const [description, setDescription] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  function refresh() { setReload(value => value + 1); window.dispatchEvent(new Event(reviewNoticeEvent)); }
  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    const timer=window.setTimeout(()=>{memberRequest({ action: 'people_tasks', ...(mode==='all'?{}:{mode,page,search:query,status:filter}) }, request.signal).then(result => {
      if (request.signal.aborted) return;
      setTasks(result.tasks);
      setSubmissions(result.submissions);setTotal(result.total??result.tasks.length);
    }).catch(failure => { if (!request.signal.aborted) setError(workspaceError(failure)); }).finally(()=>{if(!request.signal.aborted)setLoading(false);});},mode==='all'?0:200);
    return () => {window.clearTimeout(timer);request.abort();};
  }, [reload,mode,page,query,filter]);
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { id } = await memberRequest({ action: 'people_add_task', userId, type, description,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      setShowForm(mode==='all');
      setType('');
      setDescription('');
      setNotice(id + ' assigned.');
      refresh();
    } catch (failure) { setError(workspaceError(failure)); }
    finally { setBusy(false); }
  }
  async function seen(id: string) {
    setError('');
    try { await memberRequest({ action: 'people_seen', id }); refresh(); }
    catch (failure) { setError(workspaceError(failure)); }
  }
  const matches=(task:MemberTask)=> (!query||(task.id+' '+task.task_type+' '+(accounts.find(a=>a.id===task.user_id)?.profile?.full_name??'')).toLowerCase().includes(query.toLowerCase()))&&(!filter||task.status===filter);
  const currentSubmission=(s:Submission)=>tasks.some(t=>t.id===s.task_id&&t.submission_id===s.id&&t.status==='submitted');
  const visibleTasks=mode==='all'?tasks.filter(matches):tasks;
  const visibleSubs=submissions;
  async function erase(task:MemberTask){if(!await confirm('Permanently delete '+task.id+' and its submission records? Independent private files and committed GitHub files will be preserved.'))return;setError('');setBusy(true);
    try{await memberRequest({action:'people_delete_task',taskId:task.id});setNotice('Terminated task deleted.');if(tasks.length===1&&page>0)setPage(p=>p-1);refresh();}catch(failure){setError(workspaceError(failure));}finally{setBusy(false);}}
  const renderSubmission=(submission:Submission)=>{const task=tasks.find(t=>t.id===submission.task_id);const current=currentSubmission(submission);
    const p=new URLSearchParams({submission:submission.id});for(const file of submission.files)p.append('file',file.id);
    return <article key={submission.id} className="people-card"><h3>{submission.task_id}{!submission.seen&&<span className="people-status">New</span>}</h3><p>{submission.full_name} · {roleName[submission.role]}</p><time dateTime={submission.created_at}>{new Date(submission.created_at).toLocaleString()}</time>
      <details open={mode==='all'||params.get('submission')===submission.id?true:undefined}><summary>Submitted files ({submission.files.length})</summary><ul className="submission-files">{submission.files.map(file=><SubmissionFileActions key={file.id} submission={submission} file={file} current={current} compact={mode!=='all'}/>)}</ul>{current&&<Link to={'/website-controls?'+p.toString()}>Open as Website Controls input</Link>}
      {mode==='review'&&task&&<TaskReview task={task} name={undefined} refresh={refresh}/>}</details>
      {!submission.seen&&<button type="button" onClick={()=>void seen(submission.id)}>Mark read</button>}</article>;
  };
  return <div className={mode==='all'?'people-grid':'people-page'}>
    {confirmation}{loading&&<p role="status">Loading tasks…</p>}{notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
    {mode!=='all'&&<section className="people-panel"><div className="people-toolbar"><input type="search" placeholder="Search tasks or users" aria-label="Search tasks" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/>
    {mode==='manage'&&<select aria-label="Filter status" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}><option value="">All statuses</option>{['pending','working','finished','submitted','returned','rejected','completed'].map(s=><option key={s}>{s}</option>)}</select>}
    {mode==='manage'&&<button className="people-primary" type="button" onClick={()=>setShowForm(true)}>Assign new task</button>}<button onClick={refresh}>Refresh</button></div></section>}
    {(mode==='all'||mode==='manage'||mode==='terminated')&&
    <section className="people-panel">
      <h2>{mode==='terminated'?'Terminated tasks':'Assigned tasks'}</h2>
      {showForm&&mode!=='terminated'&&<form onSubmit={event => void add(event)}>
        <label>Assigned user<select value={userId} required onChange={event => setUserId(event.target.value)}>
          <option value="">Choose an existing user</option>
          {accounts.filter(account => account.profile && !account.profile.disabled).map(account =>
            <option key={account.id} value={account.id}>{account.profile?.full_name} ({roleName[account.profile!.role]})</option>)}
        </select></label>
        <label>Task type<input value={type} maxLength={150} onChange={event => setType(event.target.value)} required /></label>
        <label>Task description<textarea value={description} maxLength={4000} onChange={event => setDescription(event.target.value)} required /></label>
        <div className="people-toolbar"><button type="submit" className="people-primary" disabled={busy}>Assign task</button>{mode!=='all'&&<button type="button" disabled={busy} onClick={()=>{setType('');setDescription('');setUserId('');setShowForm(false);}}>Cancel</button>}</div>
      </form>}
      {!loading&&!visibleTasks.length&&<p>No matching tasks.</p>}
      {visibleTasks.map(task=>mode==='terminated'?<article key={task.id} className="people-card"><TaskSummary item={task}/><button className="people-danger" type="button" aria-label={'Permanently delete '+task.id} title="Permanently delete terminated task" disabled={busy||!!task.active_review} onClick={()=>void erase(task)}><Trash2 size={16}/></button></article>:
      <TaskReview key={task.id+'/'+task.status+'/'+task.submission_id} task={task} name={accounts.find(a=>a.id===task.user_id)?.profile?.full_name} refresh={refresh} compact={mode==='manage'} />)}
      {mode!=='all'&&<div className="people-toolbar"><button disabled={!page} onClick={()=>setPage(p=>p-1)}>Previous</button><small>Page {page+1} of {Math.max(1,Math.ceil(total/12))}</small><button disabled={(page+1)*12>=total} onClick={()=>setPage(p=>p+1)}>Next</button></div>}
    </section>}
    {(mode==='all'||mode==='review'||mode==='history')&&<section className="people-panel"><h2>{mode==='review'?'Awaiting review':mode==='history'?'Past submissions':'Submissions'}</h2>{!loading&&!visibleSubs.length&&<p>No matching submissions.</p>}{visibleSubs.map(renderSubmission)}
      {mode!=='all'&&<div className="people-toolbar"><button disabled={!page} onClick={()=>setPage(p=>p-1)}>Previous</button><small>Page {page+1} of {Math.max(1,Math.ceil(total/12))}</small><button disabled={(page+1)*12>=total} onClick={()=>setPage(p=>p+1)}>Next</button></div>}</section>}
  </div>;
}

function TaskReview({ task, name, refresh, compact=false }: { task: MemberTask; name?: string; refresh(): void; compact?:boolean }) {
  const {confirm,confirmation}=usePeopleConfirm();
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [forceReason,setForceReason]=useState('');
  async function forceComplete(){
    if(!forceReason.trim()||!await confirm('Force complete '+task.id+' without a GitHub commit? This records a manual override, not a publishing receipt.'))return;
    setBusy(true);setError('');try{await memberRequest({action:'people_force_complete',taskId:task.id,expectedStatus:task.status,submissionId:task.submission_id,reason:forceReason});refresh();}catch(failure){setError(workspaceError(failure));}finally{setBusy(false);}
  }
  async function decide(decision: 'returned' | 'rejected' | 'terminated') {
    if (decision === 'terminated' && !await confirm('Terminate ' + task.id + '? Drafts and submitted records are kept.')) return;
    setBusy(true);
    setError('');
    try {
      await memberRequest({ action: 'people_decide', taskId: task.id, decision, comment, submissionId: task.submission_id });
      refresh();
    } catch (failure) { setError(workspaceError(failure)); }
    finally { setBusy(false); }
  }
  return <article className="people-item">
    {name && <p>{name}</p>}
    <TaskSummary item={task} />
    {task.active_review && <p>GitHub review in progress. <Link to={'/source-control/commit?review=' + task.active_review}>Verify in Source Control</Link></p>}
    {confirmation}
    {!task.active_review && !['terminated','completed'].includes(task.status) && <details open={!compact?true:undefined}><summary>Task actions</summary>
      <label>Review comment for {task.id}<textarea maxLength={2000} value={comment} onChange={event => setComment(event.target.value)} /></label>
      <div className="workspace-actions">
        {!compact && task.status === 'submitted' && <>
          <button type="button" disabled={busy || !comment.trim()} onClick={() => void decide('returned')}>Return for Correction</button>
          <button type="button" disabled={busy || !comment.trim()} onClick={() => void decide('rejected')}>Reject</button>
        </>}
        <button type="button" disabled={busy} onClick={() => void decide('terminated')}>Terminate</button>
      </div>
      <details><summary>Force Complete (Super Admin override)</summary><p>Completes the task without publishing files or creating a GitHub commit. Enter a reason for the audit record.</p><label>Force completion reason<textarea maxLength={2000} value={forceReason} onChange={e=>setForceReason(e.target.value)}/></label><button className="people-danger" type="button" disabled={busy||!forceReason.trim()} onClick={()=>void forceComplete()}>Force Complete</button></details>
    </details>}
    {error && <p role="alert">{error}</p>}
  </article>;
}

const taskStatusLabels:Record<string,string>={pending:'Pending',working:'Working',finished:'Finished',submitted:'Submitted for Review',returned:'Returned for Correction',rejected:'Rejected',terminated:'Terminated',completed:'Completed'};
function TaskEditor({accounts,fixedUser,item,close,done}:{accounts:MemberAccount[];fixedUser?:string;item?:MemberTask;close():void;done(message:string):void}){
 const [user,setUser]=useState(item?.user_id??fixedUser??''),[type,setType]=useState(item?.task_type??''),[description,setDescription]=useState(item?.description??''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const person=accounts.find(a=>a.id===user);
 async function save(e:FormEvent){e.preventDefault();setBusy(true);setError('');try{if(item){await memberRequest({action:'people_edit_task',taskId:item.id,userId:user,type,description,expectedStatus:item.status});done('Task updated.');}else{const r=await memberRequest({action:'people_add_task',userId:user,type,description,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone});done(r.id+' assigned.');}}catch(e){setError(workspaceError(e));}finally{setBusy(false);}}
 return <PeopleModal title={item?'Modify task':'Assign New Task'} close={close} busy={busy}><form onSubmit={e=>void save(e)}><small>{item?item.id:'Task ID is generated automatically at assignment.'}</small><div className="people-form-grid"><label>Assigned user<select required value={user} disabled={busy||!!fixedUser||!!item&&item.status!=='pending'} onChange={e=>setUser(e.target.value)}><option value="">Choose user</option>{accounts.filter(a=>a.profile&&!a.profile.disabled).map(a=><option key={a.id} value={a.id}>{a.profile!.full_name}</option>)}</select></label><label>Role<input readOnly value={person?.profile?roleName[person.profile.role]:''}/></label></div>{item&&item.status==='pending'&&<small>Reassignment is allowed only before private work or submissions are linked.</small>}<label>Task type<input required maxLength={150} value={type} onChange={e=>setType(e.target.value)}/></label><label>Task description<textarea required maxLength={4000} rows={5} value={description} onChange={e=>setDescription(e.target.value)}/></label>{error&&<p role="alert">{error}</p>}<div className="people-toolbar people-footer"><button type="button" disabled={busy} onClick={close}>Cancel</button><button type="submit" className="people-primary" disabled={busy||!user}>{item?'Save task':'Assign task'}</button></div></form></PeopleModal>;
}
export function TaskDirectory({accounts,fixedUser,initialStatus=''}:{accounts:MemberAccount[];fixedUser?:string;initialStatus?:string}){
 const [filter,setFilter]=useState(initialStatus),[query,setQuery]=useState(''),[user,setUser]=useState(fixedUser??''),[role,setRole]=useState(''),[type,setType]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState(''),[sort,setSort]=useState<'asc'|'desc'>('desc'),[page,setPage]=useState(0),[advanced,setAdvanced]=useState(false);
 const [tasks,setTasks]=useState<MemberTask[]>([]),[counts,setCounts]=useState({all:0,active:0,submitted:0,completed:0,terminated:0}),[total,setTotal]=useState(0),[loading,setLoading]=useState(true);
 const [selected,setSelected]=useState(''),[record,setRecord]=useState<TaskRecord>(),[tab,setTab]=useState('overview'),[editor,setEditor]=useState<'new'|'edit'|null>(null),[revision,setRevision]=useState(0),[notice,setNotice]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const {confirm,confirmation}=usePeopleConfirm();
 function refresh(){setRevision(n=>n+1);window.dispatchEvent(new Event(reviewNoticeEvent));}
 function changeStatus(v:string){setFilter(v);setPage(0);}
 useEffect(()=>{const controller=new AbortController();setLoading(true);setError('');const timer=window.setTimeout(()=>memberRequest({action:'people_task_directory',page,search:query,status:filter,...(user?{userId:user}:{}),role,type,dateFrom:from,dateTo:to,sort},controller.signal).then(r=>{if(!controller.signal.aborted){setTasks(r.tasks);setTotal(r.total);setCounts(r.counts);}}).catch(e=>{if(!controller.signal.aborted)setError(workspaceError(e));}).finally(()=>{if(!controller.signal.aborted)setLoading(false);}),180);return()=>{clearTimeout(timer);controller.abort();};},[page,query,filter,user,role,type,from,to,sort,revision]);
 useEffect(()=>{if(!selected)return;const controller=new AbortController();setError('');memberRequest({action:'people_task_record',taskId:selected},controller.signal).then(r=>{if(!controller.signal.aborted)setRecord(r);}).catch(e=>{if(!controller.signal.aborted)setError(workspaceError(e));});return()=>controller.abort();},[selected,revision]);
 function open(id:string){setSelected(id);setRecord(undefined);setTab('overview');setNotice('');}
 async function erase(item:MemberTask){if(!await confirm('Permanently delete '+item.id+' and its submission records? Independent private files and committed files are retained.'))return;setBusy(true);setError('');try{await memberRequest({action:'people_delete_task',taskId:item.id});setSelected('');setRecord(undefined);setNotice('Terminated task deleted.');refresh();}catch(e){setError(workspaceError(e));}finally{setBusy(false);}}
 const item=record?.task;const owner=accounts.find(a=>a.id===item?.user_id);
 return <div className="people-page">{confirmation}{notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
 {!selected?<section className="people-panel"><div className="people-heading"><h2>{fixedUser?'Assigned tasks':'Task Management'}</h2><button className="people-primary" onClick={()=>setEditor('new')}><Plus size={16}/> Assign New Task</button></div>
 <div className="people-stats task-stat-grid">{([['all','All Tasks',''],['active','Active','active'],['submitted','In Review','submitted'],['completed','Completed','completed'],['terminated','Terminated','terminated']] as const).map(([key,label,status])=><button className={'people-stat'+(filter===status?' is-selected':'')} key={key} onClick={()=>changeStatus(status)}><small>{label}</small><strong>{counts[key]}</strong></button>)}</div>
 <div className="people-toolbar"><input type="search" aria-label="Search tasks" placeholder="Search task, ID or user..." value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/><select aria-label="Filter task status" value={filter} onChange={e=>changeStatus(e.target.value)}><option value="">All statuses</option><option value="active">Active</option>{Object.entries(taskStatusLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select><button aria-pressed={advanced} onClick={()=>setAdvanced(v=>!v)}>Filters</button><button onClick={refresh}>Refresh</button></div>
 {advanced&&<div className="people-form-grid task-filter-grid">{!fixedUser&&<label>User<select value={user} onChange={e=>{setUser(e.target.value);setPage(0);}}><option value="">All users</option>{accounts.filter(a=>a.profile).map(a=><option key={a.id} value={a.id}>{a.profile!.full_name}</option>)}</select></label>}<label>Role<select value={role} onChange={e=>{setRole(e.target.value);setPage(0);}}><option value="">All roles</option>{Object.entries(roleName).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label>Task type<input value={type} onChange={e=>{setType(e.target.value);setPage(0);}}/></label><label>From date<input type="date" value={from} onChange={e=>{setFrom(e.target.value);setPage(0);}}/></label><label>To date<input type="date" value={to} onChange={e=>{setTo(e.target.value);setPage(0);}}/></label><label>Sort<select value={sort} onChange={e=>{setSort(e.target.value as 'asc'|'desc');setPage(0);}}><option value="desc">Newest first</option><option value="asc">Oldest first</option></select></label></div>}
 {loading&&<p role="status">Loading tasks…</p>}<div className="people-table-wrap"><table className="people-table"><thead><tr><th>Task</th><th>Assigned to</th><th>Date</th><th>Status</th><th>Action</th></tr></thead><tbody>{tasks.map(t=><tr key={t.id}><td><strong>{t.task_type}</strong><small>{t.id}</small></td><td>{accounts.find(a=>a.id===t.user_id)?.profile?.full_name??'Member'}</td><td>{new Date(t.created_at).toLocaleDateString()}</td><td><span className={'people-status status-'+t.status}>{taskStatusLabels[t.status]}</span></td><td><button onClick={()=>open(t.id)}>Manage</button></td></tr>)}</tbody></table></div>{!loading&&!tasks.length&&<p>No matching tasks.</p>}<div className="people-toolbar"><small>{total} matching tasks</small><button disabled={!page} onClick={()=>setPage(p=>p-1)}>Previous</button><small>Page {page+1} of {Math.max(1,Math.ceil(total/12))}</small><button disabled={(page+1)*12>=total} onClick={()=>setPage(p=>p+1)}>Next</button></div></section>:
 <section className="people-panel task-workspace"><button className="people-back" onClick={()=>{setSelected('');setRecord(undefined);}}> <ArrowLeft size={16}/> All tasks</button>{!item?<p role="status">Loading task details…</p>:<><div className="people-heading"><div><h2>{item.task_type}</h2><small>{item.id}</small></div><span className={'people-status status-'+item.status}>{taskStatusLabels[item.status]}</span></div><div className="people-feedback"><strong>{owner?.profile?.full_name??'Member'}</strong> · {owner?.profile?roleName[owner.profile.role]:''}</div><nav className="people-tabs">{[['overview','Overview'],['submissions','Submissions'],['discussion','Discussion'],['activity','Activity'],['controls','Controls']].map(([key,label])=><button key={key} aria-pressed={tab===key} onClick={()=>setTab(key)}>{label}</button>)}</nav>
 {tab==='discussion'&&<TaskDiscussion taskId={item.id}/>}
 {tab==='overview'&&<><h3>Task instructions</h3><p className="people-description">{item.description}</p><p>Assigned {new Date(item.created_at).toLocaleString()}</p>{item.comment&&<p className="people-feedback">Review feedback: {item.comment}</p>}{item.status==='submitted'&&item.submission_id&&<Link to={'/pending-reviews?tab=tasks&submission='+item.submission_id}>Open pending review</Link>}{item.commit_sha&&<a target="_blank" rel="noreferrer" href={'https://github.com/'+item.commit_repository+'/commit/'+item.commit_sha}>View published commit</a>}</>}
 {tab==='submissions'&&<>{!record!.submissions.length&&<p>No submissions received.</p>}{record!.submissions.map(s=><details key={s.id}><summary>{new Date(s.created_at).toLocaleString()} · {s.files.length} files</summary><ul className="submission-files">{s.files.map(f=><SubmissionFileActions key={f.id} submission={s} file={f} current={false}/>)}</ul>{s.id===item.submission_id&&item.status==='submitted'&&<Link to={'/pending-reviews?tab=tasks&submission='+s.id}>Review submission</Link>}</details>)}</>}
 {tab==='activity'&&<div className="task-activity">{record!.activity.map(a=><article key={a.id}><strong>{a.event} · {taskStatusLabels[a.status]}</strong><small>{new Date(a.created_at).toLocaleString()}</small>{a.detail&&<p>{a.detail}</p>}</article>)}</div>}
 {tab==='controls'&&<>{['pending','working','finished','returned'].includes(item.status)&&!item.active_review&&<button onClick={()=>setEditor('edit')}>Modify task details / assignment</button>}{item.status==='terminated'?<button className="people-danger" disabled={busy||!!item.active_review} onClick={()=>void erase(item)}>Permanently delete terminated task</button>:<TaskReview key={item.id+item.status} task={item} refresh={refresh} compact/>}</>}
 </>}</section>}
 {editor&&<TaskEditor accounts={accounts} fixedUser={fixedUser} item={editor==='edit'?item:undefined} close={()=>setEditor(null)} done={message=>{setEditor(null);setNotice(message);refresh();}}/>}</div>;
}
