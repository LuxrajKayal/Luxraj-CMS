import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, ArrowUp, File, FileCode, Folder, FolderOpen, Grid2X2, List, X } from 'lucide-react';
import type { MockR2Grant, UniversalDraft } from '../../../supabase/functions/_shared/universal-drafts';
import { mockR2Bucket, mockR2Prefixes } from '../../../supabase/functions/_shared/universal-drafts';
import { acceptsType, nativeRequest } from './native-client';
import { workspaceError } from '../workspace/api';
import { downloadBlob, downloadPublishingTemplate, draftKey, draftZip, fileTarget, folderTarget, readUniversalDraft,
  selectedDrafts, targetKey, targetMatches, templateFile, type DraftMode, type DraftTarget } from './draft-transport';
import '../website-controls/website-controls.css';

type Location={tab:'own'|'shared'|'all'|'templates'|'r2';ownerId?:string;origin?:UniversalDraft['origin'];folderId?:string;path?:string};
type Props=DraftMode & {userId:string;label?:string;multiple?:boolean;folderOnly?:boolean;accept?:string;assignment?:boolean;
  onPick(drafts:UniversalDraft[],targets:DraftTarget[]):void|Promise<void>;onCancel():void;onTemplate?(file:File):void|Promise<void>;
  onLegacy?():void;onDenied?():void;busy?:boolean;errorMessage?:string;initialTab?:Location['tab'];};
type Row={key:string;name:string;target?:DraftTarget;next?:Location;file?:UniversalDraft;size?:number};
export function UniversalDraftExplorer({member=false,appId,userId,label='Open Draft',multiple=true,folderOnly=false,accept='',assignment=false,
  onPick,onCancel,onTemplate,onLegacy,onDenied,busy=false,errorMessage,initialTab}:Props) {
  const [drafts,setDrafts]=useState<UniversalDraft[]>([]);
  const [mockGrants,setMockGrants]=useState<MockR2Grant[]>([]);
  const [location,setLocation]=useState<Location>({tab:initialTab??(assignment?'all':'own')});
  const [history,setHistory]=useState<Location[]>([]),[forward,setForward]=useState<Location[]>([]);
  const [selected,setSelected]=useState<DraftTarget[]>([]),[search,setSearch]=useState(''),[view,setView]=useState<'list'|'grid'>('list');
  const [error,setError]=useState(''),[loading,setLoading]=useState(true),[working,setWorking]=useState(false),[version,setVersion]=useState(0);
  const dialog=useRef<HTMLDialogElement>(null), cancel=useRef(onCancel);cancel.current=onCancel;
  const locked=busy||working;const lockedRef=useRef(locked);lockedRef.current=locked;
  useEffect(()=>{const el=dialog.current!;const previous=document.activeElement as HTMLElement|null;
    if(typeof el.showModal==='function')el.showModal();else el.open=true;
    const close=(e:Event)=>{e.preventDefault();if(!lockedRef.current)cancel.current();};el.addEventListener('cancel',close);
    return()=>{el.removeEventListener('cancel',close);if(typeof el.close==='function'&&el.open)el.close();if(previous?.isConnected)previous.focus();};
  },[]);
  useEffect(()=>{const controller=new AbortController();setLoading(true);setError('');
    void nativeRequest({action:'native_workspace_drafts',member,appId},controller.signal).then(data=>{
      if(!controller.signal.aborted){setDrafts(data.drafts);setSelected(old=>old.filter(t=>data.drafts.some(d=>targetMatches(t,d))));}
    }).catch(e=>{if(!controller.signal.aborted){if(e instanceof Error&&['assignment_revoked','member_forbidden'].includes(e.message))onDenied?.();setError(workspaceError(e));}})
    .finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();
  },[member,appId,version]);
  const tab=location.tab;
  useEffect(()=>{if(tab!=='r2')return;const ctrl=new AbortController();setMockGrants([]);setError('');void nativeRequest({action:'native_mock_r2_access',member,appId},ctrl.signal).then(r=>{if(!ctrl.signal.aborted)setMockGrants(r.grants);}).catch(e=>{if(!ctrl.signal.aborted)setError(workspaceError(e));});return()=>ctrl.abort();},[tab,member,appId]);
  const scope=drafts.filter(d=>tab==='own'?d.ownerId===userId:tab==='shared'?d.ownerId!==userId:tab==='all'?!member:false);
  function navigate(next:Location,record=true) {
    if(locked)return;
    if(record){setHistory(old=>[...old,location]);setForward([]);}
    setLocation(next);setSearch('');if(!multiple)setSelected([]);
  }
  function up() {
    if(location.path&&location.folderId){
      const path=location.path.split('/').slice(0,-1).join('/');
      navigate(path?{...location,path}:{tab,ownerId:location.ownerId,origin:location.origin});
    }else if(location.ownerId)navigate({tab});
  }
  const rows:Row[]=[];
  const ownerView=(tab==='all'||tab==='shared')&&!location.ownerId;
  if(ownerView) {
    for(const d of scope){const key=d.origin+':'+d.ownerId;if(rows.some(r=>r.key===key))continue;
      rows.push({key,name:d.ownerName+' · '+(d.origin==='admin'?'Admin':'Member'),next:{tab,ownerId:d.ownerId,origin:d.origin}});}
  } else if(tab==='own'||tab==='shared'||tab==='all') {
    const current=scope.filter(d=>!location.ownerId||(d.ownerId===location.ownerId&&d.origin===location.origin));
    for(const d of current){
      if(location.folderId&&d.folderId!==location.folderId)continue;
      const prefix=location.path?location.path+'/':'';
      if(!d.path.startsWith(prefix))continue;
      const rest=d.path.slice(prefix.length),parts=rest.split('/');
      if(parts.length>1&&d.folderId){
        const path=prefix+parts[0],t=folderTarget(d,path),key=targetKey(t);
        if(!rows.some(r=>r.key===key))rows.push({key,name:parts[0],target:t,next:{tab,ownerId:d.ownerId,origin:d.origin,folderId:d.folderId,path}});
      }else if(!folderOnly&&acceptsType(d.name,accept,d.mime)){
        const t=fileTarget(d);rows.push({key:draftKey(d),name:d.name,target:t,file:d,size:d.size});
      }
    }
  }
  const currentFolder=location.folderId&&location.path?scope.find(d=>d.folderId===location.folderId&&d.ownerId===location.ownerId&&d.origin===location.origin&&d.path.startsWith(location.path!+'/')):undefined;
  const folder=currentFolder?folderTarget(currentFolder,location.path!):undefined;
  const picked=selectedDrafts(drafts,selected);
  const visible=rows.filter(r=>r.name.toLowerCase().includes(search.toLowerCase())).sort((a,b)=>Number(!a.next)-Number(!b.next)||a.name.localeCompare(b.name));
  const validSelection=picked.length>0 && (multiple||picked.length===1) && (folderOnly||picked.every(d=>acceptsType(d.name,accept,d.mime)));
  function toggle(target:DraftTarget) {
    if(locked)return;
    if(!multiple&&target.kind==='folder'&&!folderOnly)return;
    setSelected(old=>old.some(t=>targetKey(t)===targetKey(target))?old.filter(t=>targetKey(t)!==targetKey(target)):multiple?[...old,target]:[target]);
  }
  async function download() {
    if(!picked.length)return;setWorking(true);setError('');
    try {
      const files=await Promise.all(picked.map(async d=>({path:d.path,file:await readUniversalDraft(d,{member,appId})})));
      if(files.length===1&&!selected.some(t=>t.kind==='folder'))downloadBlob(files[0].file.name,files[0].file);
      else downloadBlob('drafts.zip',await draftZip(files));
    }catch(e){setError(e instanceof Error?e.message:workspaceError(e));}finally{setWorking(false);}
  }
  function openCurrentFolder() {
    if(!folder)return;
    const items=selectedDrafts(drafts,[folder]);
    if(!folderOnly&&items.some(d=>!acceptsType(d.name,accept,d.mime))){setError('The folder contains files outside the requested file types.');return;}
    if(!multiple&&!folderOnly&&items.length!==1){setError('This application requests only one file.');return;}
    void onPick(items,[folder]);
  }
  const tabs:Location['tab'][]=assignment?['all']:['own','shared',...(!member?['all' as const]:[]),'templates','r2'];
  const tabNames={own:'My Drafts',shared:'Shared Drafts',all:'All Drafts',templates:'System Templates',r2:'R2 (mock)'};
  return createPortal(<dialog className="website-explorer" ref={dialog} aria-label={label}>
    <header className="website-explorer-header"><FolderOpen size={22}/><div><h2>{label}</h2><small>CMS draft workspace</small></div><button type="button" aria-label="Close draft explorer" disabled={locked} onClick={onCancel}><X size={18}/></button></header>
    <div className="website-explorer-tools">
      <button type="button" aria-label="Back" disabled={locked||!history.length} onClick={()=>{setForward(old=>[...old,location]);navigate(history.at(-1)!,false);setHistory(old=>old.slice(0,-1));}}><ArrowLeft size={17}/></button>
      <button type="button" aria-label="Forward" disabled={locked||!forward.length} onClick={()=>{setHistory(old=>[...old,location]);navigate(forward.at(-1)!,false);setForward(old=>old.slice(0,-1));}}><ArrowRight size={17}/></button>
      <button type="button" aria-label="Up one folder" disabled={locked||!location.ownerId} onClick={up}><ArrowUp size={17}/></button>
      <nav className="website-breadcrumb" aria-label="Draft folder path"><button type="button" disabled={locked} onClick={()=>navigate({tab})}>{tabNames[tab]}</button>{location.ownerId&&<button type="button" disabled={locked} onClick={()=>navigate({tab,ownerId:location.ownerId,origin:location.origin})}>{scope.find(d=>d.ownerId===location.ownerId)?.ownerName??'Owner'}</button>}{location.path?.split('/').map((p,i,a)=><button type="button" disabled={locked} key={i} onClick={()=>navigate({...location,path:a.slice(0,i+1).join('/')})}>{p}</button>)}</nav>
      <input type="search" aria-label="Search current draft folder" placeholder="Search folder" value={search} onChange={e=>setSearch(e.target.value)}/>
      <button type="button" aria-label="List view" aria-pressed={view==='list'} onClick={()=>setView('list')}><List size={17}/></button>
      <button type="button" aria-label="Icon view" aria-pressed={view==='grid'} onClick={()=>setView('grid')}><Grid2X2 size={17}/></button>
      <button type="button" disabled={locked||loading} onClick={()=>setVersion(v=>v+1)}>Refresh</button>
    </div>
    <div className="website-explorer-body"><aside aria-label="Draft locations"><h3>Locations</h3>{tabs.map(t=><div key={t} className="website-tree-row"><button type="button" disabled={locked} aria-pressed={tab===t} onClick={()=>{navigate({tab:t});setSelected([]);}}>{t==='templates'?<FileCode size={16}/>:<Folder size={16}/>} {tabNames[t]}</button></div>)}</aside>
      <section className="website-explorer-content" aria-label="Draft files and folders">
        {(errorMessage||error)&&<p role="alert">{errorMessage||error}</p>}
        {tab==='templates'?<><h3>Official system templates</h3><p>publishing.json · v1 · Read-only</p><button type="button" onClick={downloadPublishingTemplate}>Download template</button>{onTemplate&&acceptsType('publishing.json',accept,'application/json')&&<button type="button" disabled={locked} onClick={()=>void onTemplate(templateFile())}>Open publishing.json</button>}</>:
        tab==='r2'?<><h3>Cloudflare R2 — Mock only</h3><p>No live connection. Mock paths cannot return live asset bytes.</p><strong>{mockR2Bucket}</strong><ul>{(member?mockGrants.map(g=>g.path+(g.kind==='folder'?'/':'')):mockR2Prefixes.map(p=>p+'/')).map(p=><li key={p}>{p}</li>)}</ul>{member&&!mockGrants.length&&<p>No mock R2 access assigned to this application.</p>}</>:
        <>{loading?<p role="status">Loading drafts…</p>:!visible.length?<p>No matching drafts.</p>:null}
          <div className={'website-file-entries is-'+view}>
            {visible.map(r=><div key={r.key} className="universal-draft-row">
              {r.target&&((r.target.kind==='folder'&&multiple)||r.target.kind==='file'||folderOnly)&&<input type={multiple?'checkbox':'radio'} name="universal-draft" disabled={locked} aria-label={'Select '+r.name} checked={selected.some(t=>targetKey(t)===targetKey(r.target!))} onChange={()=>toggle(r.target!)}/>}
              <button type="button" className="website-file-entry" disabled={locked} aria-pressed={r.target?selected.some(t=>targetKey(t)===targetKey(r.target!)):undefined} onClick={()=>r.next?navigate(r.next):r.target&&toggle(r.target)} onDoubleClick={()=>{if(!r.next&&r.file&&!multiple&&!locked)void onPick([r.file],[fileTarget(r.file)]);}}>
                {r.next?<Folder className="folder-icon" size={view==='grid'?34:19}/>:<File size={view==='grid'?34:19}/>}<span>{r.name}</span><small>{r.next?'Folder':(r.size??0).toLocaleString()+' B'}{r.file?.locked?' · Submitted':''}</small>
              </button>
            </div>)}
          </div>
        </>}
      </section>
    </div>
    <footer className="website-explorer-footer"><div className="website-selected"><strong>{picked.length} files selected</strong>{selected.map(t=><span key={targetKey(t)}>{t.path}<button type="button" disabled={locked} aria-label={'Remove '+t.path} onClick={()=>setSelected(old=>old.filter(x=>targetKey(x)!==targetKey(t)))}><X size={13}/></button></span>)}</div>
      <div className="website-explorer-actions">
        {onLegacy&&<button type="button" disabled={locked} onClick={onLegacy}>Repository drafts</button>}
        {!assignment&&<button type="button" disabled={locked||!picked.length} onClick={()=>void download()}>Download selected</button>}
        {folder&&<button type="button" disabled={locked} onClick={openCurrentFolder}>{assignment?'Assign entire folder':'Open entire folder'}</button>}
        <button type="button" disabled={locked} onClick={onCancel}>Cancel</button>
        <button type="button" className="website-primary" disabled={locked||!validSelection} onClick={()=>void onPick(picked,selected)}>{assignment?'Assign selected':'Open selected'}</button>
      </div>
    </footer>
  </dialog>,document.body);
}
