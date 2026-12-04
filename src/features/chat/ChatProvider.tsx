import { createContext,useCallback,useContext,useEffect,useRef,useState,type ReactNode } from 'react';
import { useAuth } from '../../core/auth/AuthProvider';
import { supabase } from '../../core/auth/supabase';
import { chatRequest, type Access, type Badge, clearChatDrafts } from './chatApi';

type State={user:string;status:'loading'|'ready'|'policy'|'blocked'|'error';access?:Access;unread:number;revision:number;connected:boolean};
type Context=State&{refresh():void;sound:boolean;toggleSound():void};
const defaultContext:Context={user:'',status:'loading',unread:0,revision:0,connected:false,refresh:()=>{},sound:false,toggleSound:()=>{}};
const ChatContext=createContext(defaultContext);
export const useChatStatus=()=>useContext(ChatContext);

export function ChatProvider({children}:{children:ReactNode}){
 const {session}=useAuth();const user=session?.user.id??'';
 const [state,setState]=useState<State>(defaultContext),[sound,setSound]=useState(false);
 const refreshRef=useRef<()=>void>(()=>{});
 const soundRef=useRef(false),audio=useRef<AudioContext|null>(null);
 const refresh=useCallback(()=>refreshRef.current(),[]);
 const toggleSound=useCallback(()=>{
  const next=!soundRef.current;soundRef.current=next;setSound(next);
  try{localStorage.setItem('luxraj-chat-sound:'+user,next?'1':'0');if(next){audio.current??=new AudioContext();void audio.current.resume().catch(()=>{});}}catch{/* optional preference */}
 },[user]);
 useEffect(()=>{
  clearChatDrafts();let active=true,inFlight=false,again=false,lastUnread:number|undefined,controller:AbortController|undefined;
  setState({user,status:'loading',unread:0,revision:0,connected:false});
  try{soundRef.current=localStorage.getItem('luxraj-chat-sound:'+user)==='1';setSound(soundRef.current);}catch{setSound(false);soundRef.current=false;}
  if(!user||!supabase){refreshRef.current=()=>{};return;}
  const client=supabase;
  function beep(){
   try{const ctx=audio.current;if(!soundRef.current||!ctx||ctx.state!=='running')return;
    const oscillator=ctx.createOscillator(),gain=ctx.createGain();oscillator.frequency.setValueAtTime(740,ctx.currentTime);oscillator.connect(gain);gain.connect(ctx.destination);gain.gain.setValueAtTime(.07,ctx.currentTime);gain.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.16);oscillator.start();oscillator.stop(ctx.currentTime+.17);
   }catch{/* browser autoplay restrictions */}
  }
  async function update(){
   if(!active)return;if(inFlight){again=true;return;}inFlight=true;controller=new AbortController();
   try{
    const access=await chatRequest<Access>('access',{},controller.signal);
    if(!active)return;
    if(!access.acknowledged){setState(s=>({...s,user,status:'policy',access,unread:0,revision:s.revision+1}));return;}
    const badge=await chatRequest<Badge>('badge',{},controller.signal);
    if(!active)return;
    const audible=badge.audibleUnread??badge.unread;if(lastUnread!==undefined&&audible>lastUnread)beep();lastUnread=audible;
    setState(s=>({...s,user,status:'ready',access,unread:badge.unread,revision:s.revision+1}));
    if(badge.deliveries?.length)void chatRequest('deliver_batch',{items:badge.deliveries}).catch(()=>{});
   }catch(e){
    if(!active)return;const code=e instanceof Error?e.message:'';
    setState(s=>({...s,user,status:['chat_forbidden','chat_auth'].includes(code)?'blocked':s.status==='ready'?'ready':'error',unread:['chat_forbidden','chat_auth'].includes(code)?0:s.unread,revision:s.revision+1,connected:false}));
   }finally{inFlight=false;if(active&&again){again=false;void update();}}
  }
  refreshRef.current=()=>void update();
  function heartbeat(){if(!document.hidden)void chatRequest('heartbeat').catch(()=>{});}
  function onFocus(){heartbeat();void update();}
  // Only a content-free per-user change signal is exposed through Realtime.
  let channel:ReturnType<typeof client.channel>|undefined;
  try{
   if(typeof client.channel==='function'){
    channel=client.channel('cms-chat-'+user+'-'+crypto.randomUUID()).on('postgres_changes',{event:'*',schema:'public',table:'cms_chat_signal',filter:'user_id=eq.'+user},()=>void update()).subscribe(status=>{if(active){setState(s=>({...s,connected:status==='SUBSCRIBED'}));if(status==='SUBSCRIBED')void update();}});
   }
  }catch{/* fallback polling remains active */}
  void update();heartbeat();
  const timer=window.setInterval(()=>{if(!document.hidden)void update();},15000);
  const presence=window.setInterval(heartbeat,30000);
  function unlockSound(){if(soundRef.current){try{audio.current??=new AudioContext();void audio.current.resume().catch(()=>{});}catch{/* sound optional */}}}
  window.addEventListener('pointerdown',unlockSound);window.addEventListener('focus',onFocus);document.addEventListener('visibilitychange',onFocus);
  return()=>{active=false;controller?.abort();window.clearInterval(timer);window.clearInterval(presence);window.removeEventListener('pointerdown',unlockSound);window.removeEventListener('focus',onFocus);document.removeEventListener('visibilitychange',onFocus);if(channel)void client.removeChannel(channel);refreshRef.current=()=>{};};
 },[user]);
 const visible=state.user===user?state:{...defaultContext,user};
 return <ChatContext.Provider value={{...visible,refresh,sound,toggleSound}}>{children}</ChatContext.Provider>;
}
