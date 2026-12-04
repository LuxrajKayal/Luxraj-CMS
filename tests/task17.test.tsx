import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';
import type { MemberHome, MemberRequest, MemberTask } from '../supabase/functions/_shared/member-contracts';
import { MemberLayout, MemberProfilePage, MemberTasksPage, MemberWorkstation, MemberDraftsPage, PersonAvatar } from '../src/features/people/MemberWorkspace';
import { AdminAccountPanel } from '../src/features/people/AdminAccountPanel';
import { AdminTasks } from '../src/features/people/AdminTasks';

const memberRequest = vi.hoisted(() => vi.fn());
vi.mock('../src/features/workspace/api', async original => ({
  ...await original<typeof import('../src/features/workspace/api')>(), memberRequest,
}));
vi.mock('../src/core/auth/AuthProvider', () => ({
  useAuth: () => ({ session: { user: { id: 'm1', email: 'member@example.test' }, access_token: 'session' }, loading: false }),
}));
vi.mock('../src/features/website-controls/ControlRunner', () => ({
  ControlRunner: () => <p>Existing HTML sandbox running</p>,
  controlInput: vi.fn(),
}));

const task: MemberTask = { id: 'TSK-25-11-2026-16-33', user_id: 'm1', task_type: 'Check work', description: 'Review source files',
  status: 'returned', comment: 'Add an example', created_at: '2026-11-25T11:03:00Z', submission_id: 'previous',
  active_review: null, commit_sha: null, commit_repository: null, commit_branch: null };
const home: MemberHome = {
  profile: { user_id: 'm1', full_name: 'Fixture Member', birth_date: '1990-01-01', gender: 'Unspecified',
    qualifications: 'Example', description: 'Fixture', role: 'advisor', disabled: false, picture_state: 'unset',
    pending_picture: null, approved_picture_url: null, picture_comment: '' },
  apps: [{ id: 'app', name: 'Fixture app' }], tasks: [task],
  drafts: [{ id: 'work', name: 'output.bin', mime: '', created_at: '2026-11-25T11:03:00Z' }],
};
const account = { id: 'm1', email: 'member@example.test', profile: home.profile };
afterEach(() => { cleanup(); memberRequest.mockReset(); });

function open(path: string) {
  render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route element={<MemberLayout />}>
      <Route path="/member/profile" element={<MemberProfilePage />} />
      <Route path="/member/workstation" element={<MemberWorkstation />} />
      <Route path="/member/tasks" element={<MemberTasksPage />} />
      <Route path="/member/drafts" element={<MemberDraftsPage />} />
    </Route>
  </Routes></MemoryRouter>);
}

test('restricted workspace shows read-only profile, disables unassigned workstation and preserves assigned tasks', async () => {
  memberRequest.mockResolvedValue({ ...home, apps: [] });
  open('/member/profile');
  const field = await screen.findByLabelText<HTMLInputElement>('Full name');
  expect(field.readOnly).toBe(true);
  expect(screen.getByLabelText<HTMLInputElement>('User role').value).toBe('Advisor');
  expect(screen.queryByRole('link', { name: 'Workstation' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Repositories' })).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'My Tasks' }));
  expect(await screen.findByRole('button',{name:'Open task Check work'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Open task Check work'}));
  expect(screen.queryByRole('button',{name:'Submit for Review'})).toBeNull();
});

test('a role member resubmits private draft IDs under the original task ID', async () => {
  let updatedHome: MemberHome={...home,apps:[]};
  memberRequest.mockImplementation(async (request: MemberRequest) => {
    if (request.action === 'member_home') return updatedHome;
    if (request.action === 'member_progress') { updatedHome={...updatedHome,tasks:[{...task,status:request.status}],links:request.files.map(file_id=>({task_id:task.id,file_id}))};return {saved:true}; }
    if (request.action === 'member_submit') return { id: 'next-submission' };
    throw new Error('Unexpected request');
  });
  open('/member/tasks');
  fireEvent.click(await screen.findByRole('button',{name:'Open task Check work'}));
  fireEvent.click(screen.getByRole('button',{name:'Work Files'}));
  fireEvent.click(screen.getByRole('button',{name:'Select from My Drafts'}));
  fireEvent.click(screen.getByRole('checkbox',{name:/output.bin/}));
  fireEvent.click(screen.getByRole('button',{name:/Use selected files/}));
  await waitFor(()=>expect(screen.getByText('output.bin')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', {name:'Mark Finished'}));
  await waitFor(()=>expect(screen.getByRole<HTMLButtonElement>('button',{name:'Submit for Review'}).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Submit for Review' }));
  fireEvent.click(screen.getByRole('button',{name:'Confirm'}));
  await screen.findByText(task.id + ' submitted for review.');
  expect(memberRequest).toHaveBeenCalledWith({ action: 'member_submit', taskId: task.id, files: ['work'] });
});

test('manually created accounts can be assigned a profile without showing a password', async () => {
  const finish = vi.fn();
  memberRequest.mockResolvedValue({ id: 'm1' });
  render(<MemoryRouter><AdminAccountPanel account={{ ...account, profile: null }} finished={finish} /></MemoryRouter>);
  expect(screen.queryByLabelText('Assigned password')).toBeNull();
  const updates = { 'Full name': 'Manual Member', 'Date of birth': '1990-01-01', Gender: 'Unspecified', 'Educational qualifications': 'Example' };
  for (const [label, value] of Object.entries(updates)) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.change(screen.getByLabelText('User role'), { target: { value: 'developer' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save account' }));
  await waitFor(() => expect(finish).toHaveBeenCalledOnce());
  expect(memberRequest).toHaveBeenCalledWith({ action: 'people_save', id: 'm1', fields: {
    full_name: 'Manual Member', birth_date: '1990-01-01', gender: 'Unspecified',
    qualifications: 'Example', description: '', role: 'developer', email: 'member@example.test',
  } });
});

test('Admins open submission files in Website Controls and can return, reject or terminate', async () => {
  let state = { ...task, status: 'submitted' as MemberTask['status'] };
  memberRequest.mockImplementation(async (request: MemberRequest) => {
    if (request.action === 'people_tasks') return { tasks: [state], submissions: [{
      id: task.submission_id, task_id: task.id, user_id: task.user_id, role: 'advisor',
      full_name: 'Fixture Member', created_at: task.created_at, seen: false, files: home.drafts,
    }] };
    if (request.action === 'people_decide') {
      state = { ...state, status: request.decision, comment: request.comment };
      return { saved: true };
    }
    throw new Error('Unexpected request');
  });
  render(<MemoryRouter><AdminTasks accounts={[account]} /></MemoryRouter>);
  const link = await screen.findByRole('link', { name: 'Open as Website Controls input' });
  expect(link.getAttribute('href')).toBe('/website-controls?submission=previous&file=work');
  const taskCard = screen.getByRole('heading', { name: /Submitted for Review/ }).closest('article')!;
  expect(within(taskCard).queryByRole('button', { name: /^Complete$/i })).toBeNull();
  expect(screen.getByRole('link',{name:'Open in Code Editor'}).getAttribute('href')).toBe('/code-editor?submission=previous&file=work');
  expect(screen.getByRole('link',{name:'Open in File Manager'}).getAttribute('href')).toBe('/file-manager?submission=previous&file=work');
  expect(screen.getByRole('link',{name:'Prepare for Commit'}).getAttribute('href')).toBe('/file-manager?submission=previous&file=work&prepare=1');
  expect(within(taskCard).getByRole('button', { name: 'Reject' })).toBeTruthy();
  expect(within(taskCard).getByRole('button', { name: 'Terminate' })).toBeTruthy();
  fireEvent.change(within(taskCard).getByLabelText('Review comment for '+task.id), { target: { value: 'Add sources' } });
  fireEvent.click(within(taskCard).getByRole('button', { name: 'Return for Correction' }));
  await screen.findByText('Returned for Correction');
  expect(memberRequest).toHaveBeenCalledWith({ action: 'people_decide', taskId: task.id, submissionId: 'previous',
    decision: 'returned', comment: 'Add sources' });
});

test('new user form cancel leaves the account untouched',async()=>{
 const cancel=vi.fn();
 render(<MemoryRouter><AdminAccountPanel account={null} finished={vi.fn()} cancelled={cancel} standalone/></MemoryRouter>);
 fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
 expect(cancel).toHaveBeenCalledOnce();
 expect(memberRequest).not.toHaveBeenCalled();
});
test('terminated tasks require explicit confirmation before permanent deletion',async()=>{
 const terminated={...task,status:'terminated' as const,active_review:null};
 memberRequest.mockImplementation(async (req:MemberRequest)=>req.action==='people_tasks'?{tasks:[terminated],submissions:[],total:1}:req.action==='people_delete_task'?{deleted:true}:Promise.reject(new Error('Unexpected')));
 render(<MemoryRouter><AdminTasks accounts={[account]} mode="terminated"/></MemoryRouter>);
 fireEvent.click(await screen.findByRole('button',{name:'Permanently delete '+task.id}));
 const dialog=screen.getByRole('dialog');
 fireEvent.click(within(dialog).getByRole('button',{name:'Cancel'}));
 expect(memberRequest).not.toHaveBeenCalledWith({action:'people_delete_task',taskId:task.id});
 fireEvent.click(screen.getByRole('button',{name:'Permanently delete '+task.id}));
 fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Confirm'}));
 await waitFor(()=>expect(memberRequest).toHaveBeenCalledWith({action:'people_delete_task',taskId:task.id}));
});

test('Force Complete requires a reason and explicit confirmation and records the observed task state',async()=>{
 let current:MemberTask={...task,status:'submitted'};
 memberRequest.mockImplementation(async(req:MemberRequest)=>{
  if(req.action==='people_tasks')return {tasks:[current],submissions:[],total:1};
  if(req.action==='people_force_complete'){current={...current,status:'completed',force_completed_at:'2026-11-26T15:03:00Z',force_completion_reason:req.reason};return {saved:true};}
  throw new Error('Unexpected request');
 });
 render(<MemoryRouter><AdminTasks accounts={[account]}/></MemoryRouter>);
 const card=(await screen.findByRole('heading',{name:/Submitted for Review/})).closest('article')!;
 fireEvent.click(within(card).getByText('Force Complete (Super Admin override)'));
 const reason=within(card).getByLabelText('Force completion reason');
 const action=within(card).getByRole<HTMLButtonElement>('button',{name:'Force Complete'});
 expect(action.disabled).toBe(true);
 fireEvent.change(reason,{target:{value:'Work accepted offline'}});
 fireEvent.click(action);
 fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Cancel'}));
 expect(memberRequest.mock.calls.some(([req])=>req.action==='people_force_complete')).toBe(false);
 fireEvent.click(action);
 fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Confirm'}));
 await screen.findByText('Force completed by Super Admin');
 expect(memberRequest).toHaveBeenCalledWith({action:'people_force_complete',taskId:task.id,expectedStatus:'submitted',submissionId:'previous',reason:'Work accepted offline'});
 expect(screen.queryByRole('link',{name:/GitHub commit/})).toBeNull();
});

test('published avatar falls back only to the previous public URL while replacement deploys', () => {
  const url = 'https://example.test/authors/new.webp';
  const previousUrl = 'https://example.test/authors/old.webp';
  render(<PersonAvatar name="Fixture Member" url={url} previousUrl={previousUrl} />);
  expect(screen.getByRole('img').getAttribute('src')).toBe(url);
  fireEvent.error(screen.getByRole('img'));
  expect(screen.getByRole('img').getAttribute('src')).toBe(previousUrl);
  fireEvent.error(screen.getByRole('img'));
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByLabelText('Fixture Member')).toBeTruthy();
});

test('member can open manual draft uploads from both the task and private file directory without assigned apps',async()=>{
 memberRequest.mockResolvedValue({...home,apps:[]});
 open('/member/tasks');
 fireEvent.click(await screen.findByRole('button',{name:'Open task Check work'}));
 fireEvent.click(screen.getByRole('button',{name:'Upload Files'}));
 expect(screen.getByRole('dialog',{name:'Upload Draft Files'})).toBeTruthy();
 expect(screen.getByText('Files will be saved privately and linked to this task.')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
 fireEvent.click(screen.getByRole('link',{name:'My Drafts'}));
 fireEvent.click(await screen.findByRole('button',{name:'Upload Files'}));
 expect(screen.getByRole('dialog',{name:'Upload Draft Files'})).toBeTruthy();
 expect(screen.getByLabelText('Link to assigned task (optional)')).toBeTruthy();
});
