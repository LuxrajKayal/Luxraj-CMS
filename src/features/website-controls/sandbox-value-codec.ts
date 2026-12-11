// Structured values cross the bridge; native filesystem handles are replaced by scoped tokens.
// Keep self-contained: this function also runs inside the opaque-origin iframe.
export function mapStorageValue(value: unknown, convert: (item: object) => { value: unknown } | undefined): unknown {
  const seen = new WeakMap<object, unknown>();
  let nodes = 0;
  function visit(item: unknown, depth: number): unknown {
    if (item === null || typeof item !== 'object') return item;
    if (seen.has(item)) return seen.get(item);
    if (++nodes > 100000 || depth > 128) throw new DOMException('Structured value exceeds the bridge limit.', 'DataCloneError');
    const mapped = convert(item);
    if (mapped) { seen.set(item, mapped.value); return mapped.value; }
    if (Array.isArray(item)) {
      const result: unknown[] = new Array(item.length);
      seen.set(item, result);
      for (const key of Object.keys(item)) Object.defineProperty(result, key, {
        value: visit((item as unknown as Record<string, unknown>)[key], depth + 1), enumerable: true, writable: true, configurable: true,
      });
      return result;
    }
    if (item instanceof Map) {
      const result = new Map(); seen.set(item, result);
      for (const [key, entry] of item) result.set(visit(key, depth + 1), visit(entry, depth + 1));
      return result;
    }
    if (item instanceof Set) {
      const result = new Set(); seen.set(item, result);
      for (const entry of item) result.add(visit(entry, depth + 1));
      return result;
    }
    const tag = Object.prototype.toString.call(item);
    if (tag !== '[object Object]') return item;
    const result: Record<string, unknown> = {};
    seen.set(item, result);
    for (const key of Object.keys(item)) Object.defineProperty(result, key, {
      value: visit((item as Record<string, unknown>)[key], depth + 1), enumerable: true, writable: true, configurable: true,
    });
    return result;
  }
  return visit(value, 0);
}
