import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { mockR2Bucket, validDirectory, validRelativePath, type UniversalDraft } from '../../../supabase/functions/_shared/universal-drafts';
import { draftKey, targetMatches, type DraftTarget } from '../app-engine/draft-transport';

export type PublicationMode=''|'repository'|'r2'|'combined';
export type Provider=''|'github'|'r2';
export type Mapping={key:string;source:UniversalDraft;provider:Provider;repository:string;branch:string;bucket:string;directory:string;filename:string;included:boolean};
export type RuleResult={mode:PublicationMode;name:string;rows:Mapping[];issues:string[]};
const object=(v:unknown):Record<string,unknown>|undefined=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:undefined;
const str=(v:unknown)=>typeof v==='string'?v:'';
const join=(...paths:string[])=>paths.filter(Boolean).join('/');
const directory=(v:unknown)=>typeof v==='string'?v.replace(/\/$/,''):'';
function relative(v:unknown,root=false):string|null{
  if(root&&v==='.')return '';
  const path=directory(v);return validRelativePath(path)?path:null;
}
export const ruleFile=(d:UniversalDraft)=>d.name==='publishing.json';
export function emptyMapping(source:UniversalDraft,key=draftKey(source)):Mapping{
  return {key,source,provider:'',repository:'',branch:'',bucket:'',directory:'',filename:source.name,included:true};
}
export function manualPlan(drafts:UniversalDraft[]):Mapping[]{return drafts.filter(d=>!ruleFile(d)).map(d=>emptyMapping(d));}
export function destinationKey(m:Mapping){return JSON.stringify([m.provider,m.provider==='github'?m.repository.toLowerCase():m.bucket,m.provider==='github'?m.branch:'',join(m.directory,m.filename).normalize('NFC').toLowerCase()]);}
export const destinationPath=(m:Mapping)=>join(m.directory,m.filename);
export function resolvePublishing(text:string,drafts:UniversalDraft[],targets:DraftTarget[],anchor?:UniversalDraft):RuleResult{
  const eligible=drafts.filter(d=>!ruleFile(d)&&(!anchor||draftKey(d)!==draftKey(anchor)));
  const fallback=manualPlan(eligible);
  const result:RuleResult={mode:'',name:'',rows:[],issues:[]};
  let raw:unknown;
  try{raw=JSON.parse(text);}catch{return {...result,rows:fallback,issues:['Invalid JSON syntax. Correct the rule or use manual assignments.']};}
  const rule=object(raw);
  if(!rule||rule.schemaVersion!==1)return {...result,rows:fallback,issues:['Unsupported or missing publishing schema version.']};
  result.name=str(rule.publicationName);
  const mode=rule.publicationMode;
  if(mode==='repository'||mode==='r2'||mode==='combined')result.mode=mode;
  else return {...result,rows:fallback,issues:['Select repository, r2, or combined publication mode.']};
  const root=relative(rule.sourceRoot,true);
  if(root===null)return {...result,rows:fallback,issues:['Invalid or missing sourceRoot. Select the correct relative draft root.']};
  const selectedFolder=targets.length===1&&targets[0].kind==='folder'?targets[0]:undefined;
  const base=anchor?anchor.path.split('/').slice(0,-1).join('/'):selectedFolder?.path??'';
  const sourceRoot=join(base,root);
  let scope=eligible;
  if(anchor)scope=scope.filter(d=>d.ownerId===anchor.ownerId&&d.origin===anchor.origin&&(!anchor.folderId||d.folderId===anchor.folderId));
  else if(selectedFolder)scope=scope.filter(d=>targetMatches(selectedFolder,d));
  if(sourceRoot&&!scope.some(d=>d.path.startsWith(sourceRoot+'/'))){
    result.issues.push('No selected draft files found under sourceRoot: '+sourceRoot);
  }
  const used=new Set<string>();let index=0;
  const add=(d:UniversalDraft,provider:Provider,entry:Record<string,unknown>,dir:string,filename:string)=>{
    const m:Mapping={...emptyMapping(d,draftKey(d)+':'+index++),provider,repository:str(entry.destinationRepository),
      branch:str(entry.destinationBranch),bucket:str(entry.destinationBucket),directory:dir,filename};
    result.rows.push(m);used.add(draftKey(d));
  };
  function apply(provider:'github'|'r2',section:unknown){
    const config=object(section);
    if(!config){result.issues.push('Missing '+provider+' configuration.');return;}
    const upload=config.uploadMode;
    if(!['file','folder','both'].includes(String(upload))){result.issues.push('Invalid '+provider+' uploadMode.');return;}
    for(const kind of ['file','folder'] as const){
      const list=config[kind==='file'?'fileUploads':'folderUploads'];
      if(upload!==kind&&upload!=='both'){
        if(Array.isArray(list)&&list.length)result.issues.push('Inactive '+provider+' '+kind+' instructions must be empty.');
        continue;
      }
      if(!Array.isArray(list)||!list.length){result.issues.push('Missing '+provider+' '+kind+' upload instructions.');continue;}
      list.forEach((item,i)=>{
        const e=object(item),label=provider+' '+kind+' instruction '+(i+1);
        if(!e){result.issues.push(label+': invalid entry.');return;}
        const source=relative(e[kind==='file'?'sourceFile':'sourceFolder'],kind==='folder');
        if(source===null){result.issues.push(label+': invalid source path.');return;}
        const full=join(sourceRoot,source);
        const matches=scope.filter(d=>kind==='file'?d.path===full:(!full||d.path.startsWith(full+'/')));
        if(!matches.length){result.issues.push(label+': source not found ('+full+').');return;}
        if(kind==='file'&&matches.length!==1){result.issues.push(label+': ambiguous source ('+full+').');return;}
        if(kind==='folder'&&new Set(matches.map(d=>JSON.stringify([d.origin,d.ownerId,d.folderId]))).size!==1){
          result.issues.push(label+': ambiguous folder identity. Select one folder.');return;
        }
        const dest=typeof e.destinationPath==='string'?directory(e.destinationPath):'';
        if(typeof e.destinationPath!=='string'||!validDirectory(dest))result.issues.push(label+': missing or invalid destinationPath.');
        if(e.namingMode!=='original'&&e.namingMode!=='preferred')result.issues.push(label+': invalid namingMode.');
        const preferred=e.namingMode==='preferred';
        if(kind==='file'){
          const name=preferred?str(e.preferredFilename):matches[0].name;
          add(matches[0],provider,e,dest,name);
        }else{
          const name=preferred?str(e.preferredFolderName):full.split('/').at(-1)??'';
          if(!name||!filePath([name])){result.issues.push(label+': invalid destination folder name.');return;}
          for(const d of matches){const suffix=d.path.slice(full?full.length+1:0).split('/');add(d,provider,e,join(dest,name,...suffix.slice(0,-1)),suffix.at(-1)!);}
        }
      });
    }
  }
  if(mode==='repository'||mode==='combined')apply('github',rule.repository);
  if(mode==='r2'||mode==='combined')apply('r2',rule.r2);
  for(const d of eligible)if(!used.has(draftKey(d)))result.rows.push(emptyMapping(d));
  return result;
}
export function validateMappings(rows:Mapping[],mode:PublicationMode,repositories:string[]){
  const errors:Record<string,string[]>={}, active=rows.filter(r=>r.included);
  const issue=(r:Mapping,msg:string)=>(errors[r.key]??=[]).push(msg);
  for(const r of active){
    if(!r.provider)issue(r,'Choose a destination provider.');
    if(!validDirectory(r.directory)||!filePath([r.filename])||!validRelativePath(destinationPath(r)))issue(r,'Invalid destination path or filename.');
    if(r.provider==='github'){
      if(!repositories.includes(r.repository))issue(r,'Select an available repository.');
      if(!r.branch.trim())issue(r,'Select a branch.');
      if(mode==='r2')issue(r,'GitHub destination is outside R2 mode.');
    }
    if(r.provider==='r2'){
      if(r.bucket!==mockR2Bucket)issue(r,'Select the mock R2 bucket.');
      if(mode==='repository')issue(r,'R2 destination is outside repository mode.');
    }
    if(!mode)issue(r,'Select a publication mode.');
  }
  for(let i=0;i<active.length;i++)for(let j=i+1;j<active.length;j++){
    const a=active[i],b=active[j];
    if(!a.provider||a.provider!==b.provider)continue;
    const sameScope=a.provider==='github'?a.repository===b.repository&&a.branch===b.branch:a.bucket===b.bucket;
    const ap=destinationPath(a).normalize('NFC').toLowerCase(),bp=destinationPath(b).normalize('NFC').toLowerCase();
    if(sameScope&&(ap===bp||ap.startsWith(bp+'/')||bp.startsWith(ap+'/'))){issue(a,'Conflicting destination path.');issue(b,'Conflicting destination path.');}
  }
  const global:string[]=[];
  if(!active.length)global.push('Select at least one publication file.');
  if(mode==='combined'&&(!active.some(r=>r.provider==='github')||!active.some(r=>r.provider==='r2')))global.push('Combined mode requires both GitHub and R2 destinations.');
  return {errors,global,valid:!Object.keys(errors).length&&!global.length,mock:mode==='r2'||mode==='combined'||active.some(r=>r.provider==='r2')};
}
