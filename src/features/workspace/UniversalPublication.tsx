import { useRef, useState } from 'react';
import type { CommitReceipt, ReviewFile, Repository } from '../../../supabase/functions/_shared/workspace-contracts';
import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { maxFileBytes } from '../../../supabase/functions/_shared/workspace-contracts';
import { mockR2Bucket, publishingTemplateText, validDirectory, type UniversalDraft } from '../../../supabase/functions/_shared/universal-drafts';
import { useAuth } from '../../core/auth/AuthProvider';
import { UniversalDraftExplorer } from '../app-engine/UniversalDraftExplorer';
import { downloadPublishingTemplate, draftKey, readUniversalDraft, targetKey, targetMatches, type DraftTarget } from '../app-engine/draft-transport';
import { NativePicker } from '../app-engine/NativePicker';
import { useUnsavedApp } from '../app-engine/PreviewChrome';
import { nativeRequest, packFile } from '../app-engine/native-client';
import { useEditBuffers } from './EditBuffers';
import { workspaceError, workspaceRequest } from './api';
import { useWorkspace } from './WorkspaceLayout';
import { destinationPath, emptyMapping, manualPlan, resolvePublishing, ruleFile, validateMappings, type Mapping, type PublicationMode, type Provider } from './publication-rules';
import '../app-engine/app-engine.css';

type Prepared=Mapping & {repositoryId:number;originalBlob:string|null;unchanged:boolean;revision?:string};
const groupKey=(m:Prepared)=>JSON.stringify([m.repositoryId,m.branch]);
function batches(rows:Prepared[],limit:number){
  const out:Prepared[][]=[];let size=0;
  for(const row of rows){let batch=out.at(-1);
    if(!batch||groupKey(batch[0])!==groupKey(row)||batch.length>=limit||size+row.source.size>maxFileBytes){batch=[];out.push(batch);size=0;}
    batch.push(row);size+=row.source.size;
  }return out;
}
export function UniversalPublication({onBusy,onChanged}:{onBusy?(busy:boolean):void;onChanged?():void}){
  const {session}=useAuth(),userId=session?.user.id??'';
  const {workspace,select}=useWorkspace();
  const {buffers}=useEditBuffers(),bufferRef=useRef(buffers);bufferRef.current=buffers;
  const [tab,setTab]=useState<'drafts'|'rules'|'review'>('drafts');
  const [sources,setSources]=useState<UniversalDraft[]>([]),[targets,setTargets]=useState<DraftTarget[]>([]);
  const [rows,setRows]=useState<Mapping[]>([]),[mode,setMode]=useState<PublicationMode>('');
  const [rule,setRule]=useState(''),[ruleName,setRuleName]=useState(''),[anchor,setAnchor]=useState<UniversalDraft>();
  const [issues,setIssues]=useState<string[]>([]),[name,setName]=useState(''),[picker,setPicker]=useState<'sources'|'rule'>();
  const [destinationPicker,setDestinationPicker]=useState<Mapping>();
  const [folderMap,setFolderMap]=useState({target:'',provider:'github' as Provider,repository:'',branch:'',bucket:mockR2Bucket,directory:'',preferred:''});
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [prepared,setPrepared]=useState<Prepared[]|null>(null),[mockReady,setMockReady]=useState(false),[limit,setLimit]=useState(20);
  const [message,setMessage]=useState(''),[receipts,setReceipts]=useState<CommitReceipt[]>([]);
  const [statuses,setStatuses]=useState<Record<string,string>>({}),[recovery,setRecovery]=useState('');
  const [branches,setBranches]=useState<Record<number,string[]>>({});
  const validation=validateMappings(rows,mode,workspace.repositories.map(r=>r.name));
  useUnsavedApp(busy,'Publication is in progress. Leaving may interrupt the operation; retained drafts must be reconciled before retrying.');
  function setWorking(value:boolean){setBusy(value);onBusy?.(value);}
  function invalidate(){setPrepared(null);setMockReady(false);setError('');setNotice('');setRecovery('');}
  function update(key:string,patch:Partial<Mapping>){setRows(old=>old.map(r=>r.key===key?{...r,...patch}:r));invalidate();}
  function apply(text:string,files:UniversalDraft[],selection:DraftTarget[],ruleAnchor:UniversalDraft|undefined){
    const result=resolvePublishing(text,files,selection,ruleAnchor);
    setMode(result.mode);setName(result.name);setRows(result.rows);setIssues(result.issues);invalidate();
  }
  async function chooseSources(files:UniversalDraft[],selection:DraftTarget[]){
    setPicker(undefined);setSources(files);setTargets(selection);setRows(manualPlan(files));setIssues([]);setRule('');setRuleName('');setAnchor(undefined);setMode('');setName('');setStatuses({});setReceipts([]);invalidate();
    // Only a root instruction file is auto-detected. Nested instructions are never guessed.
    const roots=selection.filter(t=>t.kind==='folder');
    const candidates=files.filter(d=>ruleFile(d)&&(!d.folderId||roots.some(t=>t.folderId===d.folderId&&t.ownerId===d.ownerId&&d.path===t.path+'/publishing.json')));
    if(candidates.length===1){
      setWorking(true);
      try{const d=candidates[0],text=await(await readUniversalDraft(d,{})).text();setRule(text);setRuleName(d.path);setAnchor(d);apply(text,files,selection,d);}
      catch(e){setError(workspaceError(e));}finally{setWorking(false);}
    }else if(candidates.length>1)setIssues(['Multiple publishing.json files found. Select the intended rule manually.']);
  }
  async function loadRule(file:File,label:string,d?:UniversalDraft){
    if(file.size>1024*1024){setError('Publishing instructions must be at most 1 MiB.');return;}
    const text=await file.text();setRule(text);setRuleName(label);setAnchor(d);apply(text,sources,targets,d);setTab('rules');
  }
  async function pickRule(files:UniversalDraft[]){
    setPicker(undefined);if(files.length!==1)return;
    setWorking(true);try{const d=files[0];const f=await readUniversalDraft(d,{});
      await loadRule(f,d.path,d);
    }catch(e){setError(workspaceError(e));}finally{setWorking(false);}
  }
  function mapFolder(){
    const folder=targets.find(t=>targetKey(t)===folderMap.target&&t.kind==='folder');
    const name=folderMap.preferred||folder?.path.split('/').at(-1)||'';
    if(!folder||!filePath([name])||!validDirectory(folderMap.directory))return;
    const assignments=sources.filter(d=>!ruleFile(d)&&targetMatches(folder,d)).map(d=>{
      const suffix=d.path.slice(folder.path.length+1).split('/');
      return {...emptyMapping(d),provider:folderMap.provider,repository:folderMap.repository,branch:folderMap.branch,bucket:folderMap.bucket,
        directory:[folderMap.directory,name,...suffix.slice(0,-1)].filter(Boolean).join('/'),filename:suffix.at(-1)!};
    });
    const ids=new Set(assignments.map(r=>draftKey(r.source)));
    setRows(old=>[...old.filter(r=>!ids.has(draftKey(r.source))),...assignments]);invalidate();
  }
  async function branchOptions(repo:Repository){
    if(branches[repo.id])return;try{const data=await nativeRequest({action:'native_branches',repositoryId:repo.id});setBranches(old=>({...old,[repo.id]:data.branches}));}catch(e){setError(workspaceError(e));}
  }
  async function useScope(repositoryId:number,branch:string){
    if(!await select(repositoryId,branch))throw Error('selection_changed');
  }
  async function review(){
    invalidate();setReceipts([]);setStatuses({});
    if(issues.length||!validation.valid)return;
    setWorking(true);setTab('review');
    try{
      const active=rows.filter(r=>r.included);
      // No live GitHub staging/committing or R2 object writes during mock validation.
      if(validation.mock){
        for(const r of active)await readUniversalDraft(r.source,{});
        for(const r of active.filter(r=>r.provider==='github')){
          const repo=workspace.repositories.find(x=>x.name===r.repository)!;
          const result=await nativeRequest({action:'native_branches',repositoryId:repo.id});
          if(!result.branches.includes(r.branch))throw Error('branch_not_found');
        }
        setMockReady(true);setNotice('Mock R2 plan resolved. Live publication is disabled for this entire plan. No files were uploaded or staged.');return;
      }
      const max=await workspaceRequest({action:'commit_limit'});setLimit(max.maximumFiles);
      const ready:Prepared[]=[];
      const groups=new Map<string,Mapping[]>();
      for(const r of active){const key=JSON.stringify([r.repository,r.branch]);groups.set(key,[...(groups.get(key)??[]),r]);}
      for(const group of groups.values()){
        const repo=workspace.repositories.find(r=>r.name===group[0].repository)!;const branch=group[0].branch;
        await useScope(repo.id,branch);
        const scope={repositoryId:repo.id,branch};
        const [root,existing,changed]=await Promise.all([workspaceRequest({action:'file_manager_tree',...scope,path:[]}),workspaceRequest({action:'file_drafts',...scope}),workspaceRequest({action:'changes',...scope})]);
        for(const r of group){
          const path=destinationPath(r);
          if(bufferRef.current[JSON.stringify([repo.id,branch,path])])throw Error('Unsaved editor buffer: '+path);
          await readUniversalDraft(r.source,{});
          const {original}=await workspaceRequest({action:'file_inspect',...scope,path:path.split('/'),commit:root.commit,createFolders:true});
          const previous=existing.drafts.find(d=>d.path===path&&!d.committedSha);
          const unchanged=original?.sha256===r.source.digest&&original.size===r.source.size;
          if(previous&&(previous.sha256!==r.source.digest||previous.originalBlob!==(original?.blob??null)))throw Error('Existing staged draft conflicts: '+path);
          if(!previous&&changed.files.some(d=>d.path===path))throw Error('Existing text draft conflicts: '+path);
          ready.push({...r,repositoryId:repo.id,originalBlob:original?.blob??null,unchanged,revision:previous?.revision});
        }
      }
      setPrepared(ready);setNotice('All included sources and destinations verified. Review replacements before confirming.');
    }catch(e){setError(e instanceof Error&&e.message.includes(': ')?e.message:workspaceError(e));}
    finally{setWorking(false);}
  }
  async function publish(){
    if(!prepared||!message.trim()||busy||validation.mock||issues.length)return;
    setWorking(true);setError('');setNotice('');setRecovery('');
    let currentReview='';
    try{
      const pending=prepared.filter(r=>!r.unchanged).sort((a,b)=>groupKey(a).localeCompare(groupKey(b)));
      const completed=new Set(prepared.filter(r=>r.unchanged).map(r=>r.key));
      for(const r of prepared.filter(r=>r.unchanged))setStatuses(old=>({...old,[r.key]:'Already identical on GitHub'}));
      for(const batch of batches(pending,limit)){
        const scope={repositoryId:batch[0].repositoryId,branch:batch[0].branch};await useScope(scope.repositoryId,scope.branch);
        const root=await workspaceRequest({action:'file_manager_tree',...scope,path:[]});const selected:ReviewFile[]=[];
        for(const r of batch){
          const path=destinationPath(r),segments=path.split('/');
          if(bufferRef.current[JSON.stringify([scope.repositoryId,scope.branch,path])])throw Error('Unsaved editor buffer: '+path);
          const inspected=await workspaceRequest({action:'file_inspect',...scope,path:segments,commit:root.commit,createFolders:true});
          if((inspected.original?.blob??null)!==r.originalBlob)throw Error('Destination changed since review: '+path);
          const existing=await workspaceRequest({action:'file_drafts',...scope});
          const old=existing.drafts.find(d=>d.path===path&&!d.committedSha);
          if(old&&(old.sha256!==r.source.digest||old.originalBlob!==r.originalBlob))throw Error('Conflicting staged file: '+path);
          let revision=old?.revision;
          if(!revision){
            const file=await readUniversalDraft(r.source,{}),packed=await packFile(r.source.id,file.name,file);
            const result=await workspaceRequest({action:'file_save',...scope,path:segments,commit:inspected.commit,originalBlob:r.originalBlob,
              contents:packed.contents,size:packed.size,sha256:packed.sha256,mime:packed.mime,createFolders:true});
            revision=result.draft.revision;
          }
          selected.push({path,revision});setStatuses(old=>({...old,[r.key]:'Staged for commit'}));
        }
        const review=await workspaceRequest({action:'review_commit',...scope,files:selected,message:message.trim()});
        currentReview=review.id;
        const receipt=await workspaceRequest({action:'confirm_commit',...scope,reviewId:review.id});
        setReceipts(old=>[...old,receipt]);currentReview='';
        if(receipt.retained===null){setRecovery(review.id);throw Error('Commit written; draft reconciliation is pending: '+receipt.sha);}
        for(const r of batch){completed.add(r.key);setStatuses(old=>({...old,[r.key]:'Committed '+receipt.sha.slice(0,12)}));}
      }
      // Only clean private admin outputs after every requested destination for that source is verified.
      let retained=0;
      for(const d of sources.filter(d=>d.origin==='admin'&&d.ownerId===userId&&!ruleFile(d))){
        const assigned=prepared.filter(r=>draftKey(r.source)===draftKey(d));
        if(!assigned.length||assigned.some(r=>!completed.has(r.key)))continue;
        try{await nativeRequest({action:'native_workspace_cleanup',id:d.id,digest:d.digest,destinations:assigned.map(r=>({repositoryId:r.repositoryId,branch:r.branch,path:destinationPath(r)}))});}
        catch{retained++;}
      }
      setNotice('GitHub publication completed.'+(retained?' '+retained+' source drafts were retained because cleanup could not be verified.':''));
      setPrepared(null);onChanged?.();
    }catch(e){
      if(currentReview)setRecovery(currentReview);
      setError(e instanceof Error&&e.message.includes(': ')?e.message:workspaceError(e));
      setPrepared(null);onChanged?.();
    }finally{setWorking(false);}
  }
  const providerLabel=(p:Provider)=>p==='github'?'GitHub':p==='r2'?'R2 (mock)':'Unassigned';
  return <section className="universal-publication app-engine-panel" aria-label="Universal publication">
    <h2>Universal publication</h2>
    <nav className="workspace-actions" aria-label="Publication tabs">{(['drafts','rules','review'] as const).map(t=><button type="button" key={t} aria-pressed={tab===t} disabled={busy} onClick={()=>setTab(t)}>{t==='drafts'?'Drafts':t==='rules'?'Publishing Rules':'Review & Publish'}</button>)}</nav>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {tab==='drafts'&&<>
      <div className="workspace-actions"><button type="button" disabled={busy} onClick={()=>setPicker('sources')}>Select draft files or folders</button><button type="button" disabled={busy} onClick={downloadPublishingTemplate}>Download publishing template</button></div>
      {sources.length>0&&<><p>{sources.length} source files selected · {targets.filter(t=>t.kind==='folder').length} folders</p><ul className="source-tree">{sources.map(d=><li key={draftKey(d)}>{d.path} · {d.ownerName}{ruleFile(d)?' · Publication instruction':''}</li>)}</ul><button type="button" disabled={busy} onClick={()=>setTab('rules')}>Configure publication</button></>}
    </>}
    {tab==='rules'&&<>
      <div className="workspace-actions">
        <button type="button" disabled={busy} onClick={()=>setPicker('rule')}>Load saved publishing rule</button>
        <label>Import JSON <input type="file" accept=".json,application/json" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void loadRule(f,f.name);e.currentTarget.value='';}}/></label>
        <button type="button" disabled={busy} onClick={()=>{setRule(publishingTemplateText);setRuleName('Official template');setAnchor(undefined);setIssues(['Apply the completed template before publication.']);invalidate();}}>Load official template</button>
        {rule&&<button type="button" disabled={busy} onClick={()=>{setRule('');setRuleName('');setAnchor(undefined);setIssues([]);invalidate();}}>Use manual assignments (discard rule errors)</button>}
      </div>
      {rule&&anchor&&<button type="button" disabled={busy} onClick={()=>{setAnchor(undefined);apply(rule,sources,targets,undefined);}}>Apply relative to selected draft folder</button>}
      {rule&&<><label>Publishing rule · {ruleName}<textarea rows={12} value={rule} disabled={busy} onChange={e=>{setRule(e.target.value);setIssues(['Rule changed. Apply it before publication.']);invalidate();}}/></label><button type="button" disabled={busy} onClick={()=>apply(rule,sources,targets,anchor)}>Validate & apply rule</button></>}
      <label>Publication name <input value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></label>
      <label>Publication mode <select value={mode} disabled={busy} onChange={e=>{setMode(e.target.value as PublicationMode);invalidate();}}><option value="">Select mode</option><option value="repository">Repository</option><option value="r2">R2 (mock)</option><option value="combined">Combined (mock R2)</option></select></label>
      {!!issues.length&&<div role="alert"><strong>Unresolved publishing instructions</strong><ul>{issues.map((s,i)=><li key={i}>{s}</li>)}</ul><p>Correct the JSON and apply it again, or explicitly discard its errors and assign destinations manually.</p></div>}
      {targets.some(t=>t.kind==='folder')&&<details><summary>Assign entire folder manually</summary>
        <label>Source folder <select value={folderMap.target} onChange={e=>setFolderMap(v=>({...v,target:e.target.value}))}><option value="">Select folder</option>{targets.filter(t=>t.kind==='folder').map(t=><option key={targetKey(t)} value={targetKey(t)}>{t.path}</option>)}</select></label>
        <label>Provider <select value={folderMap.provider} onChange={e=>setFolderMap(v=>({...v,provider:e.target.value as Provider}))}><option value="github">GitHub</option><option value="r2">R2 (mock)</option></select></label>
        {folderMap.provider==='github'?<><label>Repository <select value={folderMap.repository} onChange={e=>setFolderMap(v=>({...v,repository:e.target.value,branch:''}))}><option value="">Choose repository</option>{workspace.repositories.map(r=><option key={r.id} value={r.name}>{r.name}</option>)}</select></label><label>Branch <input value={folderMap.branch} onChange={e=>setFolderMap(v=>({...v,branch:e.target.value}))}/></label></>:<p>Bucket: {mockR2Bucket} (mock)</p>}
        <label>Destination directory <input value={folderMap.directory} onChange={e=>setFolderMap(v=>({...v,directory:e.target.value}))}/></label>
        <label>Preferred folder name (blank preserves original) <input value={folderMap.preferred} onChange={e=>setFolderMap(v=>({...v,preferred:e.target.value}))}/></label>
        <button type="button" disabled={busy||!folderMap.target||!validDirectory(folderMap.directory)||(!!folderMap.preferred&&!filePath([folderMap.preferred]))} onClick={mapFolder}>Apply folder destination</button>
      </details>}
      {!!rows.length&&<div className="publication-table"><table><thead><tr><th>Include / Source</th><th>Destination</th><th>Path and name</th><th>Validation</th></tr></thead><tbody>
        {rows.map(r=>{const repo=workspace.repositories.find(x=>x.name===r.repository);return <tr key={r.key}>
          <td><label><input type="checkbox" checked={r.included} disabled={busy} onChange={e=>update(r.key,{included:e.target.checked})}/> {r.source.path}</label><small> · {r.source.ownerName}</small>
          <button type="button" disabled={busy} onClick={()=>{setRows(old=>[...old,emptyMapping(r.source,draftKey(r.source)+':'+crypto.randomUUID())]);invalidate();}}>Add destination</button></td>
          <td><select aria-label={'Provider '+r.source.path} value={r.provider} disabled={busy} onChange={e=>update(r.key,{provider:e.target.value as Provider})}><option value="">Unassigned</option><option value="github">GitHub</option><option value="r2">R2 (mock)</option></select>
          {r.provider==='github'&&<><select aria-label={'Repository '+r.source.path} value={r.repository} disabled={busy} onChange={e=>{const selected=workspace.repositories.find(x=>x.name===e.target.value);update(r.key,{repository:e.target.value,branch:''});if(selected)void branchOptions(selected);}}><option value="">Choose repository</option>{r.repository&&!repo&&<option value={r.repository}>{r.repository} (unavailable)</option>}{workspace.repositories.map(x=><option value={x.name} key={x.id}>{x.name}</option>)}</select>
          <input aria-label={'Branch '+r.source.path} value={r.branch} list={repo?'publication-branches-'+repo.id:undefined} disabled={busy} onFocus={()=>{if(repo)void branchOptions(repo);}} onChange={e=>update(r.key,{branch:e.target.value})} placeholder="Branch"/>
          {repo&&<datalist id={'publication-branches-'+repo.id}>{(branches[repo.id]??[]).map(b=><option key={b} value={b}/>)}</datalist>}
          <button type="button" disabled={busy} onClick={()=>setDestinationPicker(r)}>Choose repository folder</button></>}
          {r.provider==='r2'&&<select aria-label={'Bucket '+r.source.path} value={r.bucket} disabled={busy} onChange={e=>update(r.key,{bucket:e.target.value})}><option value="">Choose mock bucket</option>{r.bucket&&r.bucket!==mockR2Bucket&&<option value={r.bucket}>{r.bucket} (unavailable)</option>}<option value={mockR2Bucket}>{mockR2Bucket} (mock)</option></select>}</td>
          <td><label>Directory <input disabled={busy} value={r.directory} onChange={e=>update(r.key,{directory:e.target.value})} placeholder="Root if empty"/></label><label>Final filename <input disabled={busy} value={r.filename} onChange={e=>update(r.key,{filename:e.target.value})}/></label></td>
          <td>{!r.included?'Excluded':validation.errors[r.key]?.length?<span className="publication-error">{validation.errors[r.key].join(' ')}</span>:r.provider==='r2'?'Mock destination':'Assigned'}{statuses[r.key]&&<p>{statuses[r.key]}</p>}</td>
        </tr>;})}
      </tbody></table></div>}
      {validation.global.map(s=><p key={s}>{s}</p>)}
      <button type="button" disabled={busy||!validation.valid||!!issues.length} onClick={()=>void review()}>Validate & Review</button>
    </>}
    {tab==='review'&&<>
      {!prepared&&!mockReady&&<><p>Prepare a valid publication plan in Publishing Rules.</p><button type="button" disabled={busy||!validation.valid||!!issues.length} onClick={()=>void review()}>Validate & Review</button></>}
      {(prepared||mockReady)&&<><h3>{name||'Publication plan'}</h3>
        <ul className="source-tree">{(prepared??rows.filter(r=>r.included)).map(r=>{const reviewed=prepared?.find(p=>p.key===r.key);return <li key={r.key}>{r.source.path} → {providerLabel(r.provider)} · {r.provider==='github'?r.repository+' / '+r.branch:r.bucket} / {destinationPath(r)}
          {reviewed?<small> · {reviewed.unchanged?'Already identical':reviewed.originalBlob?'Replacement':'New file'}</small>:<small> · Mock</small>}</li>;})}</ul>
        {mockReady?<p className="publication-mock">Mock validation only. Combined and R2 publication cannot write to live GitHub or R2 until R2 is connected.</p>:
          <><label>Commit message <textarea rows={2} maxLength={1000} value={message} disabled={busy} onChange={e=>setMessage(e.target.value)}/></label>
          <p>Confirm all shown replacements and additions. GitHub commits respect the saved maximum files per commit ({limit}) and byte limit. Different repositories or branches are separate commits.</p>
          <button type="button" disabled={busy||!message.trim()} onClick={()=>{if(window.confirm('Publish this reviewed plan to the listed GitHub destinations?'))void publish();}}>Confirm publication</button></>}
      </>}
      {Object.entries(statuses).map(([key,status])=><p key={key}>{rows.find(r=>r.key===key)?.source.path}: {status}</p>)}
      {receipts.map(r=><p key={r.sha}><a href={r.url} target="_blank" rel="noreferrer">Commit {r.sha.slice(0,12)}</a> · {r.fileCount} files</p>)}
      {recovery&&<p role="alert">Review ID {recovery}. Check GitHub history and use the existing Source Control recovery before retrying. Do not assume failure means no commit.</p>}
    </>}
    {busy&&<p role="status">Working…</p>}
    {picker&&<UniversalDraftExplorer userId={userId} label={picker==='sources'?'Select publication sources':'Select publishing rule'} multiple={picker==='sources'} accept={picker==='rule'?'.json':''} onCancel={()=>setPicker(undefined)} onPick={picker==='sources'?chooseSources:pickRule}/>}
    {destinationPicker&&<NativePicker label="Choose publication directory" folderOnly initial={workspace.repositories.find(r=>r.name===destinationPicker.repository)&&destinationPicker.branch?{repositoryId:workspace.repositories.find(r=>r.name===destinationPicker.repository)!.id,branch:destinationPicker.branch}:undefined}
      initialPath={destinationPicker.directory} onCancel={()=>setDestinationPicker(undefined)} onPick={([directory],scope)=>{update(destinationPicker.key,{provider:'github',repository:workspace.repositories.find(r=>r.id===scope.repositoryId)?.name??'',branch:scope.branch,directory});setDestinationPicker(undefined);}}/>}
  </section>;
}
