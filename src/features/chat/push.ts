import { chatRequest } from './chatApi';
function supported(){return typeof navigator!=='undefined'&&'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;}
export function pushSupported(){return supported();}
function workerUrl(){return new URL(import.meta.env.BASE_URL+'chat-sw.js',window.location.origin).href;}
async function registration(){if(!supported())return null;return await navigator.serviceWorker.getRegistration(workerUrl());}
export async function pushStatus(){const reg=await registration();const sub=await reg?.pushManager.getSubscription();if(!sub)return false;const status=await chatRequest<{subscribed:boolean}>('push_enabled',{endpoint:sub.endpoint});return status.subscribed;}
export async function enablePush(){
 if(!supported())throw new Error('Browser push notifications are unavailable in this browser.');
 const permission=await Notification.requestPermission();if(permission!=='granted')throw new Error('Browser notification permission was not granted.');
 const {key}=await chatRequest<{key:string}>('push_key');
 const bytes=Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-key.length%4)%4)),c=>c.charCodeAt(0));
 const reg=await navigator.serviceWorker.register(workerUrl(),{scope:import.meta.env.BASE_URL});
 // The service worker must activate before subscribing.
 if(!reg.active)await Promise.race([navigator.serviceWorker.ready,new Promise<never>((_,reject)=>window.setTimeout(()=>reject(new Error('Browser notification worker could not activate.')),10000))]);
 const existing=await reg.pushManager.getSubscription();
 const subscription=existing??await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
 try{await chatRequest('push_subscribe',{subscription:subscription.toJSON()});}catch(e){await subscription.unsubscribe().catch(()=>{});throw e;}
}
export async function disablePush(){
 const reg=await registration();const sub=await reg?.pushManager.getSubscription();if(!sub)return;
 await sub.unsubscribe();
 const controller=new AbortController();const timer=window.setTimeout(()=>controller.abort(),3500);
 try{await chatRequest('push_unsubscribe',{endpoint:sub.endpoint},controller.signal);}finally{window.clearTimeout(timer);}
}
export async function logoutChat(){try{await disablePush();}catch{/* The local subscription is always removed if available. */}}
