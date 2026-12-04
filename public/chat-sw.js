/* Luxraj CMS workplace notification worker. Never cache authenticated requests. */
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
 event.waitUntil(self.registration.showNotification('Luxraj Chat',{body:'You have a new workplace message.',tag:'luxraj-chat',renotify:true,data:{chat:true}}));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil((async()=>{
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const scope=self.registration.scope;
  const existing=windows.find(client=>client.url.startsWith(scope));
  if(existing){await existing.focus();existing.postMessage({type:'luxraj-chat-open'});return;}
  await self.clients.openWindow(scope+'#/member/chat');
 })());
});
