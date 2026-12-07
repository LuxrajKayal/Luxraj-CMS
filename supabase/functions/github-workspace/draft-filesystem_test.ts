import { encodeBytes, sha256 } from '../_shared/file-bytes.ts';
import { checkedDraftBytes } from './draft-filesystem.ts';
import { createWorkspaceHandler, type Dependencies } from './handler.ts';
import { WorkspaceError } from './git.ts';
import { draftText, draftTextBytes } from '../_shared/draft-text.ts';
import { mergeDraftText } from './draft-merge.ts';

Deno.test('independent filesystem actions require Super Admin and never open GitHub', async () => {
  const deps: Dependencies = {
    origin: 'https://cms.example',
    authenticate: token => Promise.resolve(token || null),
    isAdmin: user => Promise.resolve(user === 'owner'),
    openGit: () => { throw new Error('Draft filesystem must be available without GitHub'); },
    getPreference: () => { throw new Error('Draft filesystem must not need a repository preference'); },
    savePreference: () => Promise.resolve(),
    filesystem: input => Promise.resolve({ entries: [], ancestors: [], directory: input.directory }),
  };
  const handle = createWorkspaceHandler(deps);
  function request(token?: string) {
    return handle(new Request(deps.origin, {
      method: 'POST',
      body: JSON.stringify({ action: 'fs_list', directory: null }),
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    }));
  }
  for (const [token, status] of [[undefined, 401], ['member', 403], ['owner', 200]] as const) {
    const result = await request(token);
    if (result.status !== status) throw new Error('Unexpected response ' + result.status);
    if (status === 200 && JSON.stringify(await result.json()) !== '{"entries":[],"ancestors":[],"directory":null}') {
      throw new Error('Expected an independent root directory');
    }
  }
});

Deno.test('line merge gives overlapping changes to the latest saver and keeps adjacent and shifted changes', () => {
  const examples = [
    ['a\nb\nc\n', 'other-a\nb\nother-c\n', 'mine-a\nmine-b\nc\n', 'mine-a\nmine-b\nother-c\n'],
    ['a\nb\nc\n', 'other-a\nother-b\nc\n', 'a\nmine-b\nc\n', 'other-a\nmine-b\nc\n'],
    ['one\r\nsame\r\ntwo\r\nsame\r\nthree', 'new\r\none\r\nsame\r\ntwo\r\nsame\r\nthree',
      'one\r\nsame\r\nTWO\r\nthree', 'new\r\none\r\nsame\r\nTWO\r\nthree'],
    ['a\nb', 'a\nother-b', 'a\nb\nc', 'a\nother-b\nc'],
    ['a\nb\n', 'a\nother\nb\n', 'a\nmine\nb\n', 'a\nmine\nb\n'],
    ['a\nb\nc\n', 'a\nc\n', 'a\nb\nC\n', 'a\nC\n'],
    ['a\r\nb\r\n', 'a\r\nB\r\n', 'a\nb\n', 'a\nB\n'],
  ];
  for (const encoding of ['utf-8', 'utf-16le', 'utf-16be'] as const) {
    for (const [base, current, edited, expected] of examples) {
      const bytes = (source: string) => draftTextBytes(source, { source, encoding, bom: true });
      const result = draftText(mergeDraftText(bytes(base), bytes(current), bytes(edited)));
      if (result?.source !== expected || !result.bom || result.encoding !== encoding) {
        throw new Error('Incorrect merge: ' + JSON.stringify({ result, expected, encoding }));
      }
    }
  }
});

Deno.test('filesystem byte validation checks size and digest and accepts empty files', async () => {
  const bytes = new Uint8Array();
  const file = { contents: encodeBytes(bytes), size: 0, sha256: await sha256(bytes), mime: 'text/plain' };
  await checkedDraftBytes(file);
  for (const payload of [{ ...file, size: 1 }, { ...file, sha256: '0'.repeat(64) }]) {
    let rejected = false;
    try { await checkedDraftBytes(payload); } catch (error) { rejected = error instanceof WorkspaceError; }
    if (!rejected) throw new Error('Invalid file accepted');
  }
});
