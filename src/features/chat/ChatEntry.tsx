import { useEffect } from 'react';
import { Navigate,useNavigate } from 'react-router';
import { useAuth } from '../../core/auth/AuthProvider';
import { useChatStatus } from './ChatProvider';
export function ChatEntry(){const {session,loading}=useAuth();const status=useChatStatus();if(loading)return <p>Checking session…</p>;if(!session)return <Navigate to="/login" replace/>;if(!status.access&&status.status==='loading')return <p>Opening chat…</p>;return <Navigate to={status.access?.admin?'/chat':'/member/chat'} replace/>;}
export function ChatNotificationRouter(){
 const navigate=useNavigate(),status=useChatStatus(),{session}=useAuth();
 useEffect(()=>{if(!('serviceWorker' in navigator))return;
  function open(e:MessageEvent){if(e.data?.type==='luxraj-chat-open'&&session)navigate(status.access?.admin?'/chat':'/member/chat');}
  navigator.serviceWorker.addEventListener('message',open);return()=>navigator.serviceWorker.removeEventListener('message',open);
 },[navigate,status.access?.admin,session]);return null;
}
