import { publishingTemplateText, type UniversalDraft } from '../../../supabase/functions/_shared/universal-drafts';
import { nativeRequest, unpackFile } from './native-client';

export type DraftMode = { member?: boolean; appId?: string };
export type DraftTarget = { kind:'file'|'folder'; ownerId:string; origin:UniversalDraft['origin']; folderId:string|null; path:string; fileId:string|null };
export const draftKey = (d:UniversalDraft) => d.origin + ':' + d.id;
export const targetKey = (t:DraftTarget) => JSON.stringify([t.kind,t.ownerId,t.origin,t.folderId,t.path,t.fileId]);
export const fileTarget = (d:UniversalDraft):DraftTarget => ({kind:'file',ownerId:d.ownerId,origin:d.origin,folderId:d.folderId,path:d.path,fileId:d.id});
export const folderTarget = (d:UniversalDraft,path:string):DraftTarget => ({kind:'folder',ownerId:d.ownerId,origin:d.origin,folderId:d.folderId,path,fileId:null});
export function targetMatches(target:DraftTarget,d:UniversalDraft) {
  return target.ownerId===d.ownerId && target.origin===d.origin &&
    (target.kind==='file' ? target.fileId===d.id : target.folderId===d.folderId && d.path.startsWith(target.path+'/'));
}
export function selectedDrafts(all:UniversalDraft[],targets:DraftTarget[]) {
  return all.filter(d=>targets.some(t=>targetMatches(t,d)));
}
export function templateFile() {
  return new File([publishingTemplateText],'publishing.json',{type:'application/json'});
}
export function downloadBlob(name:string,blob:Blob) {
  const url=URL.createObjectURL(blob); const a=document.createElement('a');
  a.href=url; a.download=name; document.body.append(a);
  try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),30_000);}
}
export function downloadPublishingTemplate() { downloadBlob('publishing.json',templateFile()); }
export async function readUniversalDraft(d:UniversalDraft,mode:DraftMode,signal?:AbortSignal) {
  const data=await nativeRequest({action:'native_workspace_draft',...mode,id:d.id,origin:d.origin},signal);
  if(data.sha256!==d.digest || data.size!==d.size) throw new Error('file_integrity');
  const file=await unpackFile(d.name,data);
  if(d.folderId) Object.defineProperty(file,'webkitRelativePath',{value:d.path});
  return file;
}

// ZIP store (no compression). Folder exports preserve paths without third-party code.
function crc32(bytes:Uint8Array) {
  let crc=0xffffffff;
  for(const b of bytes){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  return (crc^0xffffffff)>>>0;
}
export async function draftZip(files:{path:string;file:File}[]) {
  if(files.length>65535) throw new Error('Too many files for ZIP export.');
  const chunks:Uint8Array<ArrayBuffer>[]=[]; const central:Uint8Array<ArrayBuffer>[]=[];
  let offset=0, centralSize=0;
  const names=new Set<string>();
  for(const {path,file} of files) {
    if(names.has(path))throw new Error('Duplicate archive path: '+path); names.add(path);
    const name=new TextEncoder().encode(path), data=new Uint8Array(await file.arrayBuffer()), crc=crc32(data);
    const header=new Uint8Array(30+name.length), h=new DataView(header.buffer);
    h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x800,true);
    h.setUint32(14,crc,true);h.setUint32(18,data.length,true);h.setUint32(22,data.length,true);h.setUint16(26,name.length,true);header.set(name,30);
    const c=new Uint8Array(46+name.length), v=new DataView(c.buffer);
    v.setUint32(0,0x02014b50,true);v.setUint16(4,20,true);v.setUint16(6,20,true);v.setUint16(8,0x800,true);
    v.setUint32(16,crc,true);v.setUint32(20,data.length,true);v.setUint32(24,data.length,true);v.setUint16(28,name.length,true);v.setUint32(42,offset,true);c.set(name,46);
    chunks.push(header,data);central.push(c);offset+=header.length+data.length;centralSize+=c.length;
    if(offset+centralSize>0xffffffff)throw new Error('ZIP export exceeds 4 GiB.');
  }
  const end=new Uint8Array(22), e=new DataView(end.buffer);
  e.setUint32(0,0x06054b50,true);e.setUint16(8,files.length,true);e.setUint16(10,files.length,true);e.setUint32(12,centralSize,true);e.setUint32(16,offset,true);
  return new Blob([...chunks,...central,end],{type:'application/zip'});
}
