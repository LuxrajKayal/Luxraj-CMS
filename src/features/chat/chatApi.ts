import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '../../core/auth/supabase';

export type Person={id:string;name:string;role:string;picture?:string|null;previous_picture?:string|null;online:boolean;active?:boolean};
export type Room={id:string;kind:'direct'|'group'|'task'|'announcement';title:string;task_id?:string|null;creator:string;archived:boolean;participating:boolean;can_send?:boolean;muted:boolean;last_body:string;last_at?:string|null;unread:number;people:Person[]};
export type Attachment={id:string;filename:string;mime:string;bytes:number};
export type Message={id:number;nonce:string;sender:string;sender_name:string;body:string;reply_to?:number|null;created_at:string;deleted_at?:string|null;system:boolean;attachment?:Attachment|null;recipients:number;delivered:number;read:number};
export type Access={admin:boolean;acknowledged:boolean;createGroups:boolean};
export type Permission={enabled:boolean;peer:boolean;groups:boolean;createGroups:boolean};
export type Badge={unread:number;audibleUnread?:number;deliveries:{roomId:string;messageId:number}[]};
export type Deletion={id:string;message_id:number;room_id:string;sender_name:string;body:string;reason:string;state:'pending'|'approved'|'rejected';created_at:string;decision_reason?:string};
export type SearchResult={id:number;room_id:string;body:string;sender_name:string;created_at:string;title:string;kind:Room['kind']};
export type Storage={quotaMb:number;usedBytes:number};
export type Receipt={name:string;delivered:boolean;read:boolean};
const errors:Record<string,string>={
 chat_forbidden:'Chat access is restricted, or you are not a participant in this conversation.',
 chat_policy_required:'Acknowledge the workplace communication policy to continue.',
 chat_missing:'This conversation, message or attachment is no longer available.',
 chat_quota:'The chat attachment allocation is full. Contact Super Admin.',
 chat_database_quota:'The CMS database allocation is full. Contact Super Admin.',
 chat_invalid:'Check the entered details and try again.',
 chat_task_closed:'This task assignment has changed or ended. Its historical discussion is retained.',
 chat_upload:'Attachment upload failed. Retry the same message or discard it.',
 chat_file:'Choose a valid file no larger than 8 MiB.',
 chat_push_invalid:'This browser push service is not supported.',
 chat_auth:'Your session has ended. Sign in again.',
 chat_unavailable:'Chat could not connect. Your unsent message has been retained.'
};
export function chatError(e:unknown){return errors[e instanceof Error?e.message:'']??(e instanceof Error&&e.message.startsWith('Browser ')?e.message:errors.chat_unavailable);}
export async function chatRequest<T=unknown>(op:string,args:Record<string,unknown>={},signal?:AbortSignal):Promise<T>{
 if(!supabase)throw new Error('chat_unavailable');
 const {data,error}=await supabase.functions.invoke<T>('cms-chat',{body:{...args,op},signal});
 if(error instanceof FunctionsHttpError){const payload=await error.context.json().catch(()=>null);throw new Error(payload?.error??'chat_unavailable');}
 if(error||data===null||data===undefined)throw new Error('chat_unavailable');
 return data;
}
export const maxAttachment=8*1024*1024;
export function validFile(file:File){return file.size>0&&file.size<=maxAttachment&&file.name.length<=180&&!/[\\/\x00-\x1f\x7f]/.test(file.name);}
export function roomName(room:Room,actor:string){
 if(room.kind!=='direct')return room.title||'Conversation';
 const others=room.people.filter(p=>p.id!==actor);
 return (others.length?others:room.people).map(p=>p.name).join(' · ')||'Direct conversation';
}
export function receiptState(m:Message){return m.recipients>0&&m.read>=m.recipients?'read':m.recipients>0&&m.delivered>=m.recipients?'delivered':'sent';}
export function sizeLabel(bytes:number){return bytes===0?'0 bytes':bytes>=1048576?(bytes/1048576).toFixed(1)+' MiB':Math.max(1,Math.round(bytes/1024))+' KiB';}
export function clock(iso:string){return new Date(iso).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});}
export function dateLabel(iso:string){return new Date(iso).toLocaleDateString([],{weekday:'short',month:'short',day:'numeric',year:'numeric'});}
export async function encodeFile(file:File){return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(new Error('chat_file'));reader.onload=()=>resolve(String(reader.result).split(',')[1]??'');reader.readAsDataURL(file);});}
export type Outgoing={nonce:string;body:string;file:File|null;reply:Message|null;state:'sending'|'failed';error?:string};
type Draft={body:string;file:File|null;reply:Message|null;pending:Outgoing|null};
const drafts=new Map<string,Draft>();
export function getDraft(key:string):Draft{return drafts.get(key)??{body:'',file:null,reply:null,pending:null};}
export function putDraft(key:string,value:Draft){drafts.set(key,value);window.dispatchEvent(new CustomEvent('luxraj:chat-draft',{detail:key}));}
export function forgetChatDraft(key:string){drafts.delete(key);window.dispatchEvent(new CustomEvent('luxraj:chat-draft',{detail:key}));}
export function clearChatDrafts(){drafts.clear();}
