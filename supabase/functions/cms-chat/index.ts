import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import webpush from 'npm:web-push@3.6.7';
import { allowedSubscription, validFilename, fileBytes, errorCode } from './validation.ts';

const bucket = 'cms-chat-attachments';
const operations = new Set(['access','acknowledge','heartbeat','permissions','save_permissions','storage','save_storage','directory','badge','rooms','requests','audit','direct','group','task','announcement','join','messages','receipts','ack','mute','download','request_delete','decide','delete','archive','group_members','typing','typing_list','send','cancel_attachment','cleanup','push_key','push_subscribe','push_unsubscribe','push_enabled','deliver_batch','search','my_requests','delete_room']);
type Args = Record<string, unknown>;
const config = () => {
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  const origin = new URL(Deno.env.get('CMS_PUBLIC_URL')!).origin;
  const store = client.storage.from(bucket);
  const rpc = async (actor: string, op: string, args: Args = {}) => {
    const {data,error} = await client.rpc('cms_chat_rpc',{actor,op,args});
    if(error){
      // Log only the allowlisted operation and SQLSTATE; never tokens, message text or user data.
      if(!error.message.startsWith('chat_')) console.error('cms-chat rpc failed',JSON.stringify({operation:op,code:error.code}));
      throw new Error(error.message);
    }
    return data;
  };
  const authorize = async (actor: string) => {
    const access = await rpc(actor,'access');
    if (!access.acknowledged) throw new Error('chat_policy_required');
    return access;
  };
  async function purge(id: string) {
    // Marking purge happens atomically in the database first. Never serve a purged object.
    const {data,error} = await client.from('cms_chat_attachments').select('state').eq('id',id).maybeSingle();
    if(error || !data || data.state!=='purge')return false;
    const removed = await store.remove([id]);
    if(removed.error)return false;
    const update=await client.from('cms_chat_attachments').update({state:'removed'}).eq('id',id).eq('state','purge');
    return !update.error;
  }
  async function purgeRoomObjects(roomId?:string){
    // Only due, server-recorded object IDs can be removed. Keep quota reserved until confirmed.
    let query=client.from('cms_chat_room_purge').select('id').lte('not_before',new Date().toISOString()).order('not_before').limit(100);
    if(roomId)query=query.eq('room_id',roomId);
    const rows=await query;
    if(rows.error)throw rows.error;
    const ids=(rows.data??[]).map(row=>row.id);
    let removed=0;
    for(let i=0;i<ids.length;i+=20){
      const batch=ids.slice(i,i+20);
      const result=await store.remove(batch);
      if(result.error){console.error('cms-chat room object cleanup failed');continue;}
      const update=await client.from('cms_chat_room_purge').delete().in('id',batch);
      if(!update.error)removed+=batch.length;
    }
    let count=client.from('cms_chat_room_purge').select('id',{count:'exact',head:true});
    if(roomId)count=count.eq('room_id',roomId);
    const pending=await count;
    if(pending.error)throw pending.error;
    return {removed,remaining:pending.count??0};
  }
  async function keys() {
    const read=await client.from('cms_chat_push_config').select('public_key,private_key').eq('singleton',true).maybeSingle();
    if(read.error)throw read.error;
    if(read.data)return read.data;
    const pair=webpush.generateVAPIDKeys();
    const created=await client.from('cms_chat_push_config').upsert({singleton:true,public_key:pair.publicKey,private_key:pair.privateKey},{onConflict:'singleton',ignoreDuplicates:true});
    if(created.error)throw created.error;
    const result=await client.from('cms_chat_push_config').select('public_key,private_key').eq('singleton',true).single();
    if(result.error)throw result.error;
    return result.data;
  }
  async function notify(actor:string,id:number) {
    const {data,error}=await client.rpc('cms_chat_push_targets',{mid:id,sender_id:actor});
    if(error||!Array.isArray(data))return;
    // No message text, sender identity, or attachment data leaves the CMS.
    for(let i=0;i<data.length;i+=20){
      await Promise.allSettled(data.slice(i,i+20).map(async row=>{
        if(!allowedSubscription(row.subscription))return;
        try{
          await webpush.sendNotification(row.subscription,JSON.stringify({title:'Luxraj Chat',body:'You have a new workplace message.'}),{
            vapidDetails:{subject:'https://luxrajkayal.github.io/Luxraj-CMS/',publicKey:row.public_key,privateKey:row.private_key},TTL:300,timeout:5000
          });
        }catch(error){
          const code=(error as {statusCode?:number}).statusCode;
          if(code===404||code===410)await client.from('cms_chat_push').delete().eq('endpoint',row.endpoint).eq('user_id',row.user_id);
        }
      }));
    }
  }
  async function send(actor:string,args:Args){
    const params:Args={roomId:args.roomId,nonce:args.nonce,body:args.body,replyTo:args.replyTo,hasAttachment:false};
    if(args.file!==undefined&&args.file!==null){
      const f=args.file as Args;
      if(!validFilename(f.filename))throw new Error('chat_file');
      const bytes=fileBytes(f.base64);
      const checksum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      const mime=typeof f.mime==='string'&&/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(f.mime)?f.mime:'application/octet-stream';
      const reservation=await rpc(actor,'reserve',{...params,filename:f.filename,mime,bytes:bytes.byteLength,checksum});
      if(reservation.existing)return reservation;
      const id=String(args.nonce);
      const upload=await store.upload(id,bytes,{contentType:mime,upsert:false});
      if(upload.error){
        // A retry may see an object uploaded before a lost response. Verify its bytes, never overwrite.
        const prior=await store.download(id);
        if(prior.error||!prior.data)throw new Error('chat_upload');
        const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await prior.data.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
        if(digest!==checksum)throw new Error('chat_upload');
      }
      params.hasAttachment=true;
    }
    const result=await rpc(actor,'send',params);
    if(params.hasAttachment&&result.existing){
      const {data}=await client.from('cms_chat_attachments').select('state').eq('id',String(args.nonce)).maybeSingle();
      if(data&&['purge','removed'].includes(data.state))await store.remove([String(args.nonce)]);
    }
    if(!result.existing){
      const work=notify(actor,result.id).catch(()=>{});
      const runtime=(globalThis as unknown as {EdgeRuntime?:{waitUntil(p:Promise<unknown>):void}}).EdgeRuntime;
      if(runtime)runtime.waitUntil(work);else await work;
    }
    return result;
  }
  return async (request:Request) => {
    const requestOrigin=request.headers.get('origin');
    const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin','Cache-Control':'no-store'};
    const json=(data:unknown,status=200)=>Response.json(data,{status,headers});
    if(requestOrigin&&requestOrigin!==origin)return json({error:'chat_forbidden'},403);
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(request.method!=='POST')return json({error:'chat_invalid'},405);
    try{
      const token=request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
      if(!token)return json({error:'chat_auth'},401);
      const {data,error}=await client.auth.getUser(token);
      if(error||!data.user||data.user.is_anonymous)return json({error:'chat_auth'},401);
      const actor=data.user.id;
      if(Number(request.headers.get('content-length')||0)>12*1024*1024)return json({error:'chat_file'},413);
      const args=await request.json() as Args;
      if(!args||typeof args!=='object'||!operations.has(String(args.op)))throw new Error('chat_invalid');
      const op=String(args.op);
      if(op==='push_unsubscribe'){
        if(typeof args.endpoint!=='string'||args.endpoint.length>2048)throw new Error('chat_invalid');
        const r=await client.from('cms_chat_push').delete().eq('endpoint',args.endpoint).eq('user_id',actor);if(r.error)throw r.error;
        return json({ok:true});
      }
      if(op==='push_key'||op==='push_subscribe'){
        await authorize(actor);
        if(op==='push_key')return json({key:(await keys()).public_key});
        if(!allowedSubscription(args.subscription))throw new Error('chat_push_invalid');
        const s=args.subscription as {endpoint:string;keys:{p256dh:string;auth:string}};
        await keys();
        // A shared browser registration belongs only to the current signed-in identity.
        const r=await client.from('cms_chat_push').upsert({endpoint:s.endpoint,user_id:actor,subscription:s,updated_at:new Date().toISOString()},{onConflict:'endpoint'});
        if(r.error)throw r.error;
        return json({ok:true});
      }
      if(op==='send')return json(await send(actor,args));
      if(op==='delete_room'){
        // The RPC verifies admin status and confirmation and commits the deletion first.
        const result=await rpc(actor,op,args);
        try{
          const cleanup=await purgeRoomObjects(String(args.roomId));
          return json({ok:true,pending:cleanup.remaining});
        }catch{
          console.error('cms-chat room cleanup deferred');
          return json({ok:true,pending:result.pending});
        }
      }
      if(op==='cleanup'){
        const access=await authorize(actor);if(!access.admin)throw new Error('chat_forbidden');
        await rpc(actor,'expire_reservations');
        const ids=await rpc(actor,'purge_list') as string[];
        let removed=0;for(const id of ids.slice(0,100))if(await purge(id))removed++;
        const roomCleanup=await purgeRoomObjects();
        return json({removed:removed+roomCleanup.removed,remaining:ids.length-removed+roomCleanup.remaining});
      }
      const result=await rpc(actor,op,args);
      if(op==='download'){
        const signed=await store.createSignedUrl(result.id,60,{download:result.filename});
        if(signed.error)throw new Error('chat_missing');
        return json({url:signed.data.signedUrl,filename:result.filename,mime:result.mime});
      }
      if(result?.purge)await purge(result.purge);
      return json(result);
    }catch(e){
      const code=errorCode(e);
      if(code==='chat_unavailable')console.error('cms-chat request failed',JSON.stringify({kind:e instanceof Error?e.name:'unknown'}));
      return json({error:code},code==='chat_forbidden'||code==='chat_policy_required'?403:code==='chat_missing'?404:(code==='chat_quota'||code==='chat_database_quota')?409:code==='chat_unavailable'?503:400);
    }
  };
};
let handler:ReturnType<typeof config>|undefined;
Deno.serve(req=>{
  try{handler??=config();return handler(req);}
  catch{console.error('cms-chat initialization failed');return Response.json({error:'chat_unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});}
});
