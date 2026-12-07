import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { DraftEntry, DraftFilesystemRequest } from '../supabase/functions/_shared/draft-filesystem';
import { DraftExplorerPage } from '../src/features/workspace/DraftExplorer';

const api = vi.hoisted(() => ({ request: vi.fn(), upload: vi.fn() }));
vi.mock('../src/features/workspace/draftFiles', () => ({
  draftFilesEvent: 'luxraj:draft-files',
  draftRequest: api.request,
  importDraft: api.upload,
  downloadDraft: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const fixture = (id: string, name: string, kind: DraftEntry['kind'], parentId: string | null): DraftEntry => ({
  id, name, parentId, kind, generation: kind === 'file' ? 'gen' : null, legacy: null, updatedAt: '', size: kind === 'file' ? 5 : null,
});

test('navigates an empty nested directory, imports by drop, restores Legacy and confirms recursive deletion', async () => {
  const parent = fixture('parent', 'Projects', 'folder', null);
  const nested = fixture('nested', 'Site', 'folder', parent.id);
  const item = fixture('file', 'page.html', 'file', nested.id);
  const entries = [parent];
  const notify = () => window.dispatchEvent(new Event('luxraj:draft-files'));
  api.request.mockImplementation((request: DraftFilesystemRequest) => {
    switch (request.action) {
      case 'fs_list':
        return Promise.resolve({ entries: entries.filter(entry => entry.parentId === request.directory),
          ancestors: request.directory === 'nested' ? [parent, nested] : request.directory ? [parent] : [] });
      case 'fs_stage_list':
        return Promise.resolve({ files: [] });
      case 'fs_publish_pending':
        return Promise.resolve({ reviews: [] });
      case 'fs_cutover_status':
        return Promise.resolve({ detached: false });
      case 'fs_mkdir':
        entries.push(nested);
        notify();
        return Promise.resolve({ entry: nested });
      case 'fs_restore':
        item.legacy = null;
        notify();
        return Promise.resolve({ entry: item, cleanupPending: false });
      case 'fs_delete_preview':
        return Promise.resolve({ files: 1, folders: 1, token: 'confirmed' });
      case 'fs_delete':
        entries.splice(1);
        notify();
        return Promise.resolve({ files: 1, folders: 1, token: 'confirmed', cleanupPending: false });
      default:
        throw new Error(request.action);
    }
  });
  api.upload.mockImplementation(() => {
    entries.push(item);
    item.legacy = 'older';
    notify();
    return Promise.resolve();
  });
  const open = (route: string) => render(<MemoryRouter initialEntries={[route]}><DraftExplorerPage /></MemoryRouter>);
  const first = open('/source-control/drafts');
  fireEvent.click(await screen.findByRole('button', { name: 'Projects' }));
  fireEvent.click(await screen.findByRole('button', { name: 'New folder' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Folder name' }), { target: { value: 'Site' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create folder' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Site' }));
  const drop = await screen.findByText(/This folder is empty/);
  const file = new File(['hello'], 'page.html', { type: 'text/html' });
  fireEvent.drop(drop, { dataTransfer: { files: [file] } });
  await screen.findByRole('button', { name: 'page.html' });
  expect(api.upload).toHaveBeenCalledWith(file, 'nested');
  fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
  expect(screen.getByRole('button', { name: 'Grid' }).getAttribute('aria-pressed')).toBe('true');
  first.unmount();
  open('/source-control/drafts?folder=nested');
  fireEvent.click(await screen.findByRole('button', { name: 'Restore Legacy of page.html' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm restore' }));
  await screen.findByText('Legacy restored as Origin.');
  fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Site' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  await screen.findByText(/Delete 1 files and 1 folders/);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm deletion' }));
  await screen.findByText('Drafts deleted.');
  expect(api.request).toHaveBeenCalledWith({ action: 'fs_delete', ids: ['nested'], token: 'confirmed' });
});
