import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { encodeBytes } from '../supabase/functions/_shared/file-bytes';
import type { NativeApp, NativeRequest } from '../supabase/functions/_shared/native-app-contracts';
import AppEngine from '../src/features/app-engine/AppEngine';
import { appendAppLog, appLogs, preferenceKey } from '../src/features/app-engine/native-client';
import { prepareAppDocument } from '../src/features/app-engine/app-package';

const { request, workspace, bridge } = vi.hoisted(() => ({ request: vi.fn(), workspace: vi.fn(), bridge: { receive: undefined as ((data: unknown) => void) | undefined, send: vi.fn(), close: vi.fn() } }));
vi.mock('../src/features/website-controls/bridge', async original => ({
  ...await original<typeof import('../src/features/website-controls/bridge')>(),
  connectSandbox: (frame: HTMLIFrameElement, source: string, _mode: unknown, receive: (data: unknown) => void, connected: () => void) => {
    frame.srcdoc = source; bridge.receive = receive; queueMicrotask(connected); return { send: bridge.send, close: bridge.close };
  },
}));
vi.mock('../src/core/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'test-user' } } }) }));
vi.mock('../src/features/workspace/api', async original => ({
  ...await original<typeof import('../src/features/workspace/api')>(),
  invokeWorkspace: request,
  workspaceRequest: workspace,
}));
vi.mock('../src/features/workspace/EditBuffers', () => ({ useEditBuffers: () => ({ buffers: {} }) }));

const html = '<textarea aria-label="Application notes"></textarea><input type="file"><button id="save">Generate</button>' +
  '<script>document.getElementById("save").onclick = () => { const a = document.createElement("a"); a.download = "report.txt"; a.href = URL.createObjectURL(new Blob(["result"], {type:"text/plain"})); a.click(); };</script>';
const asset = { name: 'entry.html', kind: 'html' as const, mime: 'text/html', blob: 'b'.repeat(40) };
const installed: NativeApp = { id: 'writer', repositoryId: 42, branch: 'main', name: 'Writer', revision: 'a'.repeat(40), folder: 'native/Writer',
  description: 'Write a document.', assets: [asset] };
let apps: NativeApp[];
const repo = { id: 42, name: 'LuxrajKayal/Luxraj-CMS', defaultBranch: 'main', private: false };
const otherRepo = { id: 43, name: 'LuxrajKayal/Luxraj-Blog', defaultBranch: 'main', private: false };

beforeEach(() => {
  apps = [installed];
  bridge.receive = undefined;
  request.mockImplementation(async (body: NativeRequest) => {
    switch (body.action) {
      case 'native_list': return { apps, pending: false };
      case 'native_open': return { app: installed, files: [{ ...asset, contents: encodeBytes(new TextEncoder().encode(html)) }] };
      case 'native_repositories': return { repositories: body.member ? [] : [repo, otherRepo], selection: null };
      case 'native_branches': return { branches: body.repositoryId === 43 ? ['main', 'development'] : ['main'] };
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
  await screen.findByRole('dialog', { name: 'Choose installation folder' });
  await waitFor(() => expect(screen.getByRole('dialog', { name: 'Choose installation folder' }).textContent).toContain('LuxrajKayal/Luxraj-CMS · main'));
  expect(request.mock.calls.some(([call]) => call.action === 'native_publish')).toBe(false);
  fireEvent.change(screen.getByLabelText('Repository'), { target: { value: '43' } });
  await waitFor(() => expect(screen.getByRole('option', { name: 'development' })).toBeTruthy());
  fireEvent.change(screen.getByLabelText('Branch'), { target: { value: 'development' } });
  await waitFor(() => expect(screen.getByRole('dialog', { name: 'Choose installation folder' }).textContent).toContain('LuxrajKayal/Luxraj-Blog · development'));
  fireEvent.click(await screen.findByRole('button', { name: 'Open folder native' }));
  const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Select folder' });
  await waitFor(() => expect(confirm.disabled).toBe(false));
  fireEvent.click(confirm);
  expect(await screen.findByRole('heading', { name: 'Article tools' })).toBeTruthy();
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    action: 'native_publish', parent: 'native', installation: { repositoryId: 43, branch: 'development' }, description: '',
    files: [expect.objectContaining({ name: 'Article.HTML' })],
  }), undefined);
  expect(JSON.parse(localStorage.getItem(preferenceKey('test-user', 'installation'))!)).toEqual({ scope: { repositoryId: 43, branch: 'development' }, path: 'native' });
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
  const frame = await screen.findByTitle('Writer');
  await waitFor(() => expect(bridge.receive).toBeDefined());
  fireEvent.click(screen.getByRole('button', { name: 'Expand file controls' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Select from Repository' }));
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Save Locally' }).checked).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: 'Save as Draft' }));
  fireEvent.click(screen.getByRole('button', { name: 'Collapse file controls' }));
  expect(screen.getByTitle('Writer')).toBe(frame);
  bridge.receive!({ type: 'download', output: { name: 'report.txt', data: new Blob(['result'], { type: 'text/plain' }) } });
  expect(await screen.findByText('report.txt')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Save Drafts' }));
  expect(await screen.findByText('1 draft saved.')).toBeTruthy();
  expect(request.mock.calls.some(([call]) => call.action === 'native_member_save' && call.file.mime === 'text/plain')).toBe(true);
  bridge.receive!({ type: 'native-pick', id: 1, multiple: false, accept: '' });
  const picker = await screen.findByRole('dialog', { name: 'Open repository file' });
  fireEvent.click(within(picker).getByRole('button', { name: 'Browse drafts' }));
  expect(await screen.findByRole('radio', { name: 'existing.txt' })).toBeTruthy();
  apps = [];
  fireEvent.focus(window);
  expect(await screen.findByText('No native applications are assigned.')).toBeTruthy();
  expect(screen.queryByTitle('Writer')).toBeNull();
  expect(bridge.close).toHaveBeenCalled();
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
  await screen.findByTitle('Writer');
  await waitFor(() => expect(bridge.receive).toBeDefined());
  fireEvent.click(screen.getByRole('button', { name: 'Expand file controls' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Save as Draft' }));
  bridge.receive!({ type: 'download', output: { name: 'report.txt', data: new Blob(['result'], { type: 'text/plain' }) } });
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


test('package preparation preserves monolithic HTML and resolves separate CSS and JS with execution attributes', () => {
  const encode = (source: string) => encodeBytes(new TextEncoder().encode(source));
  const source = '<!doctype html><html><head><link rel="stylesheet" href="./style.css"><script src="app.js" defer></script></head><body><button onclick="go()">Run</button></body></html>';
  const entry = { ...asset, contents: encode(source) };
  expect(prepareAppDocument({ app: installed, files: [entry] })).toBe(source);
  const css = { name: 'style.css', kind: 'css' as const, mime: 'text/css', blob: '', contents: encode('button { color: red; }') };
  const js = { name: 'app.js', kind: 'js' as const, mime: 'text/javascript', blob: '', contents: encode('function go(){ document.body.dataset.ok="yes"; }') };
  const prepared = prepareAppDocument({ app: installed, files: [entry, css, js] });
  expect(prepared).toContain('href="data:text/css;charset=utf-8;base64,' + css.contents + '"');
  expect(prepared).toContain('src="data:text/javascript;charset=utf-8;base64,' + js.contents + '" defer');
  expect(prepared).toContain('onclick="go()"');
});


test('routes local output through parent-origin Blob URLs without creating drafts or changing the frame', async () => {
  open('/app-engine/run/writer');
  const frame = await screen.findByTitle('Writer');
  await waitFor(() => expect(bridge.receive).toBeDefined());
  const urls = vi.fn((_blob: Blob) => 'blob:https://cms.luxraj.com/' + crypto.randomUUID());
  const revokeUrl = vi.fn();
  const downloads: { name: string; url: string; connected: boolean; parentDocument: boolean }[] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, url: this.href, connected: this.isConnected, parentDocument: this.ownerDocument === document });
  });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = urls;
    static revokeObjectURL = revokeUrl;
  });
  try {
    const blobs = [new Blob(['alpha'], { type: 'text/plain' }), new Blob([new Uint8Array([0, 128, 255])], { type: 'application/octet-stream' }),
      new Blob(['{"ok":true}'], { type: 'application/json' }), new Blob(['a,b'], { type: 'text/csv' }), new Blob(['omega'], { type: 'text/plain' })];
    act(() => blobs.forEach((blob, i) => bridge.receive!({ type: 'local-download', output: { name: 'file-' + i + '.txt', data: blob } })));
    expect(urls.mock.calls.map(([blob]) => blob)).toEqual(blobs);
    expect(downloads.map(item => item.name)).toEqual(['file-0.txt', 'file-1.txt', 'file-2.txt', 'file-3.txt', 'file-4.txt']);
    expect(downloads.every(item => item.connected && item.parentDocument && item.url.startsWith('blob:https://cms.luxraj.com/'))).toBe(true);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revokeUrl).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Generated outputs' })).toBeNull();
    expect(workspace).not.toHaveBeenCalled();
    expect(request.mock.calls.some(([body]) => body.action === 'native_member_save')).toBe(false);
    act(() => bridge.receive!({ type: 'local-download', output: { name: '../unsafe.txt', data: blobs[0] } }));
    expect(screen.getByRole('alert').textContent).toContain('valid filename');
    expect(click).toHaveBeenCalledTimes(5);
    fireEvent.click(screen.getByRole('button', { name: 'Expand file controls' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Save as Draft' }));
    act(() => bridge.receive!({ type: 'local-download', output: { name: 'stale.txt', data: blobs[0] } }));
    expect(click).toHaveBeenCalledTimes(5);
    act(() => bridge.receive!({ type: 'download', output: { name: 'draft.txt', data: blobs[0] } }));
    expect(await screen.findByText('draft.txt')).toBeTruthy();
    expect(click).toHaveBeenCalledTimes(5);
    expect(screen.getByTitle('Writer')).toBe(frame);
  } finally {
    vi.unstubAllGlobals();
  }
});


test('assigns one repository folder to all pending drafts and preserves saved files and individual overrides', async () => {
  workspace.mockImplementation(async ({ action, path }: { action: string; path?: string[] }) => {
    if (action === 'load') return { selection: { repositoryId: repo.id, branch: 'main' } };
    if (action === 'file_manager_tree') return { commit: installed.revision, entries: [] };
    if (action === 'file_inspect') return { original: null, commit: installed.revision };
    if (action === 'file_save') return { draft: { path: path?.join('/') } };
    throw new Error(action);
  });
  open('/app-engine/run/writer');
  await screen.findByTitle('Writer');
  await waitFor(() => expect(bridge.receive).toBeDefined());
  fireEvent.click(screen.getByRole('button', { name: 'Expand file controls' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Save as Draft' }));
  const generate = (names: string[]) => act(() => names.forEach(name => bridge.receive!({
    type: 'download', output: { name, data: new Blob(['result'], { type: 'text/plain' }) },
  })));
  generate(['first.txt', 'second.txt']);
  fireEvent.click(await screen.findByRole('button', { name: 'Choose destination for all' }));
  await screen.findByRole('dialog', { name: 'Choose destination for all outputs' });
  fireEvent.click(await screen.findByRole('button', { name: 'Open folder native' }));
  const selectFolder = screen.getByRole<HTMLButtonElement>('button', { name: 'Select folder' });
  await waitFor(() => expect(selectFolder.disabled).toBe(false));
  fireEvent.click(selectFolder);
  expect(screen.getByRole('button', { name: 'native/first.txt' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'native/second.txt' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'native/second.txt' }));
  await screen.findByRole('dialog', { name: 'Choose draft destination' });
  const confirm = await screen.findByRole<HTMLButtonElement>('button', { name: 'Use destination' });
  await waitFor(() => expect(confirm.disabled).toBe(false));
  fireEvent.change(screen.getByRole('textbox', { name: 'File name' }), { target: { value: 'renamed.txt' } });
  await waitFor(() => expect(confirm.disabled).toBe(false));
  fireEvent.click(confirm);
  expect(screen.getByRole('button', { name: 'native/renamed.txt' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Save Drafts' }));
  expect(await screen.findByText('2 drafts saved.')).toBeTruthy();
  expect(workspace.mock.calls.filter(([body]) => body.action === 'file_save').map(([body]) => body.path)).toEqual([
    ['native', 'first.txt'], ['native', 'renamed.txt'],
  ]);
  generate(['third.txt', 'fourth.txt']);
  fireEvent.click(await screen.findByRole('button', { name: 'Choose destination for all' }));
  await screen.findByRole('dialog', { name: 'Choose destination for all outputs' });
  await waitFor(() => expect(screen.getByRole('dialog', { name: 'Choose destination for all outputs' }).textContent).toContain('LuxrajKayal/Luxraj-CMS · main'));
  fireEvent.click(screen.getByRole('button', { name: 'Root' }));
  const root = screen.getByRole<HTMLButtonElement>('button', { name: 'Select folder' });
  await waitFor(() => expect(root.disabled).toBe(false));
  fireEvent.click(root);
  expect(screen.getByRole('button', { name: 'third.txt' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'fourth.txt' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Save Drafts' }));
  await waitFor(() => expect(workspace.mock.calls.filter(([body]) => body.action === 'file_save').length).toBe(4));
  expect(workspace.mock.calls.filter(([body]) => body.action === 'file_save').map(([body]) => body.path)).toEqual([
    ['native', 'first.txt'], ['native', 'renamed.txt'], ['third.txt'], ['fourth.txt'],
  ]);
});

test('protects even a clean running session, offers the exact new-tab route, cancels, and permits explicit departure', async () => {
  render(<MemoryRouter initialEntries={['/app-engine/run/writer']}><Link to="/source-control?scope=all">Source Control</Link><Routes>
    <Route path="/app-engine/*" element={<AppEngine />} />
    <Route path="/source-control" element={<h1>Source Control page</h1>} />
  </Routes></MemoryRouter>);
  const frame = await screen.findByTitle('Writer');
  await waitFor(() => expect(bridge.receive).toBeDefined());
  const source = screen.getByRole('link', { name: 'Source Control' });
  fireEvent.click(source);
  const gate = await screen.findByRole('dialog', { name: 'Application session active' });
  const newTab = within(gate).getByRole('link', { name: 'Open in New Tab' }) as HTMLAnchorElement;
  expect(newTab.href).toBe(source.getAttribute('href')?.startsWith('http') ? source.getAttribute('href') : new URL(source.getAttribute('href')!, window.location.href).href);
  expect(newTab.target).toBe('_blank');
  expect(newTab.rel).toContain('noopener');
  fireEvent.click(within(gate).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog', { name: 'Application session active' })).toBeNull();
  expect(screen.getByTitle('Writer')).toBe(frame);
  expect(bridge.close).not.toHaveBeenCalled();
  fireEvent.click(source);
  const again = await screen.findByRole('dialog', { name: 'Application session active' });
  const openNew = within(again).getByRole('link', { name: 'Open in New Tab' });
  // Prevent jsdom navigation without changing the real browser's native new-tab action.
  openNew.addEventListener('click', event => event.preventDefault(), { once: true });
  fireEvent.click(openNew);
  expect(screen.queryByRole('dialog', { name: 'Application session active' })).toBeNull();
  expect(screen.getByTitle('Writer')).toBe(frame);
  expect(bridge.close).not.toHaveBeenCalled();
  fireEvent.click(source);
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'Application session active' })).getByRole('button', { name: 'End Session and Continue' }));
  expect(await screen.findByRole('heading', { name: 'Source Control page' })).toBeTruthy();
  expect(screen.queryByTitle('Writer')).toBeNull();
  expect(bridge.close).toHaveBeenCalled();
});
