import { expect,test } from 'vitest';
import { matchesDraftGrant, validDraftGrant, validRelativePath, type UniversalDraft } from '../supabase/functions/_shared/universal-drafts';
import { outputBatch } from '../src/features/website-controls/bridge';
import { fileTarget, folderTarget, selectedDrafts } from '../src/features/app-engine/draft-transport';
import { destinationPath, manualPlan, resolvePublishing, validateMappings } from '../src/features/workspace/publication-rules';

const owner='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002',
 folder='20000000-0000-4000-8000-000000000001',app='30000000-0000-4000-8000-000000000001';
const draft=(id:string,path:string,folderId:string|null=folder,ownerId=owner):UniversalDraft=>({
 id,ownerId,ownerName:'Fixture',origin:'admin',name:path.split('/').at(-1)!,path,folderId,size:1,mime:'text/plain',locked:false,digest:'a'.repeat(64)
});
const article=draft('40000000-0000-4000-8000-000000000001','AC/article.html');
const image=draft('40000000-0000-4000-8000-000000000002','AC/images/nested/motor.webp');
const rule=draft('40000000-0000-4000-8000-000000000003','AC/publishing.json');
const files=[article,image,rule],targets=[folderTarget(article,'AC')],repo='owner/blog';
const json=()=>({schemaVersion:1,publicationMode:'combined',sourceRoot:'.',publicationName:'AC',
 repository:{uploadMode:'file',fileUploads:[{sourceFile:'article.html',destinationRepository:repo,destinationBranch:'main',destinationPath:'articles/',namingMode:'preferred',preferredFilename:'ac.html'}],folderUploads:[]},
 r2:{uploadMode:'folder',fileUploads:[],folderUploads:[{sourceFolder:'images',destinationBucket:'luxraj-assets',destinationPath:'blog/images',namingMode:'preferred',preferredFolderName:'ac'}]}});
test('declared nested paths preserved; independent files remain independent',()=>{
 const out=outputBatch([{name:'standalone.txt',data:'x'},{name:'motor.webp',path:'AC/images/motor.webp',data:'y'}],[],true);
 expect(out.map(x=>x.path)).toEqual(['standalone.txt','AC/images/motor.webp']);
 expect(()=>outputBatch([{name:'x',path:'../x',data:'x'}],[],true)).toThrow();
});
test('folder access uses exact owner and folder identity, not filename',()=>{
 const grant={...folderTarget(article,'AC'),appId:app};
 expect(validDraftGrant(grant)).toBe(true);
 expect(matchesDraftGrant(grant,image,app)).toBe(true);
 expect(matchesDraftGrant(grant,{...image,ownerId:other},app)).toBe(false);
 expect(matchesDraftGrant(grant,{...image,folderId:'different'},app)).toBe(false);
 expect(matchesDraftGrant(grant,image,other)).toBe(false);
 expect(selectedDrafts([...files,{...image,id:'other',ownerId:other}],[folderTarget(article,'AC')])).toEqual(files);
});
test('combined rule resolves names and nested paths; mock never authorizes live publication',()=>{
 const result=resolvePublishing(JSON.stringify(json()),files,targets,rule);
 expect(result.issues).toEqual([]);
 expect(result.rows.map(destinationPath)).toEqual(['articles/ac.html','blog/images/ac/nested/motor.webp']);
 expect(validateMappings(result.rows,result.mode,[repo])).toMatchObject({valid:true,mock:true});
});
test('missing source is unresolved but valid instructions survive',()=>{
 const j=json();j.r2.folderUploads[0].sourceFolder='wrong';
 const result=resolvePublishing(JSON.stringify(j),files,targets,rule);
 expect(result.issues.join(' ')).toContain('source not found');
 expect(result.rows.find(r=>r.source.id===article.id)?.provider).toBe('github');
 expect(result.rows.find(r=>r.source.id===image.id)?.provider).toBe('');
});
test('ambiguous same-named independent sources are never guessed',()=>{
 const one=draft('one','article.html',null),two=draft('two','article.html',null);
 const j=json();j.publicationMode='repository';
 const result=resolvePublishing(JSON.stringify(j),[one,two],[fileTarget(one),fileTarget(two)]);
 expect(result.issues.join(' ')).toContain('ambiguous source');
});
test('missing or invalid rule leaves drafts available for manual mapping',()=>{
 expect(resolvePublishing('{oops',files,targets,rule).rows).toEqual(manualPlan(files));
 const j=json();j.sourceRoot='../AC';
 expect(resolvePublishing(JSON.stringify(j),files,targets,rule).issues[0]).toContain('sourceRoot');
});
test('duplicate destination and unsafe paths block publication',()=>{
 const r=resolvePublishing(JSON.stringify(json()),files,targets,rule);
 const first=r.rows[0];const duplicate={...first,key:'dup'};
 expect(validateMappings([first,duplicate],'repository',[repo]).valid).toBe(false);
 expect(validateMappings([{...first,directory:'../evil'}],'repository',[repo]).valid).toBe(false);
 expect(validRelativePath('a/.git/x')).toBe(false);
});
test('rule outside selected folder explicitly targets sourceRoot',()=>{
 const detached=draft('external','publishing.json',null);
 const j=json();j.sourceRoot='AC/';
 expect(resolvePublishing(JSON.stringify(j),[...files,detached],[...targets,fileTarget(detached)],detached).issues).toEqual([]);
});
