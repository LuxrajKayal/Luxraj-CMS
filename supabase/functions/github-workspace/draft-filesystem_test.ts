import { encodeBytes, sha256 } from '../_shared/file-bytes.ts';
import { checkedDraftBytes } from './draft-filesystem.ts';
import { createWorkspaceHandler, type Dependencies } from './handler.ts';
import { WorkspaceError } from './git.ts';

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
