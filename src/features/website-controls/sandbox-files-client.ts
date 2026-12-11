import type { mapStorageValue } from './sandbox-value-codec';

// Native-shaped File System Access facade; real handles remain in the parent origin.
export function installVirtualFiles(nonce: string, send: (data: unknown) => void, transform: typeof mapStorageValue,
  legacyDirectory: () => boolean) {
  type Wire = Record<string, any>;
  type Descriptor = { __luxrajHandle: string; id: string; kind: 'file' | 'directory'; name: string };
  const requests = new Map<number, { resolve(value: any): void; reject(error: DOMException): void }>();
  const refs = new WeakMap<object, Descriptor>();
  const cached = new Map<string, Handle>();
  let sequence = 0;
  const fail = (message: string, name = 'InvalidStateError') => new DOMException(message, name);
  function rpc(operation: string, values: Wire = {}) {
    const id = ++sequence;
    return new Promise<any>((resolve, reject) => {
      requests.set(id, { resolve, reject });
      try { send({ type: 'sandbox-fs', id, operation, ...values }); }
      catch (error) { requests.delete(id); reject(error); }
    });
  }
  function reference(handle: object) {
    const ref = refs.get(handle);
    if (!ref) throw new TypeError('Illegal FileSystemHandle invocation.');
    return ref;
  }
  function isDescriptor(value: object): value is Descriptor {
    const item = value as Wire;
    return item.__luxrajHandle === nonce && typeof item.id === 'string' &&
      (item.kind === 'file' || item.kind === 'directory') && typeof item.name === 'string';
  }
  function wrap(data: Descriptor) {
    const old = cached.get(data.id);
    if (old) return old;
    const handle = data.kind === 'file' ? new FileHandle(data) : new DirectoryHandle(data);
    cached.set(data.id, handle); return handle;
  }
  const codec = {
    encode(value: unknown) {
      return structuredClone(transform(value, item => {
        const ref = refs.get(item);
        return ref ? { value: ref } : undefined;
      }));
    },
    decode(value: unknown) {
      return transform(value, item => isDescriptor(item) ? { value: wrap(item) } : undefined);
    },
  };
  class Handle {
    constructor(data: Descriptor) {
      if (!isDescriptor(data)) throw new TypeError('Illegal constructor');
      refs.set(this, data);
    }
    get kind() { return reference(this).kind; }
    get name() { return reference(this).name; }
    queryPermission(options: { mode?: 'read' | 'readwrite' } = {}) {
      return rpc('queryPermission', { handle: reference(this).id, mode: options.mode });
    }
    requestPermission(options: { mode?: 'read' | 'readwrite' } = {}) {
      return rpc('requestPermission', { handle: reference(this).id, mode: options.mode });
    }
    isSameEntry(other: Handle) { return rpc('isSameEntry', { handle: reference(this).id, other: reference(other).id }); }
  }
  class Writer extends WritableStream<unknown> {
    constructor(id: string) {
      super({
        write(data: any) {
          if (data && typeof data === 'object' && data.type === 'seek') return rpc('writerSeek', { writer: id, size: data.position });
          if (data && typeof data === 'object' && data.type === 'truncate') return rpc('writerTruncate', { writer: id, size: data.size });
          return rpc('writerWrite', { writer: id, data: structuredClone(data) });
        },
        close() { return rpc('writerClose', { writer: id }); },
        abort() { return rpc('writerAbort', { writer: id }); },
      });
    }
    write(data: unknown) {
      const writer = this.getWriter();
      try { return writer.write(data); } finally { writer.releaseLock(); }
    }
    seek(position: number) { return this.write({ type: 'seek', position }); }
    truncate(size: number) { return this.write({ type: 'truncate', size }); }
  }
  class FileHandle extends Handle {
    getFile() { return rpc('getFile', { handle: reference(this).id }); }
    async createWritable(options: { keepExistingData?: boolean } = {}) {
      return new Writer(await rpc('createWritable', { handle: reference(this).id, keepExistingData: options.keepExistingData === true }));
    }
  }
  class DirectoryHandle extends Handle {
    async getDirectoryHandle(name: string, options: { create?: boolean } = {}) {
      return wrap(await rpc('getDirectoryHandle', { handle: reference(this).id, name: String(name), create: options.create === true }));
    }
    async getFileHandle(name: string, options: { create?: boolean } = {}) {
      return wrap(await rpc('getFileHandle', { handle: reference(this).id, name: String(name), create: options.create === true }));
    }
    async *entries(): AsyncIterableIterator<[string, Handle]> {
      const entries = await rpc('entries', { handle: reference(this).id }) as [string, Descriptor][];
      for (const [name, value] of entries) yield [name, wrap(value)];
    }
    async *keys() { for await (const [name] of this.entries()) yield name; }
    async *values() { for await (const [, handle] of this.entries()) yield handle; }
    [Symbol.asyncIterator]() { return this.entries(); }
    resolve(other: Handle) { return rpc('resolve', { handle: reference(this).id, other: reference(other).id }); }
    async removeEntry() { throw fail('Deleting local filesystem entries is not supported by this sandbox.', 'NotSupportedError'); }
  }
  const existingDirectory = (window as unknown as { showDirectoryPicker?: (options?: unknown) => Promise<unknown> }).showDirectoryPicker;
  const classes: Record<string, unknown> = { FileSystemHandle: Handle, FileSystemFileHandle: FileHandle,
    FileSystemDirectoryHandle: DirectoryHandle, FileSystemWritableFileStream: Writer };
  for (const [name, value] of Object.entries(classes)) Object.defineProperty(window, name, { value, configurable: true, writable: true });
  const methods = {
    async showOpenFilePicker(options: Wire = {}) {
      const result = await rpc('openPicker', { options: codec.encode(options) }) as Descriptor[];
      return result.map(wrap);
    },
    async showSaveFilePicker(options: Wire = {}) {
      return wrap(await rpc('savePicker', { options: codec.encode(options) }));
    },
    async showDirectoryPicker(options: Wire = {}) {
      // Preserve the existing Draft directory bridge in draft-output mode.
      if (legacyDirectory() && options.mode !== 'read' && existingDirectory) return existingDirectory(options);
      return wrap(await rpc('directoryPicker', { options: codec.encode(options) }));
    },
  };
  for (const [name, value] of Object.entries(methods)) Object.defineProperty(window, name, { value, configurable: true, writable: true });
  return {
    codec,
    update(data: Wire) {
      const request = requests.get(data.id);
      if (!request) return;
      requests.delete(data.id);
      if (data.error) request.reject(fail(String(data.error.message), String(data.error.name)));
      else request.resolve(data.value);
    },
  };
}
