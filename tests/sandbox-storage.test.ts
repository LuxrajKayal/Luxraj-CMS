import { afterEach, expect, test } from 'vitest';
import { applyStorage, readStorage, storageKey, validEntries, validMutation, type StorageScope } from '../src/features/website-controls/sandbox-storage';
const scope: StorageScope = ['user', 'app-engine', 'app'];
afterEach(() => localStorage.clear());
test('storage namespaces isolate users, applications and execution modules', () => {
  localStorage.setItem(storageKey(scope), JSON.stringify([['theme', 'dark']]));
  expect(readStorage(scope).entries).toEqual([['theme', 'dark']]);
  expect(readStorage(['user', 'website-controls', 'app']).entries).toEqual([]);
  expect(readStorage(['other', 'app-engine', 'app']).entries).toEqual([]);
  expect(readStorage(['user', 'app-engine', 'other']).entries).toEqual([]);
  expect(() => storageKey(['', 'app-engine', 'app'])).toThrow();
});
test('mutations preserve insertion order and safely store arbitrary string keys', () => {
  let state = applyStorage([], { id: 1, operation: 'set', key: '__proto__', value: 'safe' });
  state = applyStorage(state, { id: 2, operation: 'set', key: 'theme', value: 'dark' });
  state = applyStorage(state, { id: 3, operation: 'set', key: '__proto__', value: 'updated' });
  expect(state).toEqual([['__proto__', 'updated'], ['theme', 'dark']]);
  expect(applyStorage(state, { id: 4, operation: 'remove', key: '__proto__' })).toEqual([['theme', 'dark']]);
  expect(applyStorage(state, { id: 5, operation: 'clear' })).toEqual([]);
});
test('invalid payloads and quota errors cannot corrupt saved storage', () => {
  expect(validMutation({id: 1, operation: 'set', key: 'x', value: 42})).toBe(false);
  expect(validMutation({id: 1, operation: 'set', key: 'x', value: 'y'})).toBe(true);
  expect(validEntries([['a','1'],['a','2']])).toBe(false);
  expect(() => applyStorage([], {id: 1, operation: 'set', key: 'x', value: 'a'.repeat(1024*1024)})).toThrow('quota');
  localStorage.setItem(storageKey(scope), '{invalid');
  expect(readStorage(scope).error).toBeTruthy();
});
