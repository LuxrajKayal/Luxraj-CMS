import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { mapStorageValue } from './sandbox-value-codec';

type Permission = 'read' | 'readwrite';
type NativeHandle = FileSystemHandle & {
  queryPermission?(options: { mode: Permission }): Promise<PermissionState>;
  requestPermission?(options: { mode: Permission }): Promise<PermissionState>;
};
type NativeFile = NativeHandle & FileSystemFileHandle;
type NativeDirectory = NativeHandle & FileSystemDirectoryHandle & {
  values(): AsyncIterableIterator<NativeHandle>;
};
type NativeWriter = Awaited<ReturnType<FileSystemFileHandle['createWritable']>>;
type Browser = {
  showOpenFilePicker?(options: any): Promise<NativeFile[]>;
  showSaveFilePicker?(options: any): Promise<NativeFile>;
  showDirectoryPicker?(options: any): Promise<NativeDirectory>;
};
type Wire = Record<string, any>;
export type BrowserPicker = { title: string; description: string; action: string; choose(): void; cancel(): void };
export type FilePolicy = { canRead(): boolean; canWrite(): boolean; show(picker: BrowserPicker | null): void };
const maxHandles = 4096;
const maxBytes = 8 * 1024 * 1024;
const error = (message: string, name = 'InvalidStateError') => new DOMException(message, name);
const modeOf = (value: unknown): Permission => value === 'readwrite' ? 'readwrite' : 'read';

export function openSandboxFiles(nonce: string, appName: string, send: (message: unknown) => void, policy: FilePolicy) {
  const handles = new Map<string, NativeHandle>();
  const tokens = new WeakMap<object, string>();
  // Native handle objects may be newly allocated for the same filesystem entry.
  const entryIds = new Map<string, Set<string>>();
  let referenceTail: Promise<unknown> = Promise.resolve();
  const entryKey = (handle: NativeHandle) => JSON.stringify([handle.kind, handle.name]);
  const writers = new Map<string, { writer: NativeWriter; handle: NativeHandle; position: number; size: number; busy: boolean }>();
  let closed = false;
  let picker: BrowserPicker | null = null;
  let pending = 0;
  function check() { if (closed) throw error('Application closed.', 'AbortError'); }
  function access(mode: Permission) {
    check();
    if (mode === 'readwrite' ? !policy.canWrite() : !policy.canRead()) {
      throw error('Switch the CMS file controls to Local mode before accessing the computer.', 'NotAllowedError');
    }
  }
  function descriptor(handle: NativeHandle) {
    check();
    let id = tokens.get(handle);
    if (!id) {
      if (handles.size >= maxHandles) throw error('File reference limit exceeded.', 'QuotaExceededError');
      id = crypto.randomUUID(); handles.set(id, handle); tokens.set(handle, id);
      const key = entryKey(handle);
      let ids = entryIds.get(key);
      if (!ids) { ids = new Set(); entryIds.set(key, ids); }
      ids.add(id);
    }
    return { __luxrajHandle: nonce, id, kind: handle.kind, name: handle.name };
  }
  // Only a native identity check can establish that two handles refer to the
  // same entry. Names are just a lookup optimization, never an access grant.
  // Serialize reference registration so concurrent traversals cannot allocate
  // duplicate tokens before their asynchronous identity checks finish.
  function describeEntry(handle: NativeHandle) {
    const task = referenceTail.then(async () => {
      check();
      if (tokens.has(handle)) return descriptor(handle);
      const ids = entryIds.get(entryKey(handle));
      if (ids) for (const id of ids) {
        const candidate = handles.get(id);
        if (!candidate) continue;
        let same = false;
        try { same = await handle.isSameEntry(candidate); }
        catch { /* Never infer identity from a failed native check. */ }
        check();
        if (same) {
          tokens.set(handle, id);
          return descriptor(handle);
        }
      }
      return descriptor(handle);
    });
    referenceTail = task.catch(() => {});
    return task;
  }
  function get(id: unknown) {
    const handle = typeof id === 'string' ? handles.get(id) : undefined;
    if (!handle) throw error('File reference is invalid or expired.', 'NotFoundError');
    return handle;
  }
  const marker = (item: object): item is { __luxrajHandle: string; id: string } =>
    (item as Wire).__luxrajHandle === nonce && typeof (item as Wire).id === 'string';
  const codec = {
    encode(value: unknown) {
      return mapStorageValue(value, item => typeof FileSystemHandle !== 'undefined' && item instanceof FileSystemHandle ?
        { value: descriptor(item as NativeHandle) } : undefined);
    },
    decode(value: unknown) {
      return mapStorageValue(value, item => marker(item) ? { value: get(item.id) } : undefined);
    },
  };
  async function permission(handle: NativeHandle, mode: Permission) {
    if (typeof handle.queryPermission !== 'function') throw error('Browser permission checks are unavailable.', 'NotSupportedError');
    return handle.queryPermission({ mode });
  }
  async function permitted(handle: NativeHandle, mode: Permission) {
    access(mode);
    if (await permission(handle, mode) !== 'granted') throw error('File permission is required.', 'NotAllowedError');
    access(mode);
  }
  function ask<T>(description: string, action: string, invoke: () => Promise<T>): Promise<T> {
    check();
    if (picker) return Promise.reject(error('Another file picker is open.'));
    return new Promise((resolve, reject) => {
      const clear = () => { if (picker === active) { picker = null; policy.show(null); } };
      let started = false;
      const active: BrowserPicker = {
        title: appName + ' · Local file access', description, action,
        choose() {
          if (started || closed || picker !== active) return;
          started = true;
          let result: Promise<T>;
          try { result = invoke(); }
          catch (cause) { clear(); reject(cause); return; }
          result.then(value => { clear(); if (closed) reject(error('Application closed.', 'AbortError')); else resolve(value); },
            cause => { clear(); reject(cause); });
        },
        cancel() { clear(); reject(error('Selection canceled.', 'AbortError')); },
      };
      picker = active; policy.show(active);
    });
  }
  function pickerOptions(value: unknown, directory: boolean) {
    const data = value && typeof value === 'object' ? value as Wire : {};
    const options: Wire = {};
    if (typeof data.id === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(data.id)) options.id = data.id;
    if (typeof data.startIn === 'string' && ['desktop','documents','downloads','music','pictures','videos'].includes(data.startIn)) options.startIn = data.startIn;
    else if (data.startIn && typeof data.startIn === 'object' && marker(data.startIn)) options.startIn = get(data.startIn.id);
    if (directory) options.mode = modeOf(data.mode);
    else {
      if (typeof data.multiple === 'boolean') options.multiple = data.multiple;
      if (typeof data.excludeAcceptAllOption === 'boolean') options.excludeAcceptAllOption = data.excludeAcceptAllOption;
      if (typeof data.suggestedName === 'string' && filePath([data.suggestedName])) options.suggestedName = data.suggestedName;
      if (Array.isArray(data.types) && data.types.length <= 32) {
        options.types = data.types.map((type: Wire) => {
          if (!type || typeof type !== 'object' || !type.accept || typeof type.accept !== 'object') throw new TypeError('Invalid file type filter.');
          const accept: Record<string, string[]> = {};
          for (const [mime, extensions] of Object.entries(type.accept)) {
            if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(mime) || !Array.isArray(extensions) ||
                extensions.length > 64 || !extensions.every(ext => typeof ext === 'string' && /^\.[a-z0-9._+-]{1,16}$/i.test(ext))) {
              throw new TypeError('Invalid file type filter.');
            }
            accept[mime] = extensions;
          }
          return { description: typeof type.description === 'string' ? type.description.slice(0, 128) : '', accept };
        });
      }
    }
    return options;
  }
  function validSegment(name: unknown): name is string {
    return typeof name === 'string' && filePath([name]);
  }
  async function execute(data: Wire): Promise<unknown> {
    check();
    const browser = window as unknown as Browser;
    if (data.operation === 'openPicker' || data.operation === 'savePicker' || data.operation === 'directoryPicker') {
      const directory = data.operation === 'directoryPicker';
      const save = data.operation === 'savePicker';
      const options = pickerOptions(data.options, directory);
      const mode = save ? 'readwrite' : directory ? modeOf(options.mode) : 'read';
      access(mode);
      const native = directory ? browser.showDirectoryPicker : save ? browser.showSaveFilePicker : browser.showOpenFilePicker;
      if (typeof native !== 'function') throw error('This browser does not support the File System Access API.', 'NotSupportedError');
      const chosen = await ask('Allow the application to ' + (mode === 'readwrite' ? 'read and write' : 'read') + ' the selected local ' +
        (directory ? 'folder.' : 'file(s).'), directory ? 'Choose folder' : save ? 'Save file' : 'Choose files',
        () => { access(mode); return (native as (options: any) => Promise<NativeHandle | NativeHandle[]>).call(window, options); });
      access(mode);
      if (Array.isArray(chosen)) {
        if (chosen.length > maxHandles) throw error('Too many selected files.', 'QuotaExceededError');
        const result = [];
        for (const handle of chosen) result.push(await describeEntry(handle));
        return result;
      }
      return describeEntry(chosen);
    }
    if (['writerWrite','writerSeek','writerTruncate','writerClose','writerAbort'].includes(data.operation)) {
      const id = data.writer as string;
      const record = writers.get(id);
      if (!record) throw error('Writable file is closed.');
      if (record.busy) throw error('A write is already in progress.');
      record.busy = true;
      try {
      if (data.operation === 'writerAbort') { writers.delete(id); await record.writer.abort(); return; }
      await permitted(record.handle, 'readwrite');
      const writer = record.writer;
      if (data.operation === 'writerClose') { writers.delete(id); await writer.close(); return; }
      if (data.operation === 'writerSeek' || data.operation === 'writerTruncate') {
        if (!Number.isSafeInteger(data.size) || data.size < 0 || data.size > maxBytes) throw error('Invalid file position or size.', 'QuotaExceededError');
        if (data.operation === 'writerSeek') { await writer.seek(data.size); record.position = data.size; }
        else { await writer.truncate(data.size); record.size = data.size; record.position = Math.min(record.position, data.size); }
        return;
      }
      let value = data.data;
      if (typeof value === 'string') value = new Blob([value]);
      else if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) value = new Blob([value as BlobPart]);
      if (value && typeof value === 'object' && value.type === 'write' && !(value instanceof Blob)) {
        const blob = value.data instanceof Blob ? value.data : typeof value.data === 'string' || value.data instanceof ArrayBuffer ||
          ArrayBuffer.isView(value.data) ? new Blob([value.data]) : null;
        if (!blob || blob.size > maxBytes || (value.position !== undefined &&
          (!Number.isSafeInteger(value.position) || value.position < 0 || value.position + blob.size > maxBytes))) {
          throw error('Invalid write command.', 'QuotaExceededError');
        }
        const position = value.position ?? record.position;
        if (position + blob.size > maxBytes) throw error('File exceeds 8 MiB.', 'QuotaExceededError');
        await writer.write({ type: 'write', data: blob, ...(value.position === undefined ? {} : { position: value.position }) });
        record.position = position + blob.size; record.size = Math.max(record.size, record.position);
      } else {
        if (!(value instanceof Blob) || value.size > maxBytes) throw error('Invalid write or file exceeds 8 MiB.', 'QuotaExceededError');
        if (record.position + value.size > maxBytes) throw error('File exceeds 8 MiB.', 'QuotaExceededError');
        await writer.write(value);
        record.position += value.size; record.size = Math.max(record.size, record.position);
      }
      return;
      } finally { record.busy = false; }
    }
    const handle = get(data.handle);
    if (data.operation === 'queryPermission') {
      const mode = modeOf(data.mode);
      if (mode === 'readwrite' ? !policy.canWrite() : !policy.canRead()) return 'denied';
      return permission(handle, mode);
    }
    if (data.operation === 'requestPermission') {
      const mode = modeOf(data.mode);
      access(mode);
      if (await permission(handle, mode) === 'granted') return 'granted';
      if (!handle.requestPermission) throw error('Browser permission requests are unavailable.', 'NotSupportedError');
      return ask('Reconnect “' + handle.name + '” with ' + (mode === 'readwrite' ? 'read/write' : 'read') + ' access.',
        'Reconnect', () => { access(mode); return handle.requestPermission!({ mode }); });
    }
    if (data.operation === 'isSameEntry') {
      await permitted(handle, 'read');
      return handle.isSameEntry(get(data.other));
    }
    if (data.operation === 'getFile' && handle.kind === 'file') {
      await permitted(handle, 'read');
      const file = await (handle as NativeFile).getFile();
      check();
      if (file.size > 256 * 1024 * 1024) throw error('File exceeds the 256 MiB read limit.', 'QuotaExceededError');
      return file;
    }
    if (data.operation === 'createWritable' && handle.kind === 'file') {
      await permitted(handle, 'readwrite');
      if (writers.size >= 16) throw error('Too many open writers.', 'QuotaExceededError');
      const size = data.keepExistingData === true ? (await (handle as NativeFile).getFile()).size : 0;
      if (size > maxBytes) throw error('Existing file exceeds 8 MiB.', 'QuotaExceededError');
      const writer = await (handle as NativeFile).createWritable({ keepExistingData: data.keepExistingData === true });
      if (closed || !policy.canWrite()) { await writer.abort(); throw error('Application or local output access closed.', 'AbortError'); }
      const id = crypto.randomUUID(); writers.set(id, { writer, handle, position: 0, size, busy: false }); return id;
    }
    if (handle.kind !== 'directory') throw error('Directory operation requires a directory.', 'TypeMismatchError');
    const directory = handle as NativeDirectory;
    if (data.operation === 'getDirectoryHandle' || data.operation === 'getFileHandle') {
      if (!validSegment(data.name)) throw error('Invalid or restricted relative name.', 'TypeError');
      await permitted(handle, data.create ? 'readwrite' : 'read');
      const next = data.operation === 'getDirectoryHandle' ? await directory.getDirectoryHandle(data.name, { create: data.create === true }) :
        await directory.getFileHandle(data.name, { create: data.create === true });
      return describeEntry(next as NativeHandle);
    }
    if (data.operation === 'entries') {
      await permitted(handle, 'read');
      const result = [];
      for await (const child of directory.values()) {
        check(); if (!validSegment(child.name)) continue;
        if (result.length >= maxHandles) throw error('Directory entry limit exceeded.', 'QuotaExceededError');
        result.push([child.name, await describeEntry(child)]);
      }
      return result;
    }
    if (data.operation === 'resolve') {
      await permitted(handle, 'read');
      return directory.resolve(get(data.other));
    }
    throw error('Unsupported filesystem operation.', 'NotSupportedError');
  }
  return {
    codec,
    receive(message: unknown) {
      if (!message || typeof message !== 'object' || (message as Wire).type !== 'sandbox-fs') return false;
      const data = message as Wire;
      if (closed || !Number.isSafeInteger(data.id) || data.id < 1) return true;
      const reply = (value?: unknown, failure?: unknown) => {
        if (!closed) send({ type: 'sandbox-fs-result', id: data.id, value,
          ...(failure === undefined ? {} : { error: { name: failure instanceof Error || failure instanceof DOMException ? failure.name : 'UnknownError',
            message: failure instanceof Error || failure instanceof DOMException ? failure.message : String(failure) } }) });
      };
      if (pending >= 256) { reply(undefined, error('Too many local file operations.', 'QuotaExceededError')); return true; }
      pending++;
      void execute(data).then(value => reply(value), failure => reply(undefined, failure)).finally(() => pending--);
      return true;
    },
    close() {
      closed = true;
      picker?.cancel(); picker = null;
      for (const { writer } of writers.values()) void writer.abort().catch(() => {});
      writers.clear(); handles.clear(); entryIds.clear();
    },
  };
}
