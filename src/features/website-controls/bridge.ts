import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { maxFileBytes } from '../../../supabase/functions/_shared/workspace-contracts';
import { openStorage, storageLimit, type StorageScope, type StorageSnapshot } from './sandbox-storage';
import { installVirtualStorage } from './virtual-storage';
import { openSandboxIndexedDB } from './sandbox-idb-host';
import { installVirtualIndexedDB } from './sandbox-idb-client';
import { openSandboxFiles, type FilePolicy } from './sandbox-files-host';
import { installVirtualFiles } from './sandbox-files-client';
import { mapStorageValue } from './sandbox-value-codec';

export type ExecutionMode = 'internal' | 'local';
export type SandboxModes = { input: 'local' | 'repository' | 'draft'; output: 'local' | 'draft'; directories?: boolean };
export type SandboxMode = ExecutionMode | SandboxModes;
export type NativeFileRequest = { id: number; multiple: boolean; accept: string; directory?: boolean };

export type GeneratedOutput = { name: string; blob: Blob; destination: string };

// Runs inside the opaque-origin document. Keep this function independent of the CMS bundle.
function bootstrap(nonce: string, mode: SandboxMode, install: typeof installVirtualStorage, snapshot: StorageSnapshot | null, limit: number,
  installIDB: typeof installVirtualIndexedDB, installFiles: typeof installVirtualFiles, transform: typeof mapStorageValue, enableFiles: boolean) {
  const inputMode = () => typeof mode === 'string' ? mode === 'internal' : mode.input !== 'local';
  const outputMode = () => typeof mode === 'string' ? mode === 'internal' : mode.output === 'draft';
  const appEngine = typeof mode !== 'string';
  const directories = typeof mode !== 'string' && mode.directories;
  let nextRequest = 0;
  const pending = new Map<number, HTMLInputElement>();
  const directoryRequests = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  const blobUrls = new Map<string, Blob>();
  const nativeObjectURL = URL.createObjectURL;
  const nativeRevokeURL = URL.revokeObjectURL;
  const nativeClick = HTMLElement.prototype.click;
  const nativeShowPicker = HTMLInputElement.prototype.showPicker;
  const nativeFetch = window.fetch.bind(window);
  let port: MessagePort;
  let files: File[] = [];
  const listeners = new Set<(current: File[]) => void>();
  let connected!: () => void;
  const ready = new Promise<void>(resolve => { connected = resolve; });
  // Native-shaped synchronous storage is ready before any application script, in either mode.
  const storage = snapshot && install(snapshot, limit, mutation => {
    void ready.then(() => port.postMessage({ type: 'sandbox-storage-mutation', ...mutation }));
  });
  // Remember the Blob synchronously: many applications revoke their URL immediately after clicking.
  URL.createObjectURL = function (value: Blob | MediaSource) {
    const url = nativeObjectURL.call(URL, value);
    if (value instanceof Blob) blobUrls.set(url, value);
    return url;
  };
  URL.revokeObjectURL = function (url: string) {
    blobUrls.delete(url);
    nativeRevokeURL.call(URL, url);
  };

  function send(message: unknown) {
    void ready.then(() => {
      if (appEngine || mode === 'internal') port.postMessage(message);
    });
  }
  if (directories) {
    function operation(type: string, values: object = {}) {
      return new Promise<unknown>((resolve, reject) => {
        const id = ++nextRequest;
        directoryRequests.set(id, { resolve, reject });
        send({ type, id, ...values });
      });
    }
    const checked = (name: string) => {
      if (typeof name !== 'string' || !name || name === '.' || name === '..' ||
        /[\/\\\x00-\x1f\x7f:*?"<>|]/.test(name) || new TextEncoder().encode(name).length > 255) {
        throw new DOMException('Invalid output name.', 'TypeError');
      }
      return name;
    };
    const fileHandle = (root: number, path: string[]) => ({
      kind: 'file', name: path.at(-1),
      async createWritable(options?: { keepExistingData?: boolean }) {
        if (options?.keepExistingData) throw new DOMException('Reading existing output bytes is unsupported.', 'NotSupportedError');
        let open = true;
        let bytes = 0;
        const parts: Blob[] = [];
        return {
          async write(data: unknown) {
            if (!open) throw new DOMException('The writable is closed.', 'InvalidStateError');
            if (data && typeof data === 'object' && 'type' in data && !ArrayBuffer.isView(data) && !(data instanceof Blob)) {
              const command = data as { type?: string; data?: unknown; position?: number };
              if (command.type !== 'write' || command.position !== undefined) {
                throw new DOMException('Only sequential writes are supported.', 'NotSupportedError');
              }
              data = command.data;
            }
            if (ArrayBuffer.isView(data)) data = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
            if (!(data instanceof Blob) && !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data) && typeof data !== 'string') {
              throw new TypeError('Use text, a Blob, or bytes for an output file.');
            }
            const part = data instanceof Blob ? data : new Blob([data as BlobPart]);
            bytes += part.size;
            if (bytes > 8388608) throw new DOMException('A file exceeds the 8 MiB limit.', 'QuotaExceededError');
            parts.push(part);
          },
          async close() {
            if (!open) throw new DOMException('The writable is closed.', 'InvalidStateError');
            open = false;
            await operation('directory-write', { root, path, data: new Blob(parts, { type: parts[0]?.type }) });
          },
          async abort() { open = false; parts.length = 0; },
        };
      },
    });
    function directoryHandle(root: number, path: string[], name: string) {
      return {
        kind: 'directory', name,
        async getDirectoryHandle(segment: string, options?: { create?: boolean }) {
          const name = checked(segment);
          const next = [...path, name];
          await operation('directory-mkdir', { root, path: next, create: options?.create === true });
          return directoryHandle(root, next, name);
        },
        async getFileHandle(segment: string, options?: { create?: boolean }) {
          if (!options?.create) throw new DOMException('Only new output files are supported.', 'NotSupportedError');
          return fileHandle(root, [...path, checked(segment)]);
        },
      };
    }
    Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, value: async (options?: { mode?: string }) => {
      if (options?.mode && options.mode !== 'readwrite') throw new DOMException('Only output directory handles are supported.', 'NotSupportedError');
      const chosen = await operation('directory-pick') as { root: number; name: string };
      return directoryHandle(chosen.root, [], chosen.name);
    } });
  }
  const sendRuntime = (message: unknown) => {
    const copy = structuredClone(message);
    void ready.then(() => port.postMessage(copy));
  };
  // Standard APIs, injected before the application's first script. No new app-facing namespace.
  const localFiles = snapshot && enableFiles ? installFiles(nonce, sendRuntime, transform, () => !!directories && outputMode()) : undefined;
  const idb = snapshot ? installIDB(sendRuntime, localFiles?.codec ?? {
    encode: value => structuredClone(value), decode: value => value,
  }) : undefined;
  if (appEngine) {
    const report = (message: string) => send({ type: 'app-log', message: message.slice(0, 2000) });
    window.addEventListener('error', event => { if (event instanceof ErrorEvent) report(event.message); });
    window.addEventListener('unhandledrejection', event => report(String(event.reason)));
    window.addEventListener('load', () => send({ type: 'app-loaded' }), { once: true });
  }
  function pick(input: HTMLInputElement) {
    const directory = input.hasAttribute('webkitdirectory');
    if (!inputMode() || input.type !== 'file' || input.matches(':disabled') ||
      (directory && (typeof mode === 'string' || mode.input !== 'draft'))) return false;
    // A single active native picker, with cancellation if another input requests a file.
    pending.clear();
    const id = ++nextRequest;
    pending.set(id, input);
    send({ type: 'native-pick', id, multiple: input.multiple || directory, accept: input.accept, ...(directory ? { directory: true } : {}) });
    return true;
  }
  function capture(anchor: HTMLAnchorElement) {
    // App Engine downloads are always captured; legacy Website Controls local mode stays native.
    const local = appEngine && !outputMode();
    if ((!local && !outputMode()) || !anchor.hasAttribute('download')) return false;
    const url = anchor.href;
    if (!url.startsWith('blob:') && !url.startsWith('data:')) return false;
    const name = anchor.download || 'download';
    const remembered = blobUrls.get(url);
    // Start reading immediately, before the application's revokeObjectURL call.
    const read = remembered ? Promise.resolve(remembered) :
      nativeFetch(url).then(response => {
        if (!response.ok) throw new Error('Cannot read the generated download.');
        return response.blob();
      });
    void read.then(blob => send({ type: local ? 'local-download' : 'download', output: { name, data: blob } }))
      .catch(() => send({ type: 'bridge-error', message: appEngine ? 'Could not capture the generated download. Try again.' : 'Could not capture the generated download. Try again or use Local Mode.' }));
    return true;
  }

  // Capture normal user activation and connected programmatic clicks, including label activation.
  window.addEventListener('click', event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target instanceof HTMLInputElement && pick(target)) event.preventDefault();
    else {
      const anchor = target.closest('a[download]');
      if (anchor instanceof HTMLAnchorElement && capture(anchor)) event.preventDefault();
    }
  }, true);
  // Detached elements never bubble to window. Many exporters click an unattached anchor.
  HTMLElement.prototype.click = function () {
    if (!this.isConnected && ((this instanceof HTMLInputElement && pick(this)) ||
        (this instanceof HTMLAnchorElement && capture(this)))) return;
    nativeClick.call(this);
  };
  if (nativeShowPicker) HTMLInputElement.prototype.showPicker = function () {
    if (!pick(this)) nativeShowPicker.call(this);
  };

  Object.defineProperty(window, 'LuxrajCMS', { value: Object.freeze({
    ready,
    async getFiles() { await ready; return inputMode() ? [...files] : []; },
    onFiles(listener: (current: File[]) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async requestRepositoryFiles() {
      await ready;
      if (inputMode()) port.postMessage({ type: 'pick' });
    },
    setDirty(value: boolean) { if (appEngine) send({ type: 'app-dirty', value: !!value }); },
    log(message: unknown) { if (appEngine) send({ type: 'app-log', message: String(message).slice(0, 2000) }); },
    async emitOutputs(outputs: unknown[]) {
      await ready;
      if (!outputMode()) throw new Error('Select draft output to send files to the CMS.');
      port.postMessage({ type: 'outputs', outputs });
    },
  }) });
  function attach(event: MessageEvent) {
    if (event.source !== parent || event.data?.type !== 'luxraj:attach' || event.data.nonce !== nonce || event.ports.length !== 1) return;
    window.removeEventListener('message', attach);
    port = event.ports[0];
    port.onmessage = event => {
      const message = event.data;
      if (message?.type === 'sandbox-storage-state') { storage?.update(message); return; }
      if (message?.type === 'sandbox-idb-result') { idb?.update(message); return; }
      if (message?.type === 'sandbox-fs-result') { localFiles?.update(message); return; }
      if (!appEngine && message?.type === 'mode' && (message.mode === 'local' || message.mode === 'internal')) {
        mode = message.mode;
        pending.clear();
        if (mode === 'local') files = [];
        for (const listener of listeners) listener([...files]);
        port.postMessage({ type: 'mode-ready', mode });
        return;
      }
      if (appEngine && message?.type === 'modes' && ['local', 'repository', 'draft'].includes(message.input) && ['local', 'draft'].includes(message.output)) {
        const oldInput = inputMode();
        mode = { input: message.input, output: message.output };
        if (oldInput && !inputMode()) { pending.clear(); files = []; for (const listener of listeners) listener([]); }
        port.postMessage({ type: 'modes-ready', input: message.input, output: message.output });
        return;
      }
      if (directories && message?.type === 'directory-result') {
        const request = directoryRequests.get(message.id);
        if (!request) return;
        directoryRequests.delete(message.id);
        if (message.error) request.reject(new DOMException(String(message.error), message.name ?? 'InvalidStateError'));
        else request.resolve(message.value);
        return;
      }
      if (message?.type === 'native-files') {
        const input = pending.get(message.id);
        if (!input) return;
        pending.delete(message.id);
        if (!inputMode() || !Array.isArray(message.files)) return;
        try {
          const transfer = new DataTransfer();
          for (const file of message.files) transfer.items.add(file);
          input.files = transfer.files;
          if (input.hasAttribute('webkitdirectory') && Array.isArray(message.relativePaths)) {
            Array.from(input.files ?? []).forEach((file, index) => {
              if (typeof message.relativePaths[index] === 'string') {
                Object.defineProperty(file, 'webkitRelativePath', { value: message.relativePaths[index] });
              }
            });
          }
          input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        } catch {
          send({ type: 'bridge-error', message: 'This browser could not supply the selected files. Use Local Mode or the explicit file bridge.' });
        }
        return;
      }
      if (message?.type === 'native-cancel') { pending.delete(message.id); return; }
      if (message?.type !== 'files' || !Array.isArray(message.files)) return;
      files = inputMode() ? message.files : [];
      connected();
      for (const listener of listeners) listener([...files]);
    };
  }
  window.addEventListener('message', attach);
  parent.postMessage({ type: 'luxraj:ready', nonce }, '*');
}

export function controlDocument(source: string, nonce: string, mode: SandboxMode = 'internal', snapshot: StorageSnapshot | null = null, enableFiles = false) {
  // Insert before application scripts, while keeping the application's doctype and browser mode.
  const preamble = /^(?:\s|<!--[\s\S]*?-->)*(?:<!doctype(?:\s[^>]*|)>)/i.exec(source)?.[0].length ?? 0;
  // A stored string must never be able to terminate the bootstrap script.
  const literal = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const script = '<script>(' + bootstrap.toString() + ')(' + literal(nonce) + ',' + literal(mode) + ',(' +
    installVirtualStorage.toString() + '),' + literal(snapshot) + ',' + storageLimit + ',(' +
    installVirtualIndexedDB.toString() + '),(' + installVirtualFiles.toString() + '),(' +
    mapStorageValue.toString() + '),' + literal(enableFiles) + ')</script>';
  return source.slice(0, preamble) + '<base href="about:srcdoc">' + script + source.slice(preamble);
}

export function outputBatch(value: unknown, destinations: string[]): GeneratedOutput[] {
  if (!Array.isArray(value) || !value.length) throw new Error('The application must send at least one output file.');
  return value.map((item, index) => {
    if (!item || typeof item.name !== 'string' || !filePath([item.name])) {
      throw new Error('Each generated file needs a valid filename.');
    }
    const mime = typeof item.type === 'string' && item.type.length <= 128 ? item.type : '';
    const content = item instanceof File ? item : item.data;
    let blob: Blob;
    if (content instanceof Blob) blob = mime && mime !== content.type ? new Blob([content], { type: mime }) : content;
    else if (typeof content === 'string' || content instanceof ArrayBuffer) blob = new Blob([content], { type: mime });
    else if (ArrayBuffer.isView(content) && content.buffer instanceof ArrayBuffer) {
      blob = new Blob([content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength)], { type: mime });
    } else throw new Error('Use text, a File or Blob, or an array of bytes for each output.');
    if (blob.size > maxFileBytes) throw new Error(item.name + ' exceeds the existing 8 MiB file limit.');
    const suggested = typeof item.path === 'string' && filePath(item.path.split('/')) ? item.path : item.name;
    return { name: item.name, blob, destination: destinations[index] ?? suggested };
  });
}

/** Prefer an explicitly configured matching destination, then the unique repository input of the same name. */
export function downloadDestination(name: string, configured: string[], repositoryInputs: string[]) {
  const matching = (paths: string[]) => [...new Set(paths)].filter(path => path.split('/').at(-1) === name);
  const preset = matching(configured);
  if (preset.length === 1) return preset[0];
  if (configured.length === 1) return configured[0];
  const source = matching(repositoryInputs);
  return source.length === 1 ? source[0] : name;
}


/** Shared opaque-origin handshake. No CMS credentials enter the frame. */
export function connectSandbox(frame: HTMLIFrameElement, source: string, mode: SandboxMode, receive: (data: unknown) => void, connected: () => void, initialFiles: () => File[] = () => [], storageScope?: StorageScope, filePolicy?: FilePolicy & { appName: string }) {
  const nonce = crypto.randomUUID();
  let port: MessagePort | undefined;
  let closed = false;
  const storage = storageScope?.[0] ? openStorage(storageScope, message => port?.postMessage(message),
    message => { if (!closed) receive({ type: 'bridge-error', message }); }) : undefined;
  const filesystem = storage && filePolicy ? openSandboxFiles(nonce, filePolicy.appName, message => port?.postMessage(message), filePolicy) : undefined;
  const idb = storage && storageScope ? openSandboxIndexedDB(storageScope, message => port?.postMessage(message), filesystem?.codec) : undefined;
  function attach(event: MessageEvent) {
    if (closed || port || event.origin !== 'null' || event.source !== frame.contentWindow ||
        event.data?.type !== 'luxraj:ready' || event.data.nonce !== nonce) return;
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = ({ data }) => {
      if (storage?.receive(data)) return;
      if (!closed && (idb?.receive(data) || filesystem?.receive(data))) return;
      if (!closed) receive(data);
    };
    frame.contentWindow!.postMessage({ type: 'luxraj:attach', nonce }, { targetOrigin: '*', transfer: [channel.port2] });
    port.postMessage({ type: 'files', files: initialFiles() });
    connected();
    if (storage?.snapshot.error) receive({ type: 'bridge-error', message: storage.snapshot.error });
  }
  window.addEventListener('message', attach);
  frame.srcdoc = controlDocument(source, nonce, mode, storage?.snapshot ?? null, !!filesystem);
  return {
    send(message: unknown) { if (!closed) port?.postMessage(message); },
    close() {
      if (closed) return;
      closed = true;
      idb?.close(); filesystem?.close();
      window.removeEventListener('message', attach);
      frame.removeAttribute('srcdoc');
      // Give already posted storage mutations a short drain window; all other bridge requests are closed immediately.
      if (storage && port) window.setTimeout(() => { storage.close(); port?.close(); }, 150);
      else { storage?.close(); port?.close(); }
    },
  };
}
