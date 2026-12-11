import { storageKey, type StorageScope } from './sandbox-storage';

type Wire = Record<string, any>;
type Codec = { encode(value: unknown): unknown; decode(value: unknown): unknown };
const keepalive = '__luxraj_sandbox_transaction__';
const prefixFor = (scope: StorageScope) => storageKey(scope) + ':idb:';
const maxDatabases = 32;
const maxTransactions = 32;
const maxQueue = 512;
const requestMethods = new Set(['get', 'getKey', 'getAll', 'getAllKeys', 'count', 'put', 'add', 'delete', 'clear', 'openCursor', 'openKeyCursor']);
const queryMethods = new Set(['get', 'getKey', 'getAll', 'getAllKeys', 'count', 'delete', 'openCursor', 'openKeyCursor']);
const validId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const validName = (v: unknown): v is string => typeof v === 'string' && v.length <= 256 && v !== keepalive;
const fail = (message: string, name = 'InvalidStateError') => new DOMException(message, name);
function errorData(error: unknown) {
  return { name: error instanceof Error || error instanceof DOMException ? error.name : 'UnknownError',
    message: error instanceof Error || error instanceof DOMException ? error.message : String(error) };
}
function schema(db: IDBDatabase, tx?: IDBTransaction) {
  const names = Array.from(db.objectStoreNames).filter(name => name !== keepalive);
  if (!names.length) return [];
  const read = tx ?? db.transaction(names, 'readonly');
  return names.map(name => {
    const store = read.objectStore(name);
    return { name, keyPath: store.keyPath, autoIncrement: store.autoIncrement,
      indexes: Array.from(store.indexNames).map(indexName => {
        const index = store.index(indexName);
        return { name: index.name, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry };
      }) };
  });
}
type Held = {
  tx: IDBTransaction; db: IDBDatabase; upgrade: boolean; id: string;
  queue: (() => void)[]; finish: boolean; started: number;
  cursors: Map<number, IDBCursor>;
};
function decodeRange(value: any) {
  if (!value || typeof value !== 'object' || value.__luxrajKeyRange !== true) return value;
  if (value.lower !== undefined && value.upper !== undefined) return IDBKeyRange.bound(value.lower, value.upper, !!value.lowerOpen, !!value.upperOpen);
  if (value.lower !== undefined) return IDBKeyRange.lowerBound(value.lower, !!value.lowerOpen);
  if (value.upper !== undefined) return IDBKeyRange.upperBound(value.upper, !!value.upperOpen);
  throw fail('Invalid key range.', 'DataError');
}

export function openSandboxIndexedDB(scope: StorageScope, send: (data: unknown) => void, codec: Codec = {
  encode: value => value, decode: value => value,
}) {
  const prefix = prefixFor(scope);
  const databases = new Map<number, IDBDatabase>();
  const transactions = new Map<string, Held>();
  let closed = false;
  let opening = 0;
  const reply = (event: string, data: Wire = {}) => { if (!closed) send({ type: 'sandbox-idb-result', event, ...data }); };
  const error = (id: unknown, cause: unknown) => reply('error', { id, error: errorData(cause) });
  const database = (id: unknown) => {
    const db = validId(id) ? databases.get(id) : undefined;
    if (!db) throw fail('Database connection is closed.');
    return db;
  };
  function hold(tx: IDBTransaction, db: IDBDatabase, id: string, upgrade: boolean) {
    if (transactions.size >= maxTransactions || transactions.has(id)) {
      tx.abort(); throw fail('Transaction limit exceeded.', 'QuotaExceededError');
    }
    const state: Held = { tx, db, id, upgrade, queue: [], finish: false, started: Date.now(), cursors: new Map() };
    transactions.set(id, state);
    tx.addEventListener('complete', () => { transactions.delete(id); reply('tx-complete', { tx: id }); });
    tx.addEventListener('abort', () => {
      transactions.delete(id); reply('tx-abort', { tx: id, error: errorData(tx.error ?? fail('Transaction aborted.', 'AbortError')) });
    });
    const pump = () => {
      try {
        if (closed || Date.now() - state.started > 30_000) { tx.abort(); return; }
        const tasks = state.queue.splice(0);
        for (const task of tasks) task();
        if (!state.finish) {
          // A native request keeps the real transaction active between MessagePort tasks.
          const request = tx.objectStore(keepalive).get(0);
          request.onsuccess = pump;
        }
      } catch {
        try { tx.abort(); } catch { /* transaction already closed */ }
      }
    };
    pump();
    return state;
  }
  function transaction(id: unknown) {
    const state = typeof id === 'string' ? transactions.get(id) : undefined;
    if (!state || state.finish) throw fail('Transaction is inactive.', 'TransactionInactiveError');
    return state;
  }
  function enqueue(state: Held, work: () => void) {
    if (state.queue.length >= maxQueue) throw fail('Transaction request limit exceeded.', 'QuotaExceededError');
    state.queue.push(work);
  }
  function observe(state: Held, id: number, request: IDBRequest) {
    request.onsuccess = () => {
      try {
        const value = request.result;
        if (value instanceof IDBCursor) {
          state.cursors.set(id, value);
          reply('success', { id, cursor: { direction: value.direction, key: value.key, primaryKey: value.primaryKey,
            withValue: value instanceof IDBCursorWithValue,
            value: value instanceof IDBCursorWithValue ? codec.encode(value.value) : undefined } });
        } else {
          state.cursors.delete(id);
          reply('success', { id, value: codec.encode(value) });
        }
      } catch (cause) { error(id, cause); }
    };
    request.onerror = event => {
      // The frame decides whether a request error is canceled, as native IndexedDB permits.
      event.preventDefault();
      error(id, request.error ?? fail('IndexedDB request failed.', 'UnknownError'));
    };
  }
  function command(data: Wire) {
    if (!validId(data.id) && ['open','delete','databases','request','cursor'].includes(data.action)) return;
    if (data.action === 'open' || data.action === 'delete') {
      if (!validName(data.name)) throw fail('Invalid database name.', 'TypeError');
      if (opening >= 8 || databases.size >= maxDatabases) throw fail('Database connection limit exceeded.', 'QuotaExceededError');
      if (data.action === 'open' && data.version !== undefined &&
          (!Number.isSafeInteger(data.version) || data.version < 1)) throw fail('Invalid database version.', 'TypeError');
      const id = data.id as number;
      const name = prefix + data.name;
      opening++;
      void (async () => {
        try {
          if (data.action === 'open' && typeof indexedDB.databases === 'function') {
            const list = await indexedDB.databases();
            if (!list.some(db => db.name === name) && list.filter(db => db.name?.startsWith(prefix)).length >= maxDatabases) {
              throw fail('Application database limit exceeded.', 'QuotaExceededError');
            }
          }
          if (closed) { opening--; return; }
          const req = data.action === 'open' ? indexedDB.open(name, data.version) : indexedDB.deleteDatabase(name);
          req.onblocked = event => reply('blocked', { id, oldVersion: event.oldVersion, newVersion: event.newVersion });
          req.onerror = () => { opening--; error(id, req.error ?? fail('Database request failed.', 'UnknownError')); };
          req.onupgradeneeded = event => {
            const db = req.result as IDBDatabase;
            const tx = req.transaction!;
            if (closed) { tx.abort(); return; }
            try {
              if (!db.objectStoreNames.contains(keepalive)) db.createObjectStore(keepalive);
              databases.set(id, db);
              const txId = 'u' + id;
              hold(tx, db, txId, true);
              reply('upgrade', { id, tx: txId, name: data.name, version: db.version,
                oldVersion: event.oldVersion, newVersion: event.newVersion, schema: schema(db, tx) });
            } catch (cause) { try { tx.abort(); } catch { /* closed */ } error(id, cause); }
          };
          req.onsuccess = () => {
            opening--;
            if (data.action === 'delete') { reply('deleted', { id }); return; }
            const db = req.result as IDBDatabase;
            if (closed) { db.close(); return; }
            databases.set(id, db);
            db.onversionchange = event => reply('versionchange', { db: id, oldVersion: event.oldVersion, newVersion: event.newVersion });
            reply('opened', { id, name: data.name, version: db.version, schema: schema(db) });
          };
        } catch (cause) { opening--; error(id, cause); }
      })();
      return;
    }
    if (data.action === 'databases') {
      if (typeof indexedDB.databases !== 'function') { error(data.id, fail('Database enumeration unavailable.', 'NotSupportedError')); return; }
      void indexedDB.databases().then(list => reply('databases', { id: data.id,
        value: list.filter(db => db.name?.startsWith(prefix)).map(db => ({ name: db.name!.slice(prefix.length), version: db.version })) }),
        cause => error(data.id, cause));
      return;
    }
    if (data.action === 'close') {
      const db = databases.get(data.db);
      db?.close(); databases.delete(data.db); return;
    }
    if (data.action === 'transaction') {
      if (typeof data.tx !== 'string' || !/^t[1-9][0-9]{0,15}$/.test(data.tx) ||
          !Array.isArray(data.stores) || !data.stores.length || data.stores.length > 128 || !data.stores.every(validName) ||
          !['readonly','readwrite'].includes(data.mode)) throw fail('Invalid transaction.', 'DataError');
      const db = database(data.db);
      try {
        const tx = db.transaction([...new Set<string>(data.stores), keepalive], data.mode);
        hold(tx, db, data.tx, false);
      } catch (cause) { reply('tx-abort', { tx: data.tx, error: errorData(cause) }); }
      return;
    }
    if (data.action === 'abort' || data.action === 'finish') {
      const state = transactions.get(data.tx);
      if (!state) return;
      if (data.action === 'abort') { try { state.tx.abort(); } catch { /* closed */ } }
      else state.finish = true;
      return;
    }
    const state = transaction(data.tx);
    if (data.action === 'schema') {
      if (!state.upgrade || !validName(data.store)) throw fail('Schema changes require an upgrade transaction.');
      enqueue(state, () => {
        if (data.operation === 'createStore') state.db.createObjectStore(data.store, data.options);
        else if (data.operation === 'deleteStore') state.db.deleteObjectStore(data.store);
        else if (data.operation === 'createIndex' && validName(data.index)) {
          state.tx.objectStore(data.store).createIndex(data.index, data.keyPath, data.options);
        } else if (data.operation === 'deleteIndex' && validName(data.index)) state.tx.objectStore(data.store).deleteIndex(data.index);
        else throw fail('Unsupported schema operation.', 'NotSupportedError');
      });
      return;
    }
    if (data.action === 'cursor') {
      const cursor = state.cursors.get(data.cursor);
      if (!cursor || !Array.isArray(data.args) || data.args.length > 2 ||
          !['continue','continuePrimaryKey','advance','update','delete'].includes(data.operation)) throw fail('Invalid cursor operation.');
      enqueue(state, () => {
        try {
          const args = data.operation === 'update' ? [codec.decode(data.args[0])] : data.args;
          const result = Reflect.apply((cursor as any)[data.operation], cursor, args);
          if (data.operation === 'update' || data.operation === 'delete') observe(state, data.id, result as IDBRequest);
        } catch (cause) { error(data.id, cause); }
      });
      return;
    }
    if (data.action !== 'request' || !validName(data.store) || !requestMethods.has(data.operation) ||
        !Array.isArray(data.args) || data.args.length > 3 || (data.index !== undefined && !validName(data.index))) throw fail('Invalid database request.');
    enqueue(state, () => {
      try {
        const store = state.tx.objectStore(data.store);
        const target = data.index === undefined ? store : store.index(data.index);
        if (data.index !== undefined && ['put','add','delete','clear'].includes(data.operation)) throw fail('Index is read-only.');
        const args = [...data.args];
        if (data.operation === 'put' || data.operation === 'add') args[0] = codec.decode(args[0]);
        else if (queryMethods.has(data.operation) && args.length) args[0] = decodeRange(args[0]);
        const request = Reflect.apply((target as any)[data.operation], target, args) as IDBRequest;
        observe(state, data.id, request);
      } catch (cause) { error(data.id, cause); }
    });
  }
  return {
    receive(message: unknown) {
      if (!message || typeof message !== 'object' || (message as Wire).type !== 'sandbox-idb') return false;
      if (!closed) {
        const data = message as Wire;
        try { command(data); }
        catch (cause) {
          if (data.action === 'transaction') reply('tx-abort', { tx: data.tx, error: errorData(cause) });
          else if (data.action === 'schema') {
            const tx = transactions.get(data.tx);
            try { tx?.tx.abort(); } catch { /* closed */ }
          } else error(data.id, cause);
        }
      }
      return true;
    },
    close() {
      closed = true;
      for (const state of transactions.values()) { try { state.tx.abort(); } catch { /* completed */ } }
      for (const db of databases.values()) db.close();
      transactions.clear(); databases.clear();
    },
  };
}

export async function removeSandboxDatabases(scope: StorageScope) {
  if (typeof indexedDB.databases !== 'function') return;
  const prefix = prefixFor(scope);
  const list = await indexedDB.databases();
  await Promise.all(list.filter(db => db.name?.startsWith(prefix)).map(db => new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(db.name!);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close other running instances to clear application databases.'));
  })));
}
