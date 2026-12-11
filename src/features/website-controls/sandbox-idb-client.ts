// Injected into the opaque frame; no imports or parent objects at runtime.
export function installVirtualIndexedDB(send: (data: unknown) => void, codec: { encode(value: unknown): unknown; decode(value: unknown): unknown }) {
  type Wire = Record<string, any>;
  type StoreMeta = { name: string; keyPath: string | string[] | null; autoIncrement: boolean;
    indexes: { name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }[] };
  let sequence = 0;
  const requests = new Map<number, Request>();
  const databases = new Map<number, Database>();
  const transactions = new Map<string, Transaction>();
  const fail = (message: string, name = 'InvalidStateError') => new DOMException(message, name);
  const wireError = (value: Wire | undefined) => fail(String(value?.message ?? 'Database operation failed.'), String(value?.name ?? 'UnknownError'));
  const rpc = (action: string, data: Wire = {}) => send({ type: 'sandbox-idb', action, ...data });
  const reserve = '__luxraj_sandbox_transaction__';
  const nameOf = (value: unknown) => {
    const name = String(value);
    if (name === reserve || name.length > 256) throw fail('Invalid database or object name.', 'DataError');
    return name;
  };
  const nameList = (names: string[]) => {
    const result = [...names].sort();
    Object.defineProperties(result, {
      contains: { value: (name: string) => result.includes(String(name)) },
      item: { value: (index: number) => result[index >>> 0] ?? null },
    });
    return Object.freeze(result);
  };
  const range = (value: unknown) => value instanceof IDBKeyRange ?
    { __luxrajKeyRange: true, lower: value.lower, upper: value.upper, lowerOpen: value.lowerOpen, upperOpen: value.upperOpen } : value;
  let nativeFactory: IDBFactory | undefined;
  try { nativeFactory = window.indexedDB; } catch { /* opaque origin */ }
  function eventProperties(proto: object, names: string[]) {
    const slots = new WeakMap<object, Map<string, EventListener>>();
    for (const name of names) Object.defineProperty(proto, 'on' + name, {
      configurable: true, enumerable: true,
      get(this: EventTarget) { return slots.get(this)?.get(name) ?? null; },
      set(this: EventTarget, value: unknown) {
        let map = slots.get(this);
        if (!map) { map = new Map(); slots.set(this, map); }
        const previous = map.get(name);
        if (previous) this.removeEventListener(name, previous);
        if (typeof value === 'function') { const handler = value as EventListener; map.set(name, handler); this.addEventListener(name, handler); }
        else map.delete(name);
      },
    });
  }
  const versionEvent = (name: string, data: Wire) => {
    if (typeof IDBVersionChangeEvent === 'function') return new IDBVersionChangeEvent(name, {
      oldVersion: data.oldVersion ?? 0, newVersion: data.newVersion ?? null,
    });
    const event = new Event(name);
    Object.defineProperties(event, { oldVersion: { value: data.oldVersion }, newVersion: { value: data.newVersion } });
    return event;
  };
  class Request extends EventTarget {
    readonly id = ++sequence;
    readonly source: Store | Index | Cursor | null;
    transaction: Transaction | null;
    _ready = false;
    _result: any = undefined;
    _error: DOMException | null = null;
    constructor(source: Store | Index | Cursor | null = null, transaction: Transaction | null = null) {
      super(); this.source = source; this.transaction = transaction; requests.set(this.id, this);
    }
    get readyState() { return this._ready ? 'done' : 'pending'; }
    get result() { if (!this._ready) throw fail('Request is pending.'); return this._result; }
    get error() { if (!this._ready) throw fail('Request is pending.'); return this._error; }
    succeed(value: unknown) {
      this._ready = true; this._result = value; this._error = null;
      this.transaction?.response(this.id);
      this.dispatchEvent(new Event('success'));
    }
    reject(error: DOMException) {
      this._ready = true; this._result = undefined; this._error = error;
      this.transaction?.response(this.id);
      const event = new Event('error', { bubbles: true, cancelable: true });
      const uncanceled = this.dispatchEvent(event);
      if (uncanceled && this.transaction && !this.transaction.finished) {
        const txEvent = new Event('error', { bubbles: true, cancelable: true });
        const txUncanceled = this.transaction.dispatchEvent(txEvent);
        const dbUncanceled = this.transaction.db.dispatchEvent(new Event('error', { cancelable: true }));
        if (txUncanceled && dbUncanceled) this.transaction.abortWith(error);
      }
    }
  }
  class OpenRequest extends Request {}
  eventProperties(Request.prototype, ['success', 'error']);
  eventProperties(OpenRequest.prototype, ['upgradeneeded', 'blocked']);
  class Database extends EventTarget {
    readonly id: number;
    readonly name: string;
    version: number;
    private stores = new Map<string, StoreMeta>();
    upgrade: Transaction | null = null;
    closed = false;
    constructor(id: number, name: string, version: number, schema: StoreMeta[]) {
      super(); this.id = id; this.name = name; this.version = version; this.replaceSchema(schema);
    }
    replaceSchema(schema: StoreMeta[]) { this.stores = new Map(schema.map(store => [store.name, store])); }
    get objectStoreNames() { return nameList([...this.stores.keys()]); }
    meta(name: string) {
      const value = this.stores.get(name);
      if (!value) throw fail('Object store does not exist.', 'NotFoundError');
      return value;
    }
    createObjectStore(value: string, options: IDBObjectStoreParameters = {}) {
      const tx = this.upgrade;
      if (!tx || !tx.active) throw fail('An active upgrade is required.');
      const name = nameOf(value);
      if (this.stores.has(name)) throw fail('Object store already exists.', 'ConstraintError');
      const meta: StoreMeta = { name, keyPath: options.keyPath ?? null, autoIncrement: !!options.autoIncrement, indexes: [] };
      this.stores.set(name, meta);
      rpc('schema', { tx: tx.id, operation: 'createStore', store: name, options });
      return new Store(tx, meta);
    }
    deleteObjectStore(value: string) {
      const tx = this.upgrade;
      if (!tx || !tx.active) throw fail('An active upgrade is required.');
      const name = nameOf(value); this.meta(name); this.stores.delete(name);
      rpc('schema', { tx: tx.id, operation: 'deleteStore', store: name });
    }
    transaction(value: string | string[], mode: IDBTransactionMode = 'readonly', _options?: IDBTransactionOptions) {
      if (this.closed || this.upgrade) throw fail('Database connection is not available.');
      if (mode !== 'readonly' && mode !== 'readwrite') throw new TypeError('Invalid transaction mode.');
      const names = typeof value === 'string' ? [value] : Array.from(value, String);
      if (!names.length) throw fail('No object stores selected.', 'InvalidAccessError');
      for (const name of names) this.meta(name);
      const tx = new Transaction('t' + ++sequence, this, names, mode);
      rpc('transaction', { db: this.id, tx: tx.id, stores: names, mode });
      return tx;
    }
    close() { if (this.closed) return; this.closed = true; rpc('close', { db: this.id }); databases.delete(this.id); }
  }
  eventProperties(Database.prototype, ['abort','error','versionchange','close']);
  class Transaction extends EventTarget {
    readonly id: string;
    readonly db: Database;
    readonly mode: IDBTransactionMode;
    private names: string[];
    private pending = new Set<number>();
    private timer: ReturnType<typeof setTimeout> | undefined;
    active = true;
    finished = false;
    ending = false;
    error: DOMException | null = null;
    readonly durability = 'default';
    constructor(id: string, db: Database, names: string[], mode: IDBTransactionMode) {
      super(); this.id = id; this.db = db; this.names = names; this.mode = mode;
      transactions.set(id, this); this.touch();
    }
    get objectStoreNames() { return this.mode === 'versionchange' ? this.db.objectStoreNames : nameList(this.names); }
    touch() {
      if (this.finished || this.ending) return;
      this.active = true; clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.active = false;
        if (!this.pending.size && !this.finished && !this.ending) { this.ending = true; rpc('finish', { tx: this.id }); }
      }, 0);
    }
    requireActive(write = false) {
      if (!this.active || this.finished || this.ending) throw fail('Transaction is inactive.', 'TransactionInactiveError');
      if (write && this.mode === 'readonly') throw fail('Transaction is read-only.', 'ReadOnlyError');
    }
    objectStore(value: string) {
      const name = nameOf(value);
      if (this.finished || this.ending) throw fail('Transaction is inactive.');
      if (this.mode !== 'versionchange' && !this.names.includes(name)) throw fail('Object store not in transaction.', 'NotFoundError');
      return new Store(this, this.db.meta(name));
    }
    request(source: Store | Index | Cursor, message: Wire) {
      const request = new Request(source, this);
      this.pending.add(request.id);
      rpc(message.action, { ...message, id: request.id, tx: this.id });
      return request;
    }
    response(id: number) { this.pending.delete(id); this.touch(); }
    continue(request: Request, cursor: number, operation: string, args: unknown[]) {
      this.requireActive(); request._ready = false; request._result = undefined;
      requests.set(request.id, request); this.pending.add(request.id);
      rpc('cursor', { tx: this.id, id: request.id, cursor, operation, args });
    }
    abortWith(error: DOMException | null) {
      if (this.finished || this.ending) return;
      this.error = error; this.active = false; this.ending = true; clearTimeout(this.timer);
      rpc('abort', { tx: this.id });
    }
    abort() {
      if (this.finished || this.ending) throw fail('Transaction is inactive.');
      this.abortWith(null);
    }
    commit() {
      this.requireActive(); this.active = false; this.ending = true; clearTimeout(this.timer); rpc('finish', { tx: this.id });
    }
    complete(error?: DOMException) {
      this.finished = true; this.active = false; clearTimeout(this.timer); transactions.delete(this.id);
      if (this.db.upgrade === this) this.db.upgrade = null;
      if (error) {
        this.error = this.error ?? error;
        for (const id of this.pending) {
          const request = requests.get(id); requests.delete(id);
          if (request) request.reject(fail('Transaction aborted.', 'AbortError'));
        }
        this.pending.clear(); this.dispatchEvent(new Event('abort', { bubbles: true }));
        this.db.dispatchEvent(new Event('abort'));
      } else this.dispatchEvent(new Event('complete'));
    }
  }
  eventProperties(Transaction.prototype, ['complete','error','abort']);
  class Store {
    readonly transaction: Transaction;
    readonly meta: StoreMeta;
    constructor(tx: Transaction, meta: StoreMeta) { this.transaction = tx; this.meta = meta; }
    get name() { return this.meta.name; }
    get keyPath() { return this.meta.keyPath; }
    get autoIncrement() { return this.meta.autoIncrement; }
    get indexNames() { return nameList(this.meta.indexes.map(index => index.name)); }
    request(operation: string, args: unknown[], write = false) {
      this.transaction.requireActive(write);
      const values = [...args];
      if (operation === 'put' || operation === 'add') values[0] = codec.encode(values[0]);
      else if (values.length) values[0] = range(values[0]);
      return this.transaction.request(this, { action: 'request', store: this.name, operation, args: values });
    }
    get(query: unknown) { return this.request('get', [query]); }
    getKey(query: unknown) { return this.request('getKey', [query]); }
    getAll(...args: unknown[]) { return this.request('getAll', args); }
    getAllKeys(...args: unknown[]) { return this.request('getAllKeys', args); }
    count(...args: unknown[]) { return this.request('count', args); }
    put(value: unknown, ...key: unknown[]) { return this.request('put', [value, ...key], true); }
    add(value: unknown, ...key: unknown[]) { return this.request('add', [value, ...key], true); }
    delete(key: unknown) { return this.request('delete', [key], true); }
    clear() { return this.request('clear', [], true); }
    openCursor(...args: unknown[]) { return this.request('openCursor', args); }
    openKeyCursor(...args: unknown[]) { return this.request('openKeyCursor', args); }
    index(value: string) {
      const name = nameOf(value); const meta = this.meta.indexes.find(index => index.name === name);
      if (!meta) throw fail('Index does not exist.', 'NotFoundError');
      return new Index(this, meta);
    }
    createIndex(value: string, keyPath: string | string[], options: IDBIndexParameters = {}) {
      this.transaction.requireActive(true);
      if (this.transaction.mode !== 'versionchange') throw fail('Upgrade required.');
      const name = nameOf(value);
      if (this.meta.indexes.some(index => index.name === name)) throw fail('Index already exists.', 'ConstraintError');
      const meta = { name, keyPath, unique: !!options.unique, multiEntry: !!options.multiEntry };
      this.meta.indexes.push(meta);
      rpc('schema', { tx: this.transaction.id, operation: 'createIndex', store: this.name, index: name, keyPath, options });
      return new Index(this, meta);
    }
    deleteIndex(value: string) {
      this.transaction.requireActive(true);
      if (this.transaction.mode !== 'versionchange') throw fail('Upgrade required.');
      const name = nameOf(value); this.index(name);
      this.meta.indexes = this.meta.indexes.filter(index => index.name !== name);
      rpc('schema', { tx: this.transaction.id, operation: 'deleteIndex', store: this.name, index: name });
    }
  }
  class Index {
    readonly objectStore: Store;
    readonly meta: StoreMeta['indexes'][number];
    constructor(store: Store, meta: StoreMeta['indexes'][number]) { this.objectStore = store; this.meta = meta; }
    get name() { return this.meta.name; }
    get keyPath() { return this.meta.keyPath; }
    get unique() { return this.meta.unique; }
    get multiEntry() { return this.meta.multiEntry; }
    request(operation: string, args: unknown[]) {
      const tx = this.objectStore.transaction; tx.requireActive();
      const values = [...args]; if (values.length) values[0] = range(values[0]);
      return tx.request(this, { action: 'request', store: this.objectStore.name, index: this.name, operation, args: values });
    }
    get(query: unknown) { return this.request('get', [query]); }
    getKey(query: unknown) { return this.request('getKey', [query]); }
    getAll(...args: unknown[]) { return this.request('getAll', args); }
    getAllKeys(...args: unknown[]) { return this.request('getAllKeys', args); }
    count(...args: unknown[]) { return this.request('count', args); }
    openCursor(...args: unknown[]) { return this.request('openCursor', args); }
    openKeyCursor(...args: unknown[]) { return this.request('openKeyCursor', args); }
  }
  class Cursor {
    readonly request: Request;
    readonly source: Store | Index;
    direction: IDBCursorDirection;
    key: IDBValidKey;
    primaryKey: IDBValidKey;
    constructor(request: Request, data: Wire) {
      this.request = request; this.source = request.source as Store | Index;
      this.direction = data.direction; this.key = data.key; this.primaryKey = data.primaryKey;
    }
    continue(...args: unknown[]) { this.request.transaction!.continue(this.request, this.request.id, 'continue', args); }
    continuePrimaryKey(key: unknown, primaryKey: unknown) { this.request.transaction!.continue(this.request, this.request.id, 'continuePrimaryKey', [key, primaryKey]); }
    advance(count: number) { this.request.transaction!.continue(this.request, this.request.id, 'advance', [count]); }
    update(value: unknown) {
      const tx = this.request.transaction!; tx.requireActive(true);
      return tx.request(this, { action: 'cursor', cursor: this.request.id, operation: 'update', args: [codec.encode(value)] });
    }
    delete() {
      const tx = this.request.transaction!; tx.requireActive(true);
      return tx.request(this, { action: 'cursor', cursor: this.request.id, operation: 'delete', args: [] });
    }
  }
  class CursorWithValue extends Cursor {
    value: unknown;
    constructor(request: Request, data: Wire) { super(request, data); this.value = codec.decode(data.value); }
  }
  const lists = new Map<number, { resolve(value: unknown): void; reject(error: DOMException): void }>();
  class Factory {
    open(value: string, version?: number) {
      const name = nameOf(value);
      if (version !== undefined && (!Number.isSafeInteger(version) || version < 1)) throw new TypeError('Invalid database version.');
      const request = new OpenRequest(); rpc('open', { id: request.id, name, version }); return request;
    }
    deleteDatabase(value: string) {
      const request = new OpenRequest(); rpc('delete', { id: request.id, name: nameOf(value) }); return request;
    }
    databases() {
      const id = ++sequence;
      return new Promise((resolve, reject) => { lists.set(id, { resolve, reject }); rpc('databases', { id }); });
    }
    cmp(first: IDBValidKey, second: IDBValidKey) {
      if (!nativeFactory) throw fail('Key comparison unavailable.', 'NotSupportedError');
      return nativeFactory.cmp(first, second);
    }
  }
  const classes: Record<string, unknown> = {
    IDBFactory: Factory, IDBRequest: Request, IDBOpenDBRequest: OpenRequest, IDBDatabase: Database,
    IDBTransaction: Transaction, IDBObjectStore: Store, IDBIndex: Index, IDBCursor: Cursor, IDBCursorWithValue: CursorWithValue,
  };
  for (const [name, value] of Object.entries(classes)) Object.defineProperty(window, name, { value, configurable: true, writable: true });
  const factory = new Factory();
  Object.defineProperty(window, 'indexedDB', { get: () => factory, configurable: true, enumerable: true });
  return {
    update(data: Wire) {
      if (data.event === 'tx-complete' || data.event === 'tx-abort') {
        transactions.get(data.tx)?.complete(data.event === 'tx-abort' ? wireError(data.error) : undefined); return;
      }
      if (data.event === 'versionchange') {
        databases.get(data.db)?.dispatchEvent(versionEvent('versionchange', data)); return;
      }
      if (lists.has(data.id)) {
        const pending = lists.get(data.id)!; lists.delete(data.id);
        if (data.event === 'error') pending.reject(wireError(data.error)); else pending.resolve(data.value); return;
      }
      const request = requests.get(data.id);
      if (!request) return;
      if (data.event === 'blocked') { request.dispatchEvent(versionEvent('blocked', data)); return; }
      if (data.event === 'upgrade') {
        const db = new Database(data.id, data.name, data.version, data.schema);
        databases.set(data.id, db);
        const tx = new Transaction(data.tx, db, [], 'versionchange');
        db.upgrade = tx; request.transaction = tx; request._ready = true; request._result = db;
        request.dispatchEvent(versionEvent('upgradeneeded', data)); return;
      }
      requests.delete(data.id);
      if (data.event === 'opened') {
        const db = databases.get(data.id) ?? new Database(data.id, data.name, data.version, data.schema);
        db.replaceSchema(data.schema); db.upgrade = null; databases.set(data.id, db);
        request.transaction = null; request.succeed(db); return;
      }
      if (data.event === 'deleted') { request.succeed(undefined); return; }
      if (data.event === 'error') {
        if (request instanceof OpenRequest) { databases.delete(data.id); request.transaction = null; }
        request.reject(wireError(data.error)); return;
      }
      if (data.event === 'success') {
        try {
          const value = data.cursor ? (data.cursor.withValue ? new CursorWithValue(request, data.cursor) : new Cursor(request, data.cursor)) : codec.decode(data.value);
          request.succeed(value);
        } catch (cause) { request.reject(cause instanceof DOMException ? cause : fail(String(cause), 'DataCloneError')); }
      }
    },
  };
}
