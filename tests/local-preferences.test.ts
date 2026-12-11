import { expect, test } from 'vitest';
import { jsonValue, preferenceId, preferenceKey, type LocalFile, type LocalDirectory } from '../src/features/local-preferences/store';
import { restoreSelection } from '../src/features/local-preferences/local-files';
test('preference keys, JSON values and scopes are validated', () => {
  expect(jsonValue({ theme: 'dark', values: [1, false, null] })).toEqual({ theme: 'dark', values: [1, false, null] });
  for (const value of [undefined, Infinity, new Blob(['x']), new Map(), { bad: undefined }]) expect(() => jsonValue(value)).toThrow();
  expect(() => jsonValue('x'.repeat(1024 * 1024))).toThrow('limit');
  expect(() => preferenceKey('__proto__')).toThrow();
  expect(() => preferenceId(['', 'app-engine', 'a'])).toThrow();
  expect(preferenceId(['u', 'app-engine', 'a'])).not.toBe(preferenceId(['u', 'website-controls', 'a']));
  expect(preferenceId(['u', 'app-engine', 'a'])).not.toBe(preferenceId(['v', 'app-engine', 'a']));
});
test('restores 100 selected files independently and returns fresh file objects', async () => {
  const signal = new AbortController().signal;
  let version = 'original';
  const handles = Array.from({ length: 100 }, (_, i) => ({
    kind: 'file', name: i + '.html',
    queryPermission: async () => i === 42 ? 'denied' : 'granted',
    getFile: async () => new File([version], i + '.html'),
  } as unknown as LocalFile));
  const selection = { kind: 'files' as const, access: 'read' as const, handles };
  const first = await restoreSelection(selection, signal);
  version = 'changed content';
  const next = await restoreSelection(selection, signal);
  expect(first.files).toHaveLength(99);
  expect(next.files).toHaveLength(99);
  expect(next.files[0].file.size).toBeGreaterThan(first.files[0].file.size);
  expect(next.unavailable).toEqual([{ name: '42.html', reason: 'permission_required' }]);
  expect(next.truncated).toBe(false);
});
test('directory reads preserve relative paths, filter extensions and exclude .git', async () => {
  const file = (name: string) => ({ kind: 'file', name, getFile: async () => new File(['test'], name) } as unknown as LocalFile);
  const folder = (name: string, children: (LocalFile | LocalDirectory)[]): LocalDirectory => ({
    kind: 'directory', name, queryPermission: async () => 'granted', async *values() { yield* children; },
  } as unknown as LocalDirectory);
  const handle = folder('root', [folder('site', [file('index.html'), file('style.css')]), folder('.git', [file('secret.html')])]);
  const result = await restoreSelection({ kind: 'directory', access: 'read', handles: [handle] }, new AbortController().signal, true, ['.html']);
  expect(result.files.map(item => item.path)).toEqual(['site/index.html']);
});
