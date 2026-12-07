import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { DraftCommitControls, RepositoryExplorerPage } from '../src/features/workspace/DraftCommit';
import type { DraftFilesystemRequest } from '../supabase/functions/_shared/draft-filesystem';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/features/workspace/draftFiles', () => ({ draftRequest: request, draftFilesEvent: 'fixture-drafts' }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  request.mockReset();
  sessionStorage.clear();
});

test('Commit opens the repository picker after staging and still requires review and confirmation', async () => {
  const files = [{ path: 'site/nested/page.html', revision: 'stage-revision', entryId: 'identity', size: 5 }];
  const sha = 'a'.repeat(40);
  const replace = vi.fn();
  const tab = { sessionStorage, opener: window, location: { replace } };
  const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
  request.mockImplementation((body: DraftFilesystemRequest) => {
    switch (body.action) {
      case 'fs_publish_repositories':
        return Promise.resolve({ repositories: [{ id: 1, name: 'fixture/site', defaultBranch: 'test', private: true }] });
      case 'fs_publish_branches':
        return Promise.resolve({ branches: ['test'] });
      case 'fs_publish_tree':
        return Promise.resolve({ commit: sha, entries: body.directory.length ? [] : [{ name: 'website', kind: 'folder' }] });
      case 'fs_publish_review':
        expect(body.directory).toEqual(['website', 'new', 'folder']);
        expect(body.revisions).toEqual(['stage-revision']);
        return Promise.resolve({ id: 'review', message: body.message, repository: 'fixture/site', branch: 'test', head: sha,
          files: [{ ...files[0], path: 'website/new/folder/site/nested/page.html', file: { originalBlob: null, size: 5 } }] });
      case 'fs_publish_confirm':
        return Promise.resolve({ sha, retained: 0, fileCount: 1, cleanupPending: false, url: 'https://example.com/commit' });
      default:
        throw new Error(body.action);
    }
  });
  const start = render(<MemoryRouter><DraftCommitControls files={files} /></MemoryRouter>);
  fireEvent.change(screen.getByRole('textbox', { name: 'Commit message' }), { target: { value: 'Publish site' } });
  expect(request).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Commit' }));
  expect(open).toHaveBeenCalledWith('about:blank', '_blank');
  expect(replace.mock.calls[0][0]).toMatch(/source-control\/commit$/);
  expect(tab.opener).toBeNull();
  start.unmount();
  render(<MemoryRouter><RepositoryExplorerPage /></MemoryRouter>);
  await screen.findByRole('option', { name: 'fixture/site' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Repository' }), { target: { value: '1' } });
  await screen.findByRole('option', { name: 'test' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Branch' }), { target: { value: 'test' } });
  fireEvent.click(await screen.findByRole('button', { name: 'website' }));
  fireEvent.change(await screen.findByRole('textbox', { name: 'New subfolder path (optional)' }), { target: { value: 'new/folder' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review commit' }));
  const review = await screen.findByRole('dialog', { name: 'Confirm GitHub commit' });
  expect(within(review).getByText('website/new/folder/site/nested/page.html')).toBeTruthy();
  expect(request.mock.calls.map(([body]) => body.action)).not.toContain('fs_publish_confirm');
  fireEvent.click(within(review).getByRole('button', { name: 'Confirm commit' }));
  await screen.findByRole('link', { name: sha.slice(0, 12) });
  expect(request).toHaveBeenCalledWith({ action: 'fs_publish_confirm', branch: 'test', repositoryId: 1, reviewId: 'review' });
});
