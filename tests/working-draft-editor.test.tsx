import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { DraftFile, DraftFilesystemRequest } from '../supabase/functions/_shared/draft-filesystem';
import { EditBuffers } from '../src/features/workspace/EditBuffers';
import { RepositoryWorkingEditor } from '../src/features/workspace/WorkingDraftEditor';

const mocks = vi.hoisted(() => ({ drafts: vi.fn(), github: vi.fn() }));
vi.mock('../src/core/auth/AuthProvider', () => ({ useAuth: () => ({ session: null }) }));
vi.mock('../src/features/workspace/api', () => ({
  workspaceRequest: mocks.github, workspaceError: (error: Error) => error.message,
}));
vi.mock('../src/features/workspace/MonacoViews', () => ({
  MonacoSource: ({ source, readOnly, onChange }: { source: string; readOnly: boolean; onChange(value: string): void }) =>
    <textarea aria-label="Monaco source" value={source} readOnly={readOnly} onChange={event => onChange(event.target.value)} />,
  MonacoDiff: ({ original, proposed }: { original: string; proposed: string }) => <pre>{original + ' → ' + proposed}</pre>,
}));
vi.mock('../src/features/workspace/draftFiles', () => ({
  draftRequest: mocks.drafts, draftFilesEvent: 'luxraj:draft-files', downloadDraft: vi.fn(), importDraft: vi.fn(),
  packDraft: (bytes: Uint8Array) => Promise.resolve({
    contents: Buffer.from(bytes).toString('base64'), size: bytes.length, mime: 'text/plain', sha256: 'fixture',
  }),
}));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function draft(text: string, generation: string): DraftFile {
  return { entry: { id: 'stable-file', name: 'file.html', parentId: null, generation, legacy: null,
    kind: 'file', updatedAt: '', size: text.length },
  file: { contents: btoa(text), size: text.length, mime: 'text/plain', sha256: generation }, editToken: generation };
}

test('a GitHub source becomes an independent working copy, with advisory comparison and its original edit baseline', async () => {
  let origin = draft('repository', 'first');
  mocks.github.mockResolvedValue({ source: 'repository' });
  mocks.drafts.mockImplementation((request: DraftFilesystemRequest) => {
    switch (request.action) {
      case 'fs_list': return Promise.resolve({ entries: [], ancestors: [] });
      case 'fs_create':
        origin = draft(atob(request.file.contents), 'copy');
        return Promise.resolve(origin);
      case 'fs_read': return Promise.resolve(origin);
      case 'fs_stat': return Promise.resolve({ entry: origin.entry });
      case 'fs_save':
        expect(request.id).toBe('stable-file');
        expect('baseline' in request && atob(request.baseline.contents)).toBe('working copy');
        expect('editToken' in request && request.editToken).toBe('copy');
        origin = draft(atob(request.file.contents), 'saved');
        return Promise.resolve(origin);
      default: throw new Error(request.action);
    }
  });
  render(<MemoryRouter><EditBuffers><RepositoryWorkingEditor repositoryId={22} branch="fixture"
    path={['file.html']} commit={'a'.repeat(40)} onClose={() => {}} /></EditBuffers></MemoryRouter>);
  const editor = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Monaco source' });
  fireEvent.click(screen.getByRole('button', { name: 'Enable editing' }));
  fireEvent.change(editor, { target: { value: 'working copy' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Use this folder' }));
  await screen.findByText('Draft Origin');
  const copy = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Monaco source' });
  fireEvent.change(copy, { target: { value: 'my unpublished edit' } });
  origin = draft('their save', 'external');
  fireEvent(window, new Event('focus'));
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect Changes' }));
  expect(await screen.findByText('working copy → their save')).toBeTruthy();
  expect(copy.value).toBe('my unpublished edit');
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  await screen.findByText('Draft saved');
  expect(mocks.github.mock.calls.map(([body]) => body.action)).toEqual(['file']);
  expect(mocks.drafts.mock.calls.map(([body]) => body.action)).not.toContain('fs_stage');
});
