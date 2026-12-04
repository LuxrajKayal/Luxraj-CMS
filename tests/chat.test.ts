import {describe,it,expect,vi} from 'vitest';
import {roomName,receiptState,validFile,sizeLabel,getDraft,putDraft,clearChatDrafts,type Room,type Message} from '../src/features/chat/chatApi';
const room={id:'r',kind:'direct',title:'',creator:'a',participating:true,archived:false,muted:false,last_body:'',unread:0,people:[{id:'a',name:'Author A',role:'author',online:true},{id:'b',name:'Author B',role:'author',online:false}]} satisfies Room;
const message={id:1,nonce:'n',sender:'a',sender_name:'Author A',body:'Test',created_at:'2026-12-04T00:00:00Z',system:false,recipients:2,delivered:0,read:0} satisfies Message;
describe('Chat behavior',()=>{
 it('shows the other participant, including admin oversight',()=>{expect(roomName(room,'a')).toBe('Author B');expect(roomName(room,'admin')).toBe('Author A · Author B');});
 it('does not label a message delivered or read until all recipients acknowledge',()=>{expect(receiptState(message)).toBe('sent');expect(receiptState({...message,delivered:1})).toBe('sent');expect(receiptState({...message,delivered:2})).toBe('delivered');expect(receiptState({...message,delivered:2,read:2})).toBe('read');});
 it('validates per-file attachment size and filename',()=>{expect(validFile(new File(['a'],'x.txt'))).toBe(true);expect(validFile(new File([],'empty.txt'))).toBe(false);expect(validFile(new File([new Uint8Array(8*1024*1024+1)],'large.bin'))).toBe(false);expect(sizeLabel(8*1024*1024)).toBe('8.0 MiB');});
 it('keeps drafts separate by identity and clears them on logout',()=>{clearChatDrafts();const event=vi.fn();window.addEventListener('luxraj:chat-draft',event);putDraft('a:r',{body:'draft',file:null,reply:null,pending:null});expect(getDraft('a:r').body).toBe('draft');expect(getDraft('b:r').body).toBe('');expect(event).toHaveBeenCalledTimes(1);clearChatDrafts();expect(getDraft('a:r').body).toBe('');window.removeEventListener('luxraj:chat-draft',event);});
});
