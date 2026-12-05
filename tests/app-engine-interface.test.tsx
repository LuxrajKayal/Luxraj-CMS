import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { encodeBytes } from '../supabase/functions/_shared/file-bytes';
import type { NativeApp, NativeRequest } from '../supabase/functions/_shared/native-app-contracts';
import AppEngine from '../src/features/app-engine/AppEngine';
import { appendAppLog, appLogs, preferenceKey } from '../src/features/app-engine/native-client';
import { startNativeApp } from '../src/features/app-engine/native-runtime';

const { request, workspace } = vi.hoisted(() => ({ request: vi.fn(), workspace: vi.fn() }));
vi.mock('../src/core/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'test-user' } } }) }));
vi.mock('../src/features/workspace/api', async original => ({
  ...await original<typeof import('../src/features/workspace/api')>(),
  invokeWorkspace: request,
  workspaceRequest: workspace,
}));
vi.mock('../src/features/workspace/EditBuffers', () => ({ useEditBuffers: () => ({ buffers: {} }) }));

const html = '<textarea aria-label="Application notes"></textarea><input type="file"><button id="save">Generate</button>' +
  '<script>root.querySelector("#save").onclick = () => cms.saveFile(new Blob(["result"], {type:"text/plain"}), "report.txt");' +
  'cms.onCleanup(() => cms.log("Fixture disposed."));</script>';
const asset = { name: 'entry.html', kind: 'html' as const, mime: 'text/html', blob: 'b'.repeat(40) };
const installed: NativeApp = { id: 'writer', name: 'Writer', revision: 'a'.repeat(40), folder: 'native/Writer',
  description: 'Write a document.', assets: [asset] };
let apps: NativeApp[];
const repo = { id: 42, name: 'LuxrajKayal/Luxraj-CMS', defaultBranch: 'main', private: false };

beforeEach(() => {
  apps = [installed];
  request.mockImplementation(async (body: NativeRequest) => {
    switch (body.action) {
      case 'native_list': return { apps, pending: false };
      case 'native_open': return { app: installed, files: [{ ...asset, contents: encodeBytes(new TextEncoder().encode(html)) }] };
      case 'native_repositories': return { repositories: body.member ? [] : [repo], installation: repo, selection: null };
      case 'native_branches': return { branches: ['main'] };
      case 'native_tree': return { commit: installed.revision, entries: body.path ? [] : [{ name: 'native', kind: 'folder' }] };
      case 'native_publish': {
        const app = { ...installed, id: body.id, name: body.name, description: body.description };
        apps = [...apps, app]; return { app };
      }
      case 'native_description': {
        const app = { ...installed, description: body.description };
        apps = apps.map(item => item.id === body.id ? { ...item, description: body.description } : item);
        return { app: { ...app, id: body.id, name: apps.find(item => item.id === body.id)!.name } };
      }
      case 'native_delete': apps = apps.filter(app => app.id !== body.id); return { deleted: true };
      case 'native_members': return { members: [{ id: 'member', name: 'Example Member', role: 'author', avatar: null }] };
      case 'native_assignment': return { appIds: [], access: [] };
      case 'native_assign': return body.assignment;
      case 'native_drafts': return { drafts: [{ id: 'draft', name: 'existing.txt', kind: 'member' }] };
      case 'native_member_save': return { id: body.file.id };
      default: throw new Error(body.action);
    }
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});
function open(path = '/app-engine', member = false) {
  return render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path={member ? '/member/app-engine/*' : '/app-engine/*'} element={<AppEngine member={member} />} />
  </Routes></MemoryRouter>);
}

test('requires one HTML file and publishes only after confirmation in the existing explorer', async () => {
  open();
  fireEvent.click(screen.getByRole('link', { name: /Create App/ }));
  fireEvent.change(screen.getByLabelText('App Name'), { target: { value: 'Article tools' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('alert').textContent).toContain('one HTML file');
  fireEvent.change(screen.getByLabelText('Select Files'), { target: { files: [new File([], 'first.html'), new File([], 'second.html')] } });
  expect(screen.getByRole('alert').textContent).toContain('one file');
  fireEvent.change(screen.getByLabelText('Select Files'), { target: { files: [
    new File(['<p>Article</p>'], 'Article.HTML'), new File(['p{}'], 'tools.css')] } });
  fireEvent.click(screen.getByRole('button', { name: 'Remove tools.css' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const picker = await screen.findByRole('dialog', { name: 'Choose installation folder' });
  expect(picker.textContent).toContain('LuxrajKayal/Luxraj-CMS · main');
  expect(request.mock.calls.some(([call]) => call.action === 'native_publish')).toBe(false);
  fireEvent.click(await within(picker).findByRole('button', { name: 'Open folder native' }));
  const confirm = within(picker).getByRole<HTMLButtonElement>('button', { name: 'Select folder' });
  await waitFor(() => expect(confirm.disabled).toBe(false));
  fireEvent.click(confirm);
  expect(await screen.findByRole('heading', { name: 'Article tools' })).toBeTruthy();
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    action: 'native_publish', parent: 'native', description: '',
    files: [expect.objectContaining({ name: 'Article.HTML' })],
  }), undefined);
  expect(JSON.parse(localStorage.getItem(preferenceKey('test-user', 'installation'))!)).toBe('native');
});

test('persists assignment changes for a selected existing member', async () => {
  open('/app-engine/assign');
  expect(await screen.findByRole('button', { name: /Example Member/ })).toBeTruthy();
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Writer' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Assignments saved.')).toBeTruthy();
  expect(request).toHaveBeenCalledWith({ action: 'native_assign', userId: 'member', assignment: { appIds: ['writer'], access: [] } }, undefined);
});

test('mounts native HTML once across mode changes, saves member output, and disposes on detected revocation', async () => {
  open('/member/app-engine', true);
  fireEvent.click(await screen.findByRole('link', { name: 'Run Writer' }));
  const root = () => document.querySelector('.app-engine-native > div')?.shadowRoot;
  await waitFor(() => expect(root()?.querySelector('textarea')).toBeTruthy());
  const textarea = root()!.querySelector('textarea')!;
  textarea.value = 'Keep this';
  fireEvent.click(screen.getByRole('button', { name: 'Expand file controls' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Select from Repository' }));
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Save Locally' }).checked).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: 'Save as Draft' }));
  fireEvent.click(screen.getByRole('button', { name: 'Collapse file controls' }));
  expect(root()!.querySelector('textarea')).toBe(textarea);
  expect(textarea.value).toBe('Keep this');
  fireEvent.click(root()!.querySelector('button')!);
  expect(await screen.findByText('report.txt')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Save Drafts' }));
  expect(await screen.findByText('1 draft saved.')).toBeTruthy();
  expect(request.mock.calls.some(([call]) => call.action === 'native_member_save' && call.file.mime === 'text/plain')).toBe(true);
  fireEvent.click(root()!.querySelector('input')!);
  const picker = await screen.findByRole('dialog', { name: 'Open repository file' });
  fireEvent.click(within(picker).getByRole('button', { name: 'Browse drafts' }));
  expect(await screen.findByRole('radio', { name: 'existing.txt' })).toBeTruthy();
  apps = [];
  fireEvent.focus(window);
  expect(await screen.findByText('No native applications are assigned.')).toBeTruthy();
  expect(root()).toBeUndefined();
  expect(appLogs('test-user', 'writer').some(entry => entry.message === 'Fixture disposed.')).toBe(true);
  expect(JSON.parse(localStorage.getItem(preferenceKey('test-user', 'writer'))!)).toMatchObject({ input: 'repository', output: 'draft' });
});

test('execution logs stay separated by app and user', () => {
  appendAppLog('alice', 'app-one', 'First');
  appendAppLog('bob', 'app-one', 'Second');
  appendAppLog('alice', 'app-two', 'Third');
  expect(appLogs('alice', 'app-one').map(entry => entry.message)).toEqual(['First']);
  expect(request).not.toHaveBeenCalled();
});

test('execution logs respect the local byte cap and evict the oldest entry first', () => {
  const log = 'luxraj:app-engine:log';
  localStorage.setItem(log, JSON.stringify([
    { user: 'alice', app: 'app-one', time: 1, message: 'old'.repeat(1000) },
    { user: 'alice', app: 'app-one', time: 2, message: 'x'.repeat(2_496_000) },
  ]));
  appendAppLog('alice', 'app-one', 'new'.repeat(600));
  expect(localStorage.getItem(log)!.length * 2).toBeLessThanOrEqual(5_000_000);
  expect(appLogs('alice', 'app-one').map(entry => entry.time)).toEqual([2, expect.any(Number)]);
});

test('stages an administrator output through the existing draft workflow without publishing it', async () => {
  workspace.mockImplementation(async ({ action }: { action: string }) => {
    if (action === 'load') return { selection: { repositoryId: repo.id, branch: 'main' } };
    if (action === 'file_manager_tree') return { commit: installed.revision, entries: [] };
    if (action === 'file_inspect') return { original: null, commit: installed.revision };
    if (action === 'file_save') return { draft: { path: 'report.txt' } };
    throw new Error(action);
  });
  open('/app-engine/run/writer');
  const host = () => document.querySelector('.app-engine-native > div')?.shadowRoot;
  await waitFor(() => expect(host()?.querySelector('button')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: 'Expand file controls' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Save as Draft' }));
  fireEvent.click(host()!.querySelector('button')!);
  fireEvent.click(await screen.findByRole('button', { name: 'Choose destination' }));
  const confirm = await screen.findByRole<HTMLButtonElement>('button', { name: 'Use destination' });
  await waitFor(() => expect(confirm.disabled).toBe(false));
  fireEvent.click(confirm);
  fireEvent.click(screen.getByRole('button', { name: 'Save Drafts' }));
  expect(await screen.findByText('1 draft saved.')).toBeTruthy();
  expect(workspace).toHaveBeenCalledWith(expect.objectContaining({ action: 'file_save', repositoryId: 42,
    branch: 'main', path: ['report.txt'], originalBlob: null, mime: 'text/plain', contents: 'cmVzdWx0' }), expect.any(AbortSignal));
  expect(workspace.mock.calls.some(([body]) => body.action === 'confirm_commit')).toBe(false);
});


test('ordinary monolithic HTML initializes and keeps navigation, theme, and handlers inside the app', async () => {
  const source = '<!doctype html><html><head><style>body{color:red}</style></head><body>' +
    '<div id="result"></div><button id="toggle" onclick="switchTheme()">Switch</button>' +
    '<a id="top-link" href="#top">Top</a><form id="form"><button type="submit">Send</button></form>' +
    '<script>let count = 0; function switchTheme(){ document.documentElement.classList.toggle("dark");' +
    'document.getElementById("result").textContent=String(++count); }' +
    'document.addEventListener("DOMContentLoaded",()=>{ document.getElementById("result").textContent="ready";' +
    'localStorage.setItem("test", "private"); });</script>' +
    '<script>window.addEventListener("load",()=>{document.body.dataset.loaded="yes"});</script></body></html>';
  const host = document.createElement('div'); document.body.append(host);
  const hash = window.location.hash;
  const originalClass = document.documentElement.className;
  const open = vi.fn(() => true), capture = vi.fn(() => true);
  const runtime = startNativeApp(host, { app: installed, files: [{ ...asset, contents: encodeBytes(new TextEncoder().encode(source)) }] },
    { open, capture, dirty: vi.fn(), log: vi.fn(), storageKey: 'native-test' });
  try {
    await runtime.initialize();
    const root = host.shadowRoot!;
    expect(root.getElementById('result')?.textContent).toBe('ready');
    expect(root.querySelector('body')?.dataset.loaded).toBe('yes');
    (root.getElementById('toggle') as HTMLButtonElement).click();
    expect(root.getElementById('result')?.textContent).toBe('1');
    expect(root.querySelector('html')?.classList.contains('dark')).toBe(true);
    expect(document.documentElement.className).toBe(originalClass);
    (root.getElementById('top-link') as HTMLAnchorElement).click();
    expect(window.location.hash).toBe(hash);
    expect(localStorage.getItem('test')).toBeNull();
    const event = new Event('submit', { bubbles: true, cancelable: true, composed: true });
    root.getElementById('form')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  } finally { runtime.dispose(); }
  expect(host.isConnected).toBe(false);
});
