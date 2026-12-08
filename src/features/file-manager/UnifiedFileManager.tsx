import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Database, Files, Folder, FolderOpen, GitBranch, GitGraph, Maximize, Minimize2, Moon, PanelLeft, RefreshCw, Search, Settings, Sun, X } from 'lucide-react';
import { DraftFileManager } from './DraftFileManager';
import FileManagerPage from './FileManagerPage';
import { DraftStaging, StageSelection } from '../workspace/DraftStaging';
import { DraftCommitControls, PendingDraftCommits, RepositoryExplorerPage, type Intent } from '../workspace/DraftCommit';
import { SourceControlPage } from '../workspace/SourceControlPage';
import { HistoryPanel, HistoryDiff, type HistoryFile } from '../workspace/HistoryPanel';
import { RepositoryScopeFields } from '../workspace/EditorSourceControl';
import { EditorThemeContext } from '../workspace/EditorTheme';
import { useEditBuffers } from '../workspace/EditBuffers';
import { draftFilesEvent, draftRequest } from '../workspace/draftFiles';
import { workspaceError } from '../workspace/api';
import { useWorkspace } from '../workspace/WorkspaceLayout';
import { FileSide } from './FileComparison';
import { UniversalFilePicker } from './UniversalFilePicker';
import { resolveDraftDirectory, type RepositoryScope } from './editorStorage';
import type { DraftDirectory, DraftFile, StagedDraft } from '../../../supabase/functions/_shared/draft-filesystem';
import { editorTempMime } from '../../../supabase/functions/_shared/editor-temporary';
import '../workspace/code-editor.css';
import '../website-controls/website-controls.css';
import './unified-file-manager.css';

const activities = [{ id:'files', name:'Explorer', icon:Files }, { id:'source', name:'Source Control', icon:GitBranch },
  { id:'search', name:'Search', icon:Search }, { id:'graph', name:'Commit Graph', icon:GitGraph }] as const;
export default function UnifiedFileManager() {
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const activity = params.get('activity') || 'files';
  const repository = location.pathname.endsWith('/repository') || params.get('storage') === 'repository' || params.get('profile') === '1';
  const legacy = params.get('legacy') === '1';
  const pending = params.get('review');
  const recovering = !!pending || params.get('commit') === '1';
  const { unified, setUnified } = useEditBuffers();
  const theme = unified.theme;
  const { workspace } = useWorkspace();
  const [sidebar, setSidebar] = useState(true);
  const [focus, setFocus] = useState(false);
  const [width, setWidth] = useState(244);
  const [query, setQuery] = useState('');
  const [listing, setListing] = useState<DraftDirectory | null>(null);
  const [staged, setStaged] = useState<StagedDraft[]>([]);
  const [intent, setIntent] = useState<Intent | null>(null);
  const [inspect, setInspect] = useState<DraftFile | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [graphScope,setGraphScope] = useState<RepositoryScope | null | undefined>(undefined);
  const [graphFile,setGraphFile] = useState<HistoryFile | null>(null);
  const [picker,setPicker] = useState<'file' | 'folder' | null>(null);
  const [detached,setDetached] = useState(false);
  const [draftFolder,setDraftFolder] = useState<string | null>(params.get('folder'));
  const inspectRequest = useRef<AbortController | null>(null);
  useEffect(() => { if (!repository) setDraftFolder(params.get('folder')); },[repository,params.get('folder')]);
  useEffect(() => {
    const c = new AbortController();
    draftRequest({action:'fs_stage_list'},c.signal).then(r=>{if(!c.signal.aborted)setStaged(r.files)}).catch(()=>{});
    draftRequest({action:'fs_cutover_status'},c.signal).then(r=>{if(!c.signal.aborted)setDetached(r.detached)}).catch(()=>{});
    return ()=>c.abort();
  },[version]);
  useEffect(()=>{
    const refresh=()=>setVersion(v=>v+1);
    window.addEventListener(draftFilesEvent,refresh);
    window.addEventListener('focus',refresh);
    return ()=>{window.removeEventListener(draftFilesEvent,refresh);window.removeEventListener('focus',refresh);inspectRequest.current?.abort()};
  },[]);
  const onListing = useCallback((data: DraftDirectory | null)=>setListing(data),[]);
  function showActivity(value:string) {
    if(value!=='source' && intent) setIntent(null);
    setFocus(false);setSidebar(true);
    setParams(old=>{const p=new URLSearchParams(old);p.set('activity',value);if(value==='files'){p.delete('legacy');p.delete('review');p.delete('commit');}return p});
    if(value!=='search')setQuery('');
  }
  function closeCommit() {setIntent(null);setParams(old=>{const p=new URLSearchParams(old);p.delete('review');p.delete('commit');p.delete('legacy');return p});}
  function folder(id:string|null) {
    setParams(old=>{const p=new URLSearchParams(old);if(id)p.set('folder',id);else p.delete('folder');p.delete('reveal');p.set('activity','files');return p});
  }
  function toggleTheme() {const next=theme==='dark'?'light':'dark';setUnified(old=>({...old,theme:next}));try{localStorage.setItem('luxraj-editor-theme',next)}catch{}}
  async function inspectStaged(file:StagedDraft) {
    inspectRequest.current?.abort();const c=new AbortController();inspectRequest.current=c;
    setError('');setInspect(null);
    try{const result=await draftRequest({action:'fs_read',id:file.entryId},c.signal);if(!c.signal.aborted)setInspect(result)}
    catch(e){if(!c.signal.aborted)setError(workspaceError(e))}
  }
  const eligible = (listing?.entries ?? []).filter(entry => entry.kind==='file' && entry.name.toLowerCase()!=='.temp' && listing?.ancestors[0]?.name.toLowerCase()!=='.temp' && !staged.some(file=>file.entryId===entry.id));
  const scope = workspace.repositories.find(r=>r.id===workspace.selection?.repositoryId);
  const selectGraph = graphScope !== undefined ? graphScope : (scope && workspace.selection?.branch ? {repositoryId:scope.id,repository:scope.name,branch:workspace.selection.branch} : null);
  const style={'--editor-sidebar-width':width+'px'} as CSSProperties;
  return <EditorThemeContext.Provider value={theme}><div className="workspace module-stack ide-workbench unified-editor unified-file-manager" data-theme={theme} style={style}>
    <header className="ide-titlebar"><FolderOpen size={17}/>
      <details className="ide-menu"><summary>File</summary><div className="ide-menu-list"><button type="button" onClick={()=>setPicker('file')}>Open File…</button><button type="button" onClick={()=>setPicker('folder')}>Open Folder…</button></div></details>
      <details className="ide-menu"><summary>View</summary><div className="ide-menu-list">{activities.map(a=><button type="button" key={a.id} onClick={()=>showActivity(a.id)}>{a.name}</button>)}<button type="button" onClick={()=>setFocus(v=>!v)}>Focus mode</button></div></details>
      <span className="ide-spacer"/><h1>File Manager</h1><span className="ide-spacer"/>
      <button type="button" aria-label={theme==='dark'?'Light theme':'Dark theme'} onClick={toggleTheme}>{theme==='dark'?<Sun size={17}/>:<Moon size={17}/>}</button>
      <button type="button" aria-label="Toggle File Manager sidebar" onClick={()=>{setFocus(false);setSidebar(v=>!v)}}><PanelLeft size={17}/></button>
      <button type="button" aria-pressed={focus} onClick={()=>setFocus(v=>!v)}>{focus?<Minimize2 size={16}/>:<Maximize size={16}/>} {focus?'Exit focus':'Focus'}</button>
    </header>
    <div className={'editor-panes ide-panes'+(focus?' ide-focus':'')}>
      <nav className="ide-activity" aria-label="File Manager activity">{activities.map(({id,name,icon:Icon})=><button type="button" key={id} title={name} aria-label={name+' activity'} aria-pressed={sidebar&&!focus&&activity===id} onClick={()=>showActivity(id)}><Icon size={22}/>{id==='source'&&staged.length>0&&<span className="ide-activity-count">{staged.length}</span>}</button>)}<span className="ide-spacer"/><Link to="/settings" title="CMS settings" aria-label="CMS settings"><Settings size={21}/></Link></nav>
      <aside className="ide-primary-sidebar" aria-label="File Manager primary sidebar" hidden={!sidebar||focus}>
        <header className="ide-primary-heading"><span>{activities.find(a=>a.id===activity)?.name??'Explorer'}</span><span><button type="button" aria-label="Refresh File Manager" onClick={()=>window.dispatchEvent(new Event(draftFilesEvent))}><RefreshCw size={14}/></button><button type="button" aria-label="Collapse File Manager sidebar" onClick={()=>setSidebar(false)}><X size={14}/></button></span></header>
        <div className="ide-primary-body">
          {activity==='source'? <>
            <DraftStaging onInspect={file=>{closeCommit();void inspectStaged(file)}} controls={files=><DraftCommitControls files={files} onIntent={next=>{setInspect(null);setIntent(next);setParams(old=>{const p=new URLSearchParams(old);p.delete('review');p.delete('commit');p.delete('legacy');return p})}}/>}/>
            <div className="ide-section-heading">AVAILABLE TO STAGE · CURRENT DRAFT FOLDER</div>
            {eligible.map(entry=><div key={entry.id} className="fm-stage-row"><span>{entry.name}</span><StageSelection ids={[entry.id]}/></div>)}
            {!eligible.length&&<p className="ide-muted">Select files or folders in Drafts to stage.</p>}
            <PendingDraftCommits integrated/>
            {!detached&&<Link to="/file-manager?activity=source&legacy=1">Repository-bound drafts</Link>}
          </>:activity==='graph'?<>
            <RepositoryScopeFields value={selectGraph} onChange={value=>{setGraphScope(value);setGraphFile(null)}}/>
            {selectGraph&&<HistoryPanel {...selectGraph} key={JSON.stringify(selectGraph)} explicitScope version={version} openFile={setGraphFile}/>}
          </>:<>
            <div className="ide-section-heading">STORAGE LOCATIONS</div>
            <Link className="ide-open-row" aria-current={repository?'true':undefined} to="/file-manager/repository"><GitBranch size={16}/> Repository</Link>
            <Link className="ide-open-row" aria-current={!repository?'true':undefined} to={'/file-manager'+(draftFolder?'?folder='+encodeURIComponent(draftFolder):'')}><Database size={16}/> Drafts</Link>
            <button className="ide-open-row" disabled title="Not connected">R2 Private · Not connected</button>
            <button className="ide-open-row" disabled title="Not connected">R2 Public · Not connected</button>
            {activity==='search'&&<div className="ide-search"><input type="search" aria-label="Find files in current folder" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Find files"/><p className="ide-muted">Searches the current folder.</p></div>}
            {!repository&&<><div className="ide-section-heading">FOLDERS</div>
              <button type="button" className="ide-open-row" onClick={()=>folder(null)}><Folder size={15}/>Drafts</button>
              {listing?.ancestors.map(entry=><button className="ide-open-row" type="button" key={entry.id} onClick={()=>folder(entry.id)}><FolderOpen size={15}/>{entry.name}</button>)}
              {listing?.entries.filter(e=>e.kind==='folder').map(entry=><button className="ide-open-row" type="button" key={entry.id} onClick={()=>folder(entry.id)}><Folder size={15} className="ide-folder-icon"/>{entry.name}</button>)}
              {draftFolder&&<Link to={'/code-editor?folder='+encodeURIComponent(draftFolder)}>Open folder in Code Editor</Link>}
            </>}
          </>}
        </div>
      </aside>
      <button type="button" className="ide-sidebar-resizer" aria-label="Resize File Manager sidebar" hidden={!sidebar||focus}
        onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setWidth(v=>Math.min(420,Math.max(160,v+(e.key==='ArrowLeft'?-12:12))))}}}
        onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))setWidth(Math.min(420,Math.max(160,e.clientX-e.currentTarget.parentElement!.getBoundingClientRect().left-44)))}} onPointerUp={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId)}}/>
      <section className="editor-center fm-viewport" aria-label="File Manager workspace">
        <div hidden={activity==='source'||activity==='graph'} className="fm-content">
          {!repository?<DraftFileManager embedded query={query} onListing={onListing}/>:<FileManagerPage independent embedded query={query}/>}
        </div>
        {activity==='source'&&<div className="fm-content">
          {legacy?<SourceControlPage/>:intent||recovering?<RepositoryExplorerPage key={pending??(recovering?'recover':'intent')} integrated initialIntent={intent??undefined} theme={theme} onClose={closeCommit}/>:inspect?<div className="module-body"><button type="button" onClick={()=>setInspect(null)}>Close preview</button><p>Current Origin · destination comparison is performed during review.</p>{inspect.file.mime===editorTempMime?<p>Open source-linked editing files in Code Editor.</p>:<FileSide path={inspect.entry.name} name="Origin" value={inspect.file}/>}</div>:<div className="module-body"><h2>Source Control</h2><p>Select saved drafts in Explorer and stage them. Select staged Origin files in the sidebar, enter a commit message, then choose the destination.</p></div>}
          {error&&<p role="alert">{error}</p>}
        </div>}
        {activity==='graph'&&<div className="fm-content">{selectGraph&&graphFile?<HistoryDiff {...selectGraph} explicitScope file={graphFile} onBack={()=>setGraphFile(null)}/>:<p className="module-body">Select a repository, branch and commit in the graph.</p>}</div>}
      </section>
    </div>
    <footer className="ide-statusbar"><span>{repository?'Repository':'Drafts'}</span><span>{staged.length} staged</span><span className="ide-spacer"/><span>R2 not connected</span></footer>
    {picker&&<UniversalFilePicker mode={picker} theme={theme} initial={repository&&selectGraph?{provider:'repository',scope:selectGraph,path:[]}:{provider:'draft',path:listing?.ancestors.map(a=>a.name)??[]}} onCancel={()=>setPicker(null)} onPick={async selected=>{
      const parent=picker==='folder'?selected.path:selected.path.slice(0,-1);
      if(selected.provider==='draft'){
        const directory=await resolveDraftDirectory(parent);
        const p=new URLSearchParams();if(directory)p.set('folder',directory);
        if(picker==='file'){const list=await draftRequest({action:'fs_list',directory});const file=list.entries.find(e=>e.kind==='file'&&e.name===selected.path.at(-1));if(!file)throw Error('draft_missing');p.set('reveal',file.id)}
        navigate('/file-manager'+(p.size?'?'+p:''));
      }else{
        const p=new URLSearchParams({repositoryId:String(selected.scope.repositoryId),branch:selected.scope.branch,path:parent.join('/')});
        if(picker==='file')p.set('reveal',selected.path.join('/'));
        navigate('/file-manager/repository?'+p);
      }
      setPicker(null);
    }}/>}
  </div></EditorThemeContext.Provider>
}
