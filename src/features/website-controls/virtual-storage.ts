import type { StorageEntries, StorageMutation, StorageSnapshot } from './sandbox-storage';

// Serialized into the sandbox by the existing bootstrap. Keep it entirely self-contained.
export function installVirtualStorage(initial: StorageSnapshot, limit: number, publish: (mutation: StorageMutation) => void) {
  let committed = new Map<string, string>(initial.entries);
  let visible = new Map(committed);
  let unavailable = initial.error;
  let next = 0;
  const pending = new Map<number, StorageMutation>();
  const requireStorage = () => {
    if (unavailable) throw new DOMException(unavailable, 'SecurityError');
  };
  const toString = (value: unknown) => {
    if (typeof value === 'symbol') throw new TypeError('Cannot convert a Symbol value to a string');
    return String(value);
  };
  const apply = (map: Map<string, string>, change: StorageMutation) => {
    if (change.operation === 'clear') map.clear();
    else if (change.operation === 'remove') map.delete(change.key!);
    else map.set(change.key!, change.value!);
  };
  function mutate(change: Omit<StorageMutation, 'id'>) {
    requireStorage();
    const mutation = { ...change, id: ++next };
    const candidate = new Map(visible);
    apply(candidate, mutation);
    let bytes = 0;
    for (const [key, value] of candidate) bytes += 2 * (key.length + value.length + 16);
    if (candidate.size > 16384 || bytes > limit || pending.size >= 256) {
      throw new DOMException('Application storage quota exceeded.', 'QuotaExceededError');
    }
    pending.set(mutation.id, mutation);
    visible = candidate;
    publish(mutation);
  }
  // The proxy supplies normal named properties and Storage methods synchronously.
  // Only this opaque-origin realm's prototype is modified, never the parent's.
  let facade: Storage;
  function brand(receiver: unknown) {
    if (receiver !== facade) throw new TypeError('Illegal invocation');
    requireStorage();
  }
  const proto = Storage.prototype;
  Object.defineProperties(proto, {
    length: { configurable: true, enumerable: true, get(this: Storage) { brand(this); return visible.size; } },
    getItem: { configurable: true, enumerable: true, writable: true, value: function getItem(this: Storage, key: unknown) {
      brand(this); if (!arguments.length) throw new TypeError('getItem requires one argument');
      return visible.get(toString(key)) ?? null;
    } },
    setItem: { configurable: true, enumerable: true, writable: true, value: function setItem(this: Storage, key: unknown, value: unknown) {
      brand(this); if (arguments.length < 2) throw new TypeError('setItem requires two arguments');
      const k = toString(key), v = toString(value);
      if (visible.get(k) !== v) mutate({ operation: 'set', key: k, value: v });
    } },
    removeItem: { configurable: true, enumerable: true, writable: true, value: function removeItem(this: Storage, key: unknown) {
      brand(this); if (!arguments.length) throw new TypeError('removeItem requires one argument');
      const k = toString(key);
      if (visible.has(k)) mutate({ operation: 'remove', key: k });
    } },
    clear: { configurable: true, enumerable: true, writable: true, value: function clear(this: Storage) {
      brand(this); if (visible.size) mutate({ operation: 'clear' });
    } },
    key: { configurable: true, enumerable: true, writable: true, value: function key(this: Storage, index: unknown) {
      brand(this); if (!arguments.length) throw new TypeError('key requires one argument');
      return Array.from(visible.keys())[Number(index) >>> 0] ?? null;
    } },
  });
  const target = Object.create(proto) as Storage;
  const named = (key: PropertyKey): key is string => typeof key === 'string' && !Reflect.has(proto, key);
  facade = new Proxy(target, {
    get(object, key, receiver) {
      if (named(key)) { requireStorage(); return visible.get(key); }
      return Reflect.get(object, key, receiver);
    },
    set(_object, key, value) {
      if (typeof key !== 'string') return false;
      proto.setItem.call(facade, key, value);
      return true;
    },
    deleteProperty(_object, key) {
      if (named(key)) proto.removeItem.call(facade, key);
      return true;
    },
    has(object, key) { return Reflect.has(object, key) || (named(key) && visible.has(key)); },
    ownKeys() { requireStorage(); return [...visible.keys()].filter(named); },
    getOwnPropertyDescriptor(_object, key) {
      if (!named(key) || !visible.has(key)) return undefined;
      return { value: visible.get(key), configurable: true, enumerable: true, writable: true };
    },
    defineProperty(_object, key, descriptor) {
      if (typeof key !== 'string' || !('value' in descriptor) || descriptor.configurable === false) return false;
      proto.setItem.call(facade, key, descriptor.value);
      return true;
    },
    preventExtensions() { return false; },
    setPrototypeOf() { return false; },
  });
  Object.defineProperty(window, 'localStorage', { configurable: true, enumerable: true, get() { requireStorage(); return facade; } });
  return {
    update(message: { entries: StorageEntries; ack?: number; error?: string; writeError?: string }) {
      const before = visible;
      if (message.ack !== undefined) pending.delete(message.ack);
      unavailable = message.error;
      committed = new Map(message.entries);
      visible = new Map(committed);
      for (const mutation of pending.values()) apply(visible, mutation);
      if (message.ack === undefined && !unavailable) {
        for (const key of new Set([...before.keys(), ...visible.keys()])) {
          const oldValue = before.get(key) ?? null, newValue = visible.get(key) ?? null;
          if (oldValue === newValue) continue;
          // A native StorageEvent cannot accept a proxy Storage object, so provide the equivalent event properties.
          const event = new Event('storage');
          Object.defineProperties(event, {
            key: { value: key }, oldValue: { value: oldValue }, newValue: { value: newValue },
            url: { value: location.href }, storageArea: { value: facade },
          });
          window.dispatchEvent(event);
        }
      }
      if (message.writeError) window.dispatchEvent(new CustomEvent('storageerror', { detail: message.writeError }));
    },
  };
}
