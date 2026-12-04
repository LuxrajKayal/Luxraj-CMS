import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import { cleanup,fireEvent,render,screen,waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import ChatPage from '../src/features/chat/ChatPage';
import { clearChatDrafts,type Message,type Room } from '../src/features/chat/chatApi';
const mocked=vi.hoisted(()=>({request:vi.fn(),status:{user:'admin',status:'ready',unread:0,revision:1,connected:true,access:{admin:true,acknowledged:true,createGroups:true},refresh:vi.fn(),sound:false,toggleSound:vi.fn()}}));
vi.mock('../src/features/chat/ChatProvider',()=>({useChatStatus:()=>mocked.status}));
vi.mock('../src/features/chat/chatApi',async()=>({...await vi.importActual<typeof import('../src/features/chat/chatApi')>('../src/features/chat/chatApi'),chatRequest:mocked.request}));
const room:Room={id:'room',kind:'direct',title:'',creator:'a',participating:false,can_send:false,archived:false,muted:false,last_body:'Hello',unread:0,people:[{id:'a',name:'Author A',role:'author',online:true},{id:'b',name:'Author B',role:'author',online:false}]};
const msg:Message={id:1,nonce:'first',sender:'a',sender_name:'Author A',body:'Hello',created_at:'2026-12-04T12:00:00Z',system:false,recipients:1,delivered:0,read:0};
function view(){return render(<MemoryRouter initialEntries={['/chat?room=room&view=all']}><ChatPage/></MemoryRouter>);}
beforeEach(()=>{clearChatDrafts();mocked.status.user='admin';mocked.status.status='ready';mocked.status.access={admin:true,acknowledged:true,createGroups:true};mocked.request.mockReset();});
afterEach(cleanup);
describe('Chat workspace',()=>{
 it('shows oversight as read-only without acknowledging participant messages',async()=>{
  mocked.request.mockImplementation((op:string)=>Promise.resolve(op==='rooms'?[room]:op==='messages'?[msg]:[]));
  view();await screen.findByText('Administrative inspection does not change read receipts.');
  expect(screen.getByRole('button',{name:'Join visibly'})).toBeTruthy();
  expect(screen.queryByRole('textbox',{name:'Write a message'})).toBeNull();
  expect(mocked.request.mock.calls.some(c=>c[0]==='ack')).toBe(false);
 });
 it('retains a failed message and reuses its nonce on retry',async()=>{
  mocked.status.user='b';mocked.status.access={admin:false,acknowledged:true,createGroups:false};
  let attempts=0;
  mocked.request.mockImplementation((op:string)=>op==='rooms'?Promise.resolve([{...room,participating:true,can_send:true}]):op==='messages'?Promise.resolve([msg]):op==='send'?(++attempts===1?Promise.reject(new Error('chat_unavailable')):Promise.resolve({id:2})):Promise.resolve([]));
  view();const input=await screen.findByRole('textbox',{name:'Write a message'});fireEvent.change(input,{target:{value:'Retry me'}});fireEvent.click(screen.getByRole('button',{name:'Send message'}));
  const retry=await screen.findByRole('button',{name:'Retry'});fireEvent.click(retry);
  await waitFor(()=>expect(mocked.request.mock.calls.filter(c=>c[0]==='send').length).toBe(2));
  const sends=mocked.request.mock.calls.filter(c=>c[0]==='send');expect(sends[0][1].nonce).toBe(sends[1][1].nonce);expect(sends[1][1].body).toBe('Retry me');
 });
 it('requires the workplace policy before exposing messages',()=>{
  mocked.status.status='policy';mocked.status.access={admin:false,acknowledged:false,createGroups:false};
  view();expect(screen.getByText('Workplace communication policy')).toBeTruthy();expect(screen.queryByRole('textbox',{name:'Write a message'})).toBeNull();expect(mocked.request).not.toHaveBeenCalled();
 });
});
