export function validFilename(name: unknown): name is string {
  return typeof name==='string'&&name.length>=1&&name.length<=180&&!/[\\/\x00-\x1f\x7f]/.test(name)&&name!=='.'&&name!=='..';
}
export function fileBytes(value: unknown): Uint8Array<ArrayBuffer> {
  if(typeof value!=='string'||!value.length||value.length>Math.ceil(8388608/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))throw new Error('chat_file');
  let data:string;try{data=atob(value);}catch{throw new Error('chat_file');}
  if(!data.length||data.length>8388608)throw new Error('chat_file');
  const bytes=new Uint8Array(data.length);for(let i=0;i<data.length;i++)bytes[i]=data.charCodeAt(i);return bytes;
}
export function allowedSubscription(value:unknown):boolean{
  if(!value||typeof value!=='object')return false;
  const s=value as {endpoint?:unknown;keys?:{p256dh?:unknown;auth?:unknown}};
  if(typeof s.endpoint!=='string'||s.endpoint.length>2048||typeof s.keys?.p256dh!=='string'||typeof s.keys?.auth!=='string')return false;
  if(!/^[A-Za-z0-9_-]{87}$/.test(s.keys.p256dh)||!/^[A-Za-z0-9_-]{22}$/.test(s.keys.auth))return false;
  try{
    const u=new URL(s.endpoint),host=u.hostname.toLowerCase();
    return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&
      (host==='fcm.googleapis.com'||host==='updates.push.services.mozilla.com'||host==='web.push.apple.com'||host.endsWith('.push.apple.com')||host.endsWith('.notify.windows.com'));
  }catch{return false;}
}
export function errorCode(error:unknown){
  const message=error instanceof Error?error.message:'';
  return ['chat_forbidden','chat_policy_required','chat_missing','chat_quota','chat_database_quota','chat_invalid','chat_task_closed','chat_upload','chat_file','chat_push_invalid'].includes(message)?message:'chat_unavailable';
}
