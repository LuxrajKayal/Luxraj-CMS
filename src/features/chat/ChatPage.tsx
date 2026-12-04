import { useCallback,useEffect,useLayoutEffect,useRef,useState,type FormEvent,type ReactNode } from 'react';
import { Link,useSearchParams } from 'react-router';
import { ArrowLeft, Bell, BellOff, Check, CheckCheck, Clock, FileText, Info, MessageSquare, Paperclip, Plus, Search, Send, Users, X, Download, Eye, ChevronUp, AlertCircle, Volume2, VolumeX } from 'lucide-react';
import { chatRequest,chatError,roomName,receiptState,sizeLabel,clock,dateLabel,validFile,encodeFile,getDraft,putDraft,forgetChatDraft,type Person,type Room,type Message,type Outgoing,type Receipt,type Deletion,type SearchResult } from './chatApi';
import { useChatStatus } from './ChatProvider';
import { enablePush,disablePush,pushStatus,pushSupported } from './push';
import './chat.css';

export function ChatDialog({title,children,close}:{title:string;children:ReactNode;close():void}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const d=ref.current;if(d&&!d.open){if(typeof d.showModal==='function')d.showModal();else d.setAttribute('open','');}return()=>{if(d?.open&&typeof d.close==='function')d.close();};},[]);
 return <dialog ref={ref} className="chat-dialog" aria-label={title} onCancel={e=>{e.preventDefault();close();}}>
  <header><h2>{title}</h2><button type="button" className="chat-icon" aria-label="Close dialog" onClick={close}><X size={20}/></button></header>{children}
 </dialog>;
}
function ReasonDialog({title,action,close}:{title:string;action(reason:string):Promise<void>;close():void}){
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 return <ChatDialog title={title} close={()=>{if(!busy)close();}}><form onSubmit={async e=>{e.preventDefault();if(!reason.trim())return;setBusy(true);setError('');try{await action(reason.trim());close();}catch(e){setError(chatError(e));}finally{setBusy(false);}}}>
  <label>Reason<textarea autoFocus required maxLength={1000} rows={4} value={reason} onChange={e=>setReason(e.target.value)}/></label>
  {error&&<p role="alert" className="chat-error">{error}</p>}
  <footer><button type="button" disabled={busy} onClick={close}>Cancel</button><button className="chat-primary" disabled={busy||!reason.trim()}>{busy?'Saving…':'Confirm'}</button></footer>
 </form></ChatDialog>;
}
function Avatar({person,kind}:{person?:Person;kind?:Room['kind']}){
 const [failed,setFailed]=useState(0);
 useEffect(()=>setFailed(0),[person?.picture,person?.previous_picture]);
 const url=failed===0?(person?.picture||person?.previous_picture):failed===1&&person?.picture!==person?.previous_picture?person?.previous_picture:null;
 const initials=(person?.name??'').trim().split(/\s+/).slice(0,2).map(p=>p[0]).join('').toUpperCase();
 return <span className="chat-avatar">{url?<img src={url} alt="" referrerPolicy="no-referrer" onError={()=>setFailed(n=>n+1)}/>:kind==='group'||kind==='announcement'?<Users size={19}/>:initials||<MessageSquare size={19}/>}
 {person?.online&&<i className="chat-online" title="Online"/>}</span>;
}
function RoomAvatar({room,user}:{room:Room;user:string}){return <Avatar kind={room.kind} person={room.kind==='direct'?room.people.find(p=>p.id!==user):undefined}/>;}
function ChatGate({children}:{children:ReactNode}){
 const status=useChatStatus();
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 if(status.status==='ready')return <>{children}</>;
 return <section className="chat-gate">
  <MessageSquare size={34}/><h2>Luxraj Chat</h2>
  {status.status==='loading'?<p role="status">Checking communication access…</p>:status.status==='policy'?<>
   <h3>Workplace communication policy</h3><p>Luxraj Chat is for professional work. All conversations, shared files and history may be accessed and reviewed by Super Admin. Keep messages professional and avoid unrelated sensitive personal information.</p>
   <button className="chat-primary" disabled={busy} onClick={async()=>{setBusy(true);try{await chatRequest('acknowledge');status.refresh();}catch(e){setError(chatError(e));}finally{setBusy(false);}}}>{busy?'Saving…':'I acknowledge and continue'}</button>
  </>:<><p role="alert">{status.status==='blocked'?'Communication access has been restricted by Super Admin.':'Chat is temporarily unavailable.'}</p><button onClick={status.refresh}>Try again</button></>}
  {error&&<p role="alert" className="chat-error">{error}</p>}
 </section>;
}
function NotificationSettings({close}:{close():void}){
 const status=useChatStatus();const [push,setPush]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{void pushStatus().then(setPush).catch(()=>{});},[]);
 return <ChatDialog title="Notification settings" close={close}>
  <p className="chat-muted">Unread counters are always enabled. Sound and browser notifications are optional on this device.</p>
  <div className="chat-setting"><span><strong>Message sound</strong><small>Play a short sound for new unread messages.</small></span><button aria-pressed={status.sound} onClick={status.toggleSound}>{status.sound?<Volume2 size={18}/>:<VolumeX size={18}/>} {status.sound?'On':'Off'}</button></div>
  <div className="chat-setting"><span><strong>Browser push</strong><small>Generic alerts, without message contents.</small></span><button disabled={busy||!pushSupported()} onClick={async()=>{setBusy(true);setError('');try{if(push)await disablePush();else await enablePush();setPush(!push);}catch(e){setError(chatError(e));}finally{setBusy(false);}}}>{busy?'Updating…':push?'Disable':'Enable'}</button></div>
  {!pushSupported()&&<p className="chat-muted">This browser does not support Web Push.</p>}{error&&<p className="chat-error" role="alert">{error}</p>}
 </ChatDialog>;
}
function ComposeDialog({kind,people,close,created}:{kind:'direct'|'group'|'announcement';people:Person[];close():void;created(id:string):void}){
 const [query,setQuery]=useState(''),[title,setTitle]=useState(''),[selected,setSelected]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [requestId]=useState(()=>crypto.randomUUID());
 const filtered=people.filter(p=>p.name.toLowerCase().includes(query.toLowerCase())||p.role.includes(query.toLowerCase()));
 async function submit(e:FormEvent){e.preventDefault();if(!selected.length)return;setBusy(true);setError('');try{
  const result=await chatRequest<{roomId:string}>(kind,kind==='direct'?{userId:selected[0]}:{title,members:selected,requestId});created(result.roomId);
 }catch(e){setError(chatError(e));}finally{setBusy(false);}}
 return <ChatDialog title={kind==='direct'?'New conversation':kind==='group'?'Create group':'New announcement'} close={()=>{if(!busy)close();}}>
  <form onSubmit={submit}>
   {kind!=='direct'&&<label>{kind==='group'?'Group name':'Announcement title'}<input autoFocus maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} required/></label>}
   <label>Find people<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search name or role"/></label>
   {kind==='announcement'&&<button type="button" onClick={()=>setSelected(selected.length===people.length?[]:people.map(p=>p.id))}>{selected.length===people.length?'Clear all':'Select all listed members'}</button>}
   <div className="chat-contact-picker">{filtered.map(p=><label key={p.id} className="chat-contact-row"><input type={kind==='direct'?'radio':'checkbox'} name="person" checked={selected.includes(p.id)} onChange={e=>setSelected(kind==='direct'?[p.id]:e.target.checked?[...selected,p.id]:selected.filter(id=>id!==p.id))}/><Avatar person={p}/><span><strong>{p.name}</strong><small>{p.role.replace('_',' ')}</small></span></label>)}{!filtered.length&&<p>No matching available members.</p>}</div>
   {error&&<p role="alert" className="chat-error">{error}</p>}
   <footer><button type="button" onClick={close} disabled={busy}>Cancel</button><button className="chat-primary" disabled={busy||!selected.length||kind!=='direct'&&!title.trim()}>{busy?'Creating…':kind==='direct'?'Open chat':'Create ('+selected.length+')'}</button></footer>
  </form>
 </ChatDialog>;
}
function MessageReceipt({message}:{message:Message}){
 const state=receiptState(message);
 return <span title={state==='read'?'Read by all recipients':state==='delivered'?'Delivered to all recipients':'Sent to server'} aria-label={state} className={'chat-receipt '+state}>{state==='sent'?<Check size={15}/>:<CheckCheck size={16}/>}</span>;
}
function AttachFile({room,message}:{room:Room;message:Message}){
 const a=message.attachment!;const [busy,setBusy]=useState(false),[error,setError]=useState(''),[preview,setPreview]=useState('');
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview);},[preview]);
 const image=/^image\/(png|jpeg|webp|gif|avif)$/.test(a.mime);
 async function open(view:boolean){setBusy(true);setError('');try{
  const result=await chatRequest<{url:string;filename:string}>('download',{roomId:room.id,id:a.id});
  if(view){const res=await fetch(result.url);if(!res.ok)throw new Error('chat_missing');setPreview(URL.createObjectURL(await res.blob()));}
  else{const link=document.createElement('a');link.href=result.url;link.download=result.filename;link.rel='noreferrer';link.click();}
 }catch(e){setError(chatError(e));}finally{setBusy(false);}}
 return <div className="chat-attachment"><FileText size={22}/><span><strong>{a.filename}</strong><small>{sizeLabel(a.bytes)}</small></span>{image&&<button className="chat-icon" title="Preview image" aria-label={'Preview '+a.filename} disabled={busy} onClick={()=>void open(true)}><Eye size={17}/></button>}<button className="chat-icon" title="Download attachment" aria-label={'Download '+a.filename} disabled={busy} onClick={()=>void open(false)}><Download size={17}/></button>{error&&<small role="alert">{error}</small>}
 {preview&&<ChatDialog title={a.filename} close={()=>setPreview('')}><img className="chat-image-preview" src={preview} alt={a.filename}/></ChatDialog>}</div>;
}
function ConversationInfo({room,people,close,changed,requestDeletion}:{room:Room;people:Person[];close():void;changed():void;requestDeletion():void}){
 const status=useChatStatus();const [add,setAdd]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const manage=room.kind==='group'&&(status.access?.admin||(room.creator===status.user&&status.access?.createGroups))&&!room.archived;
 async function act(op:string,params:Record<string,unknown>){setBusy(true);setError('');try{await chatRequest(op,{roomId:room.id,...params});changed();setAdd('');}catch(e){setError(chatError(e));}finally{setBusy(false);}}
 return <ChatDialog title="Conversation details" close={close}><p className="chat-muted">{room.kind==='task'?'Task '+room.task_id:room.kind} · Workplace communication</p>
 <div className="chat-contact-picker">{room.people.map(p=><div className="chat-contact-row" key={p.id}><Avatar person={p}/><span><strong>{p.name}</strong><small>{p.active===false?'Inactive account':p.role.replace('_',' ')}</small></span>{manage&&p.id!==room.creator&&p.id!==status.user&&<button disabled={busy} onClick={()=>void act('group_members',{userId:p.id,remove:true})}>Remove</button>}</div>)}</div>
 {manage&&<div className="chat-setting"><select aria-label="Add group member" value={add} onChange={e=>setAdd(e.target.value)}><option value="">Select new member</option>{people.filter(p=>!room.people.some(x=>x.id===p.id)).map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select><button disabled={busy||!add} onClick={()=>void act('group_members',{userId:add,remove:false})}>Add</button></div>}
 {room.participating&&<button disabled={busy} onClick={()=>void act('mute',{muted:!room.muted})}>{room.muted?'Unmute conversation':'Mute notifications'}</button>}
 {status.access?.admin&&<button disabled={busy} onClick={()=>void act('archive',{archived:!room.archived})}>{room.archived?'Reopen conversation':'Archive conversation'}</button>}
 {status.access?.admin&&<div className="chat-delete-zone"><strong>Permanent deletion</strong><p>Remove this conversation for every participant.</p><button className="chat-danger" disabled={busy} onClick={requestDeletion}>Delete entire conversation</button></div>}
 {error&&<p role="alert" className="chat-error">{error}</p>}
 </ChatDialog>;
}
function DeleteConversationDialog({room,close,deleted}:{room:Room;close():void;deleted(pending:number):void}){
 const status=useChatStatus();
 const [reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function submit(e:FormEvent){
  e.preventDefault();if(!confirmed||!reason.trim()||busy||!status.access?.admin)return;
  setBusy(true);setError('');
  try{const result=await chatRequest<{ok:boolean;pending:number}>('delete_room',{roomId:room.id,reason:reason.trim(),confirmed:true});if(!result.ok)throw new Error('chat_unavailable');deleted(result.pending);}
  catch(e){setError(chatError(e));setBusy(false);}
 }
 return <ChatDialog title="Delete entire conversation?" close={()=>{if(!busy)close();}}>
  <form onSubmit={submit}>
   <div className="chat-delete-warning"><AlertCircle size={23}/><div><strong>{roomName(room,status.user)}</strong><p>All messages, replies, attachments, receipts and membership records will be permanently removed for every participant. This cannot be undone.</p></div></div>
   {room.kind==='task'&&<p className="chat-muted">The assigned task and its submissions will not be deleted. A new discussion can be started later.</p>}
   <label>Reason for deletion<textarea required maxLength={1000} rows={3} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Enter the administrative reason (do not quote messages)."/></label>
   <label className="chat-delete-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I understand that this action cannot be undone.</label>
   {error&&<p className="chat-error" role="alert">{error}</p>}
   <footer><button type="button" disabled={busy} onClick={close}>Cancel</button><button className="chat-destructive" disabled={busy||!confirmed||!reason.trim()}>{busy?'Deleting…':'Delete permanently'}</button></footer>
  </form>
 </ChatDialog>;
}

function Thread({room,people,back,changed,deleted,initialQuery='',embedded=false}:{room:Room;people:Person[];back?():void;changed():void;deleted(pending:number):void;initialQuery?:string;embedded?:boolean}){
 const status=useChatStatus(),key=status.user+':'+room.id;
 const [draft,setLocal]=useState(()=>getDraft(key)),[messages,setMessages]=useState<Message[]>([]),[loaded,setLoaded]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [limit,setLimit]=useState(50),[before,setBefore]=useState<number|undefined>(),[query,setQuery]=useState(initialQuery),[searchOpen,setSearchOpen]=useState(!!initialQuery),[typing,setTyping]=useState<string[]>([]);
 const [info,setInfo]=useState(false),[deleteRoom,setDeleteRoom]=useState(false),[reason,setReason]=useState<{message:Message;admin:boolean}|null>(null),[receipts,setReceipts]=useState<Receipt[]|null>(null),[requests,setRequests]=useState<Deletion[]>([]);
 const [newBelow,setNewBelow]=useState(false),[busy,setBusy]=useState(false);
 const log=useRef<HTMLDivElement>(null),fileInput=useRef<HTMLInputElement>(null),scrollAction=useRef<'bottom'|'preserve'|'none'>('bottom'),previousHeight=useRef(0),previousTop=useRef(0),typingAt=useRef(0),latest=useRef(0),ackAt=useRef(''),visible=useRef(true);
 const readOnly=!room.participating||room.archived||room.can_send===false||room.kind==='announcement'&&!status.access?.admin;
 const updateDraft=(patch:Partial<ReturnType<typeof getDraft>>)=>putDraft(key,{...getDraft(key),...patch});
 useEffect(()=>{const listen=(event:Event)=>{if((event as CustomEvent).detail===key)setLocal(getDraft(key));};window.addEventListener('luxraj:chat-draft',listen);return()=>window.removeEventListener('luxraj:chat-draft',listen);},[key]);
 useEffect(()=>{visible.current=true;return()=>{visible.current=false;};},[]);
 const nearBottom=()=>{const el=log.current;return !el||el.scrollHeight-el.scrollTop-el.clientHeight<100;};
 const read=useCallback((items:Message[],force=false)=>{
  if(!room.participating||before!==undefined||query.trim()||!items.length||document.hidden||!document.hasFocus())return;
  const mid=items[items.length-1].id;if(!force&&!nearBottom())return;
  if(ackAt.current===String(mid))return;ackAt.current=String(mid);
  void chatRequest('ack',{roomId:room.id,messageId:mid,read:true}).then(status.refresh).catch(()=>{ackAt.current='';});
 },[room.id,room.participating,before,query,status.refresh]);
 useEffect(()=>{
  const controller=new AbortController();const q=query.trim();
  void chatRequest<Message[]>('messages',{roomId:room.id,limit,before,query:q},controller.signal).then(items=>{
   if(controller.signal.aborted)return;
   const el=log.current;
   if(scrollAction.current==='none'&&el){
    if(nearBottom()&&before===undefined&&!q)scrollAction.current='bottom';
    else if(items[items.length-1]?.id>latest.current&&latest.current>0)setNewBelow(true);
   }
   latest.current=items[items.length-1]?.id??0;
   setMessages(items);setLoaded(true);setError('');
   if(room.participating&&items.length&&!q&&before===undefined){
    // Delivery receipts never imply reading. The actual read acknowledgement follows viewport positioning.
    void chatRequest('ack',{roomId:room.id,messageId:items[items.length-1].id,read:false}).catch(()=>{});
   }
  }).catch(e=>{if(!controller.signal.aborted){setError(chatError(e));if(e instanceof Error&&e.message==='chat_forbidden'){setMessages([]);setLoaded(false);}}});
  void chatRequest<string[]>('typing_list',{roomId:room.id},controller.signal).then(t=>{if(!controller.signal.aborted)setTyping(t);}).catch(()=>{});
  void chatRequest<Deletion[]>('my_requests',{roomId:room.id},controller.signal).then(t=>{if(!controller.signal.aborted)setRequests(t);}).catch(()=>{});
  return()=>controller.abort();
 },[room.id,room.participating,status.revision,limit,before,query]);
 useEffect(()=>{if(!typing.length)return;const timer=window.setTimeout(()=>setTyping([]),7500);return()=>window.clearTimeout(timer);},[typing]);
 useLayoutEffect(()=>{const el=log.current;if(!el)return;if(scrollAction.current==='bottom'){el.scrollTop=el.scrollHeight;setNewBelow(false);}else if(scrollAction.current==='preserve'){el.scrollTop=previousTop.current+el.scrollHeight-previousHeight.current;}scrollAction.current='none';read(messages);},[messages,read]);
 useEffect(()=>{const focus=()=>read(messages);window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus);return()=>{window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus);};},[messages,read]);
 function earlier(){const el=log.current;if(!messages.length)return;if(limit<250){previousHeight.current=el?.scrollHeight??0;previousTop.current=el?.scrollTop??0;scrollAction.current='preserve';setLimit(n=>Math.min(250,n+50));}else{scrollAction.current='bottom';setBefore(messages[0].id);setLimit(50);}}
 function recent(){scrollAction.current='bottom';setBefore(undefined);setLimit(50);setQuery('');setSearchOpen(false);setNewBelow(false);}
 async function transmit(out:Outgoing){
  updateDraft({pending:{...out,state:'sending',error:undefined}});
  try{
   const file=out.file?{filename:out.file.name,mime:out.file.type,base64:await encodeFile(out.file)}:undefined;
   await chatRequest('send',{roomId:room.id,nonce:out.nonce,body:out.body,replyTo:out.reply?.id,file});
   updateDraft({pending:null});if(visible.current){scrollAction.current='bottom';setNotice('');recent();}status.refresh();
  }catch(e){updateDraft({pending:{...out,state:'failed',error:chatError(e)}});}
 }
 function send(e?:FormEvent){e?.preventDefault();const current=getDraft(key);if(readOnly||current.pending||(!current.body.trim()&&!current.file))return;
  const out:Outgoing={nonce:crypto.randomUUID(),body:current.body,file:current.file,reply:current.reply,state:'sending'};
  updateDraft({body:'',file:null,reply:null,pending:out});void transmit(out);
 }
 async function discard(){const out=getDraft(key).pending;if(!out||out.state==='sending')return;setBusy(true);setNotice('');try{
  if(out.file)await chatRequest('cancel_attachment',{roomId:room.id,nonce:out.nonce});
  updateDraft({pending:null});status.refresh();setNotice('Unsent draft discarded. Check the conversation if delivery was uncertain.');
 }catch(e){setNotice(chatError(e));}finally{setBusy(false);}}
 async function join(){setBusy(true);try{await chatRequest('join',{roomId:room.id});changed();}catch(e){setNotice(chatError(e));}finally{setBusy(false);}}
 function type(value:string){updateDraft({body:value});if(value.trim()&&Date.now()-typingAt.current>3500){typingAt.current=Date.now();void chatRequest('typing',{roomId:room.id}).catch(()=>{});}}
 async function showReceipts(message:Message){try{setReceipts(await chatRequest<Receipt[]>('receipts',{roomId:room.id,messageId:message.id}));}catch(e){setNotice(chatError(e));}}
 function jump(messageId:number){const element=document.getElementById('chat-msg-'+room.id+'-'+messageId);if(element){element.scrollIntoView({block:'center'});element.focus();}else{setQuery('');setBefore(messageId+1);setLimit(50);scrollAction.current='bottom';}}
 const title=roomName(room,status.user);
 return <section className={'chat-thread'+(embedded?' chat-thread-embedded':'')} aria-label={'Conversation with '+title}>
  <header className="chat-thread-header">{back&&<button className="chat-icon chat-mobile-back" onClick={back} aria-label="Back to conversations"><ArrowLeft size={21}/></button>}<RoomAvatar room={room} user={status.user}/><div className="chat-thread-title"><h2>{title}</h2><small>{!room.participating?'Administrative view · Read only':room.archived?'Archived':room.kind==='direct'?room.people.filter(p=>p.id!==status.user).some(p=>p.online)?'Online':'Offline':room.kind==='task'?room.task_id:room.people.length+' participants'}</small></div><button className="chat-icon" aria-label="Search this conversation" aria-pressed={searchOpen} onClick={()=>{setSearchOpen(v=>!v);if(searchOpen)setQuery('');}}><Search size={19}/></button><button className="chat-icon" aria-label="Conversation details" onClick={()=>setInfo(true)}><Info size={20}/></button></header>
  {!room.participating&&status.access?.admin&&<div className="chat-admin-banner"><span>Administrative inspection does not change read receipts.</span>{!room.archived&&<button disabled={busy} onClick={()=>void join()}>Join visibly</button>}</div>}
  {searchOpen&&<div className="chat-searchbar"><input autoFocus aria-label="Search messages in this conversation" type="search" placeholder="Search conversation history" value={query} onChange={e=>{setQuery(e.target.value);setBefore(undefined);setLimit(50);}}/><button onClick={recent}>Latest</button></div>}
  {error&&<div className="chat-error" role="alert">{error}<button onClick={status.refresh}>Retry</button></div>}
  {notice&&<div className="chat-notice" role="status">{notice}<button className="chat-icon" onClick={()=>setNotice('')} aria-label="Dismiss notice"><X size={15}/></button></div>}
  <div ref={log} className="chat-log" onScroll={()=>{if(nearBottom()){setNewBelow(false);read(messages,true);}}} aria-label="Message history" tabIndex={0}>
   {(before!==undefined||query.trim())&&<button className="chat-history" onClick={recent}>Back to latest messages</button>}
   {messages.length>=limit&&<button className="chat-history" onClick={earlier}><ChevronUp size={15}/> Load earlier messages</button>}
   {!loaded&&!error&&<p className="chat-empty" role="status">Loading conversation…</p>}{loaded&&!messages.length&&<p className="chat-empty">{query?'No matching messages.':'No messages yet. Start the conversation.'}</p>}
   {messages.map((m,i)=>{
    const mine=m.sender===status.user;const prior=i?messages[i-1]:undefined;const showDay=!prior||dateLabel(m.created_at)!==dateLabel(prior.created_at);const reply=messages.find(item=>item.id===m.reply_to);const request=requests.find(r=>r.message_id===m.id);
    return <div key={m.id}>{showDay&&<div className="chat-day"><span>{dateLabel(m.created_at)}</span></div>}
     {m.system?<div className="chat-system">{m.body} · {clock(m.created_at)}</div>:<article id={'chat-msg-'+room.id+'-'+m.id} tabIndex={-1} className={'chat-message '+(mine?'mine':'other')}>
       <div className="chat-bubble">{!mine&&(room.kind!=='direct'||!room.participating||room.people.length>2)&&<strong className="chat-sender">{m.sender_name}</strong>}
        {!!m.reply_to&&!m.deleted_at&&<button className="chat-quote" onClick={()=>jump(m.reply_to!)}>{reply?.deleted_at?'Deleted message':reply?.body||'Reply to message #'+m.reply_to}</button>}
        {m.deleted_at?<em className="chat-deleted">Message removed by Super Admin</em>:<>{m.body&&<p className="chat-message-text">{m.body}</p>}{m.attachment&&<AttachFile room={room} message={m}/>}</>}
        <div className="chat-meta"><time dateTime={m.created_at}>{clock(m.created_at)}</time>{mine&&!m.deleted_at&&<MessageReceipt message={m}/>}</div>
        {!m.deleted_at&&<div className="chat-message-actions">
         {!readOnly&&<button onClick={()=>updateDraft({reply:m})}>Reply</button>}
         {m.body&&<button onClick={()=>void navigator.clipboard.writeText(m.body).then(()=>setNotice('Message copied.')).catch(()=>setNotice('Clipboard access unavailable.'))}>Copy</button>}
         {(mine||status.access?.admin)&&<button onClick={()=>void showReceipts(m)}>Info</button>}
         {status.access?.admin?<button className="chat-danger" onClick={()=>setReason({message:m,admin:true})}>Delete</button>:mine&&<button disabled={request?.state==='pending'} onClick={()=>setReason({message:m,admin:false})}>{request?.state==='pending'?'Deletion requested':'Request deletion'}</button>}
        </div>}
        {request&&request.state!=='pending'&&<small className="chat-muted">Deletion request {request.state}{request.decision_reason?' · '+request.decision_reason:''}</small>}
       </div></article>}
    </div>;
   })}
   {draft.pending&&<article className="chat-message mine"><div className="chat-bubble"><p className="chat-message-text">{draft.pending.body}</p>{draft.pending.file&&<p><Paperclip size={14}/> {draft.pending.file.name}</p>}<div className="chat-meta">{draft.pending.state==='sending'?<><Clock size={15}/> Sending…</>:<><AlertCircle size={15}/> Not confirmed</>}</div>{draft.pending.state==='failed'&&<><p className="chat-error">{draft.pending.error}</p><div className="chat-message-actions"><button disabled={busy} onClick={()=>void transmit(draft.pending!)}>Retry</button><button disabled={busy} onClick={()=>void discard()}>Discard</button></div></>}</div></article>}
  </div>
  {newBelow&&<button className="chat-new-below" onClick={()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight;setNewBelow(false);read(messages,true);}}>New messages ↓</button>}
  {typing.length>0&&!readOnly&&<p className="chat-typing">{typing.join(', ')} {typing.length===1?'is':'are'} typing…</p>}
  {readOnly?<div className="chat-read-only">{room.archived?'Conversation archived. History is retained.':!room.participating?'Join visibly to send as Super Admin.':room.kind==='announcement'?'Only Super Admin can send announcements.':'Sending is restricted for this conversation or task assignment. History remains available.'}</div>:<form className="chat-composer" onSubmit={send}>
   {draft.reply&&<div className="chat-draft-chip"><span>Replying to {draft.reply.sender_name}: {draft.reply.body||draft.reply.attachment?.filename||'message'}</span><button type="button" className="chat-icon" aria-label="Cancel reply" onClick={()=>updateDraft({reply:null})}><X size={16}/></button></div>}
   {draft.file&&<div className="chat-draft-chip"><Paperclip size={15}/><span>{draft.file.name} · {sizeLabel(draft.file.size)}</span><button type="button" className="chat-icon" aria-label="Remove selected attachment" onClick={()=>updateDraft({file:null})}><X size={16}/></button></div>}
   <div className="chat-compose-row"><input ref={fileInput} type="file" hidden onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file){if(validFile(file))updateDraft({file});else setNotice('Choose a file between 1 byte and 8 MiB.');}}}/><button type="button" className="chat-icon" disabled={!!draft.pending} aria-label="Attach file, up to 8 MiB" onClick={()=>fileInput.current?.click()}><Paperclip size={21}/></button>
    <textarea aria-label="Write a message" maxLength={5000} rows={2} disabled={!!draft.pending} placeholder="Write a message…" value={draft.body} onChange={e=>type(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send();}}}/>
    <button className="chat-primary chat-send" disabled={!!draft.pending||!draft.body.trim()&&!draft.file} aria-label="Send message"><Send size={19}/></button></div>
   <div className="chat-composer-foot"><span>Workplace communication · Super Admin can review</span><small>{draft.body.length}/5000 · Enter to send</small></div>
  </form>}
  {info&&<ConversationInfo room={room} people={people} close={()=>setInfo(false)} changed={changed} requestDeletion={()=>{setInfo(false);setDeleteRoom(true);}}/>}
  {deleteRoom&&status.access?.admin&&<DeleteConversationDialog room={room} close={()=>setDeleteRoom(false)} deleted={pending=>{setDeleteRoom(false);forgetChatDraft(key);deleted(pending);}}/>}
  {reason&&<ReasonDialog title={reason.admin?'Remove message as Super Admin':'Request message deletion'} close={()=>setReason(null)} action={async text=>{await chatRequest(reason.admin?'delete':'request_delete',{roomId:room.id,messageId:reason.message.id,reason:text});setNotice(reason.admin?'Message removed.':'Deletion request submitted.');status.refresh();}}/>}
  {receipts&&<ChatDialog title="Message delivery information" close={()=>setReceipts(null)}>{receipts.length?receipts.map((r,i)=><div key={i} className="chat-setting"><strong>{r.name}</strong><span>{r.read?'Read':r.delivered?'Delivered':'Sent'}</span></div>):<p>No recipients recorded for this message.</p>}</ChatDialog>}
 </section>;
}

type Filter='Chats'|'Unread'|'People'|'Groups'|'Tasks'|'Announcements'|'All conversations'|'Deletion requests'|'Audit';
function DeletionQueue({open}:{open(id:string):void}){
 const status=useChatStatus();const [requests,setRequests]=useState<Deletion[]>([]),[error,setError]=useState(''),[deciding,setDeciding]=useState<{item:Deletion;approve:boolean}|null>(null);
 useEffect(()=>{const c=new AbortController();void chatRequest<Deletion[]>('requests',{},c.signal).then(setRequests).catch(e=>{if(!c.signal.aborted)setError(chatError(e));});return()=>c.abort();},[status.revision]);
 return <section className="chat-management"><h2>Deletion requests</h2><p className="chat-muted">Messages remain available until approved. Decisions are audited.</p>{error&&<p className="chat-error">{error}</p>}{!requests.length&&<p>No deletion requests.</p>}
 {requests.map(r=><article key={r.id} className="chat-request"><div><strong>{r.sender_name}</strong><small>{dateLabel(r.created_at)} · {r.state}</small></div><p>{r.body||'Removed message or attachment'}</p><p><strong>Request reason:</strong> {r.reason}</p><footer><button onClick={()=>open(r.room_id)}>View conversation</button>{r.state==='pending'&&<><button onClick={()=>setDeciding({item:r,approve:false})}>Reject</button><button className="chat-danger" onClick={()=>setDeciding({item:r,approve:true})}>Approve deletion</button></>}</footer></article>)}
 {deciding&&<ReasonDialog title={deciding.approve?'Approve deletion':'Reject deletion'} close={()=>setDeciding(null)} action={async reason=>{await chatRequest('decide',{requestId:deciding.item.id,approve:deciding.approve,reason});status.refresh();}}/>}</section>;
}
function AuditLog(){
 const status=useChatStatus();const [items,setItems]=useState<{id:number;event:string;actor:string;room_id?:string;detail:string;created_at:string}[]>([]),[error,setError]=useState('');
 useEffect(()=>{const c=new AbortController();void chatRequest<typeof items>('audit',{},c.signal).then(setItems).catch(e=>{if(!c.signal.aborted)setError(chatError(e));});return()=>c.abort();},[status.revision]);
 return <section className="chat-management"><h2>Administrative activity</h2><p className="chat-muted">Latest 100 moderation and permission events.</p>{error&&<p className="chat-error">{error}</p>}{!items.length&&<p>No administrative activity yet.</p>}{items.map(i=><article key={i.id} className="chat-request"><strong>{i.event.replaceAll('_',' ')}</strong><small>{new Date(i.created_at).toLocaleString()}</small><p>{i.detail}</p><small>Actor: {i.actor}</small></article>)}</section>;
}
function ChatWorkspace(){
 const status=useChatStatus(),[params,setParams]=useSearchParams(),roomId=params.get('room')??'',admin=!!status.access?.admin;
 const [filter,setFilter]=useState<Filter>(params.get('view')==='all'&&admin?'All conversations':'Chats'),[query,setQuery]=useState(''),[messageSearch,setMessageSearch]=useState(false),[results,setResults]=useState<SearchResult[]>([]),[resultQuery,setResultQuery]=useState(''),[rooms,setRooms]=useState<Room[]>([]),[people,setPeople]=useState<Person[]>([]),[selected,setSelected]=useState<Room|null>(null),[loaded,setLoaded]=useState(false),[error,setError]=useState(''),[create,setCreate]=useState<'direct'|'group'|'announcement'|null>(null),[settings,setSettings]=useState(false),[offset,setOffset]=useState(0),[more,setMore]=useState(false),[creating,setCreating]=useState(false);
 const [deletionNotice,setDeletionNotice]=useState('');
 const all=filter==='All conversations'||admin&&params.get('view')==='all';
 const management=filter==='Deletion requests'||filter==='Audit';
 useEffect(()=>{const c=new AbortController();const timer=window.setTimeout(()=>{
  void chatRequest<Room[]>('rooms',{all,query:messageSearch?'':query.trim(),offset},c.signal).then(r=>{if(!c.signal.aborted){setRooms(r);setMore(r.length===100);setLoaded(true);setError('');}}).catch(e=>{if(!c.signal.aborted)setError(chatError(e));});
  void chatRequest<Person[]>('directory',{},c.signal).then(r=>{if(!c.signal.aborted)setPeople(r);}).catch(()=>{});
  if(messageSearch&&query.trim().length>=2)void chatRequest<SearchResult[]>('search',{query:query.trim(),all},c.signal).then(r=>{if(!c.signal.aborted)setResults(r);}).catch(e=>{if(!c.signal.aborted)setError(chatError(e));});
  else setResults([]);
 },query?180:0);return()=>{c.abort();window.clearTimeout(timer);};},[status.revision,all,query,messageSearch,offset]);
 useEffect(()=>{if(!roomId){setSelected(null);return;}const c=new AbortController();void chatRequest<Room[]>('rooms',{roomId,all:admin},c.signal).then(r=>{if(!c.signal.aborted){setSelected(r[0]??null);if(!r.length){forgetChatDraft(status.user+':'+roomId);setParams(all?{view:'all'}:{},{replace:true});setDeletionNotice('This conversation is no longer available.');}}}).catch(e=>{if(!c.signal.aborted){setSelected(null);setError(chatError(e));}});return()=>c.abort();},[roomId,status.revision,admin]);
 function removed(pending:number){setRooms(old=>old.filter(r=>r.id!==roomId));setResults(old=>old.filter(r=>r.room_id!==roomId));setSelected(null);setParams(all?{view:'all'}:{},{replace:true});setDeletionNotice(pending?'Conversation deleted. '+pending+' attachment(s) remain queued for storage cleanup.':'Conversation permanently deleted.');status.refresh();}
 function choose(id:string,search=''){setResultQuery(search);setParams({room:id,...(all?{view:'all'}:{})});}
 function go(f:Filter){setFilter(f);setOffset(0);setQuery('');setMessageSearch(false);setResultQuery('');if(f==='All conversations')setParams({view:'all'});else setParams({});}
 function created(id:string){setCreate(null);setFilter('Chats');setQuery('');setParams({room:id});status.refresh();}
 async function openPerson(p:Person){setCreating(true);setError('');try{const r=await chatRequest<{roomId:string}>('direct',{userId:p.id});created(r.roomId);}catch(e){setError(chatError(e));}finally{setCreating(false);}}
 const filters:Filter[]=['Chats','Unread','People','Groups','Tasks','Announcements',...(admin?['All conversations','Deletion requests','Audit'] as Filter[]:[])];
 const visibleRooms=rooms.filter(r=>filter==='Unread'?r.unread>0:filter==='Groups'?r.kind==='group':filter==='Tasks'?r.kind==='task':filter==='Announcements'?r.kind==='announcement':true);
 return <div className="chat-page">
  <header className="chat-page-header"><div><h1>{admin?'Communication Centre':'Luxraj Chat'}</h1><small>{status.connected?'Live updates connected':'Refreshing automatically'} · Work conversations</small></div><div className="chat-header-actions"><button className="chat-icon" aria-label="Notification settings" onClick={()=>setSettings(true)}><Bell size={21}/></button><button className="chat-primary" onClick={()=>setCreate('direct')}><Plus size={17}/> New chat</button></div></header>
  <nav className="chat-tabs" aria-label="Chat sections">{filters.map(f=><button key={f} aria-current={filter===f?'page':undefined} onClick={()=>go(f)}>{f}{f==='Unread'&&status.unread>0?' ('+status.unread+')':''}</button>)}</nav>
  {deletionNotice&&<div className="chat-notice" role="status">{deletionNotice}<button className="chat-icon" aria-label="Dismiss deletion notice" onClick={()=>setDeletionNotice('')}><X size={15}/></button></div>}
  {management?filter==='Deletion requests'?<DeletionQueue open={id=>{setFilter('All conversations');setParams({room:id,view:'all'});}}/>:<AuditLog/>:<div className={'chat-workspace'+(roomId?' chat-open':'')}>
   <aside className="chat-directory" aria-label="Conversations"><div className="chat-directory-tools"><label className="chat-search-input"><Search size={17}/><input type="search" aria-label="Search people or conversations" value={query} onChange={e=>{setOffset(0);setQuery(e.target.value);}} placeholder={messageSearch?'Search messages…':'Find people or chats'}/></label><div className="chat-filter-actions"><button aria-pressed={messageSearch} onClick={()=>setMessageSearch(v=>!v)}>Search messages</button>{status.access?.createGroups&&<button onClick={()=>setCreate('group')}>New group</button>}{admin&&<button onClick={()=>setCreate('announcement')}>New announcement</button>}</div></div>
    {error&&<p className="chat-error" role="alert">{error}</p>}
    <div className="chat-directory-list">
     {messageSearch?results.map(r=><button className="chat-list-item" key={r.id} onClick={()=>choose(r.room_id,query)}><span className="chat-avatar"><Search size={18}/></span><span><strong>{r.sender_name}</strong><small>{r.body}</small></span><time>{clock(r.created_at)}</time></button>):filter==='People'?people.filter(p=>p.name.toLowerCase().includes(query.toLowerCase())||p.role.includes(query.toLowerCase())).map(p=><button key={p.id} className="chat-list-item" disabled={creating} onClick={()=>void openPerson(p)}><Avatar person={p}/><span><strong>{p.name}</strong><small>{p.role.replace('_',' ')} · {p.online?'Online':'Offline'}</small></span></button>):visibleRooms.map(r=><button className={'chat-list-item'+(r.id===roomId?' selected':'')} key={r.id} aria-current={r.id===roomId?'page':undefined} onClick={()=>choose(r.id)}><RoomAvatar room={r} user={status.user}/><span><strong>{roomName(r,status.user)}</strong><small>{r.last_body||r.task_id||'No messages yet'}{r.archived?' · Archived':''}</small></span><span className="chat-list-meta">{r.last_at&&<time>{clock(r.last_at)}</time>}{r.unread>0&&<b>{r.unread>99?'99+':r.unread}</b>}{r.muted&&<BellOff size={13}/>}</span></button>)}
     {!loaded&&!error&&<p className="chat-empty">Loading…</p>}
     {loaded&&!messageSearch&&filter!=='People'&&!visibleRooms.length&&<div className="chat-empty"><MessageSquare size={24}/><p>No conversations in this view.</p><button onClick={()=>setCreate('direct')}>Start a conversation</button></div>}
     {messageSearch&&query.trim().length>=2&&!results.length&&<p className="chat-empty">No matching messages.</p>}
    </div>
    {!messageSearch&&filter!=='People'&&(offset>0||more)&&<footer className="chat-pagination"><button disabled={offset===0} onClick={()=>setOffset(n=>Math.max(0,n-100))}>Previous</button><span>Page {Math.floor(offset/100)+1}</span><button disabled={!more} onClick={()=>setOffset(n=>n+100)}>Next</button></footer>}
   </aside>
   <main className="chat-conversation">{roomId&&selected?.id===roomId?<Thread key={roomId+':'+resultQuery} room={selected} people={people} initialQuery={resultQuery} back={()=>setParams(all?{view:'all'}:{})} changed={status.refresh} deleted={removed}/>:<div className="chat-placeholder"><MessageSquare size={48}/><h2>{roomId?'Opening conversation…':'Your workplace conversations'}</h2><p>{roomId?'Select another conversation or refresh if this one is unavailable.':'Select a conversation or start a new chat.'}</p>{roomId&&<button onClick={()=>setParams({})}>Back to conversations</button>}</div>}</main>
  </div>}
  {create&&<ComposeDialog kind={create} people={people} close={()=>setCreate(null)} created={created}/>}
  {settings&&<NotificationSettings close={()=>setSettings(false)}/>}
 </div>;
}
export default function ChatPage(){return <ChatGate><ChatWorkspace/></ChatGate>;}
function TaskThread({taskId}:{taskId:string}){
 const status=useChatStatus();const [roomId,setRoomId]=useState(''),[room,setRoom]=useState<Room|null>(null),[people,setPeople]=useState<Person[]>([]),[error,setError]=useState(''),[revision,setRevision]=useState(0),[deletionNotice,setDeletionNotice]=useState('');
 useEffect(()=>{const c=new AbortController();setRoomId('');setRoom(null);setError('');setDeletionNotice('');void chatRequest<{roomId:string}>('task',{taskId},c.signal).then(r=>{if(!c.signal.aborted)setRoomId(r.roomId);}).catch(e=>{if(!c.signal.aborted)setError(chatError(e));});return()=>c.abort();},[taskId,revision]);
 useEffect(()=>{if(!roomId)return;const c=new AbortController();void chatRequest<Room[]>('rooms',{roomId,all:!!status.access?.admin},c.signal).then(r=>{if(!c.signal.aborted){setRoom(r[0]??null);if(!r.length){forgetChatDraft(status.user+':'+roomId);setRoomId('');setDeletionNotice('This discussion is no longer available.');}}}).catch(e=>{if(!c.signal.aborted)setError(chatError(e));});void chatRequest<Person[]>('directory',{},c.signal).then(setPeople).catch(()=>{});return()=>c.abort();},[roomId,status.revision,status.access?.admin]);
 return <div className="chat-task-embed">{error&&<p role="alert" className="chat-error">{error}<button onClick={()=>setRevision(n=>n+1)}>Retry</button></p>}{room?<><div className="chat-task-toolbar"><small>Discussion is independent of formal submissions.</small><Link to={(status.access?.admin?'/chat':'/member/chat')+'?room='+room.id}>Open in Chat</Link></div><Thread key={room.id} room={room} people={people} changed={status.refresh} deleted={pending=>{setRoom(null);setRoomId('');setDeletionNotice(pending?'Discussion deleted. Attachment cleanup is queued.':'Discussion permanently deleted.');status.refresh();}} embedded/></>:deletionNotice?<div className="chat-notice" role="status"><span>{deletionNotice} The task is unchanged.</span><button onClick={()=>setRevision(n=>n+1)}>Start new discussion</button></div>:!error&&<p role="status">Opening task discussion…</p>}</div>;
}
export function TaskDiscussion({taskId}:{taskId:string}){return <ChatGate><TaskThread key={taskId} taskId={taskId}/></ChatGate>;}
