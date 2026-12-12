import { readStorage, removeSandboxStorage, storageKey, type StorageScope } from '../src/features/website-controls/sandbox-storage';
import { prepareAppDocument } from '../src/features/app-engine/app-package';
import { connectSandbox } from '../src/features/website-controls/bridge';
import { encodeBytes } from '../supabase/functions/_shared/file-bytes';
import type { NativeBundle } from '../supabase/functions/_shared/native-app-contracts';

const check = (value: unknown, reason: string) => { if (!value) throw new Error(reason); };
const script = [
  "function toggleTheme(){document.documentElement.classList.toggle('dark')}",
  "document.addEventListener('DOMContentLoaded', async () => {",
  "try {",
  "const btn=document.getElementById('switch'); btn.click();",
  "if(!document.documentElement.classList.contains('dark')) throw Error('inline handler');",
  "if(getComputedStyle(btn).color!=='rgb(255, 0, 0)') throw Error('CSS missing');",
  "let blocked=false; try { void parent.document.body } catch { blocked=true }",
  "if(!blocked) throw Error('parent document access');",
  "location.hash='inside';",
  "await LuxrajCMS.ready;",
  "const input=document.getElementById('file');",
  "input.addEventListener('change', async () => {",
  "try { if(await input.files[0].text()!=='fixture') throw Error('input bytes');",
  "const a=document.createElement('a'); a.download='out.txt';",
  "a.href=URL.createObjectURL(new Blob(['result'],{type:'text/plain'})); a.click(); URL.revokeObjectURL(a.href);",
  "LuxrajCMS.log('fixture-ok'); } catch(e) { LuxrajCMS.log('FAIL '+e.message); } });",
  "input.click();",
  "} catch(e) { LuxrajCMS.log('FAIL '+e.message); }",
  "});",
].join('\n');
const css = '#switch { color: red; }';
const encode = (source: string) => encodeBytes(new TextEncoder().encode(source));

async function test(modular: boolean) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-downloads');
  document.body.append(frame);
  const source = '<!doctype html><html><head>' + (modular ? '<link rel="stylesheet" href="style.css"><script src="app.js" defer></script>' : '<style>' + css + '</style><script>' + script + '</script>') +
    '</head><body><button id="switch" onclick="toggleTheme()">Theme</button><input id="file" type="file"></body></html>';
  const entry = { name: 'index.html', kind: 'html' as const, mime: 'text/html', blob: '', contents: encode(source) };
  const dependencies = modular ? [
    { name: 'style.css', kind: 'css' as const, mime: 'text/css', blob: '', contents: encode(css) },
    { name: 'app.js', kind: 'js' as const, mime: 'text/javascript', blob: '', contents: encode(script) }
  ] : [];
  const bundle: NativeBundle = { app: { id: 'fixture', name: 'Browser fixture', repositoryId: 1, branch: 'main', folder: 'apps/fixture', description: '', revision: '', assets: [entry, ...dependencies] }, files: [entry, ...dependencies] };
  let session: ReturnType<typeof connectSandbox> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Browser fixture did not complete')), 8000);
      let logged = false, downloaded = false;
      function finish() { if (logged && downloaded) { clearTimeout(timeout); resolve(); } }
      session = connectSandbox(frame, prepareAppDocument(bundle), { input: 'repository', output: 'draft' }, async message => {
        const data = message as { type?: string; message?: string; id?: number; output?: {name: string; data: Blob} };
        try {
          if (data.type === 'app-log') {
            if (data.message === 'fixture-ok') { logged = true; finish(); }
            else if (data.message?.startsWith('FAIL')) throw new Error(data.message);
          }
          if (data.type === 'native-pick') session?.send({ type: 'native-files', id: data.id, files: [new File(['fixture'], 'input.txt')] });
          if (data.type === 'download') {
            check(data.output?.name === 'out.txt', 'download name');
            check(await data.output?.data.text() === 'result', 'download bytes');
            downloaded = true; finish();
          }
        } catch (error) { clearTimeout(timeout); reject(error); }
      }, () => {});
    });
    check(!document.documentElement.classList.contains('dark'), 'host theme changed');
    check(location.hash === '', 'host route changed');
  } finally { session?.close(); frame.remove(); }
}

async function directoryTest() {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-downloads');
  document.body.append(frame);
  const files = new Map<string, Blob>();
  const source = `<!doctype html><input id="picker" type="file" webkitdirectory><script>
    const picker = document.getElementById('picker');
    picker.onchange = async () => {
      try {
        if (picker.files[0].webkitRelativePath !== 'fixture/nested/input.txt') throw Error('relative input path');
        const folder = await showDirectoryPicker({ mode: 'readwrite' });
        const nested = await folder.getDirectoryHandle('nested', { create: true });
        const assets = await nested.getDirectoryHandle('assets', { create: true });
        const output = await assets.getFileHandle('output.txt', { create: true });
        const stream = await output.createWritable();
        await stream.write('nested ');
        await stream.write(new Blob(['file']));
        await stream.close();
        LuxrajCMS.log('folder-ok');
      } catch (error) { LuxrajCMS.log('FAIL ' + error.message); }
    };
    LuxrajCMS.ready.then(() => picker.click());
  </script>`;
  let session: ReturnType<typeof connectSandbox> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Directory output fixture did not complete')), 8000);
      session = connectSandbox(frame, source, { input: 'draft', output: 'draft', directories: true }, async message => {
        const value = message as { type: string; id: number; root: number; path: string[]; directory: boolean; data: Blob; message: string };
        try {
          if (value.type === 'native-pick') {
            check(value.directory, 'expected a directory input request');
            session?.send({ type: 'native-files', id: value.id, files: [new File(['input'], 'input.txt')],
              relativePaths: ['fixture/nested/input.txt'] });
          }
          if (value.type === 'directory-pick') session?.send({ type: 'directory-result', id: value.id, value: { root: 100, name: 'Fixture' } });
          if (value.type === 'directory-mkdir' || value.type === 'directory-write') {
            check(value.root === 100, 'wrong scoped output folder');
            if (value.type === 'directory-write') files.set(value.path.join('/'), value.data);
            session?.send({ type: 'directory-result', id: value.id });
          }
          if (value.type === 'app-log' && value.message.startsWith('FAIL')) throw new Error(value.message);
          if (value.type === 'app-log' && value.message === 'folder-ok') {
            check(await files.get('nested/assets/output.txt')?.text() === 'nested file', 'nested output path or bytes');
            clearTimeout(timer);
            resolve();
          }
        } catch (error) { clearTimeout(timer); reject(error); }
      }, () => {});
    });
  } finally { session?.close(); frame.remove(); }
}

async function storageTest() {
  const app: StorageScope = ['test-user', 'app-engine', 'fixture'];
  const control: StorageScope = ['test-user', 'website-controls', 'fixture'];
  const other: StorageScope = ['other-user', 'app-engine', 'fixture'];
  const isolated: StorageScope = ['test-user', 'app-engine', 'other'];
  const scopes = [app, control, other, isolated];
  for (const scope of scopes) removeSandboxStorage(scope);
  const attack = '</scr' + 'ipt><scr' + 'ipt>throw Error("injected")</scr' + 'ipt>';
  // The fixture itself uses no CMS APIs. It runs before the bridge handshake.
  async function launch(scope: StorageScope, code: string, mode: 'internal' | 'local' | { input: 'local'; output: 'draft' }, verify: () => boolean) {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-downloads');
    document.body.append(frame);
    let session: ReturnType<typeof connectSandbox> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Storage fixture timed out')), 8000);
        function receive(event: MessageEvent) {
          if (event.source !== frame.contentWindow || event.data?.fixture !== 'storage') return;
          if (event.data.error) { clearTimeout(timer); window.removeEventListener('message', receive); reject(new Error(event.data.error)); return; }
          const poll = () => {
            if (verify()) { clearTimeout(timer); window.removeEventListener('message', receive); resolve(); }
            else setTimeout(poll, 20);
          };
          poll();
        }
        window.addEventListener('message', receive);
        const source = '<!doctype html><script>try{' + code +
          ';parent.postMessage({fixture:"storage"},"*");}catch(e){parent.postMessage({fixture:"storage",error:String(e)},"*");}</'+'script>';
        session = connectSandbox(frame, source, mode, message => {
          const value = message as { type?: string; message?: string };
          if (value.type === 'bridge-error') { clearTimeout(timer); window.removeEventListener('message', receive); reject(new Error(value.message)); }
        }, () => {}, () => [], scope);
      });
    } finally { session?.close(); frame.remove(); }
  }
  const get = (scope: StorageScope, key: string) => new Map(readStorage(scope).entries).get(key);
  try {
    localStorage.setItem(storageKey(app), JSON.stringify([['script', attack]]));
    await launch(app, 'if(!localStorage.getItem("script").includes("injected"))throw Error("startup seed");' +
      'localStorage.setItem("theme","dark");localStorage.count=100;localStorage.setItem("json",JSON.stringify({enabled:true}));' +
      'localStorage.setItem("__proto__","safe");localStorage.setItem("temporary","yes");delete localStorage.temporary;' +
      'if(localStorage.count!=="100"||localStorage.getItem("missing")!==null||localStorage.length!==5)throw Error("sync semantics");' +
      'if(!Object.keys(localStorage).includes("theme")||Storage.prototype.getItem.call(localStorage,"__proto__")!=="safe")throw Error("enumeration");' +
      'if(localStorage.key(0)!=="script")throw Error("key order");localStorage.setItem("finished","yes");' +
      'let blocked=false;try{void parent.localStorage.length}catch{blocked=true}if(!blocked)throw Error("parent access");',
      { input: 'local', output: 'draft' }, () => get(app,'finished') === 'yes' && get(app,'json') === '{"enabled":true}' && get(app,'__proto__') === 'safe' && !get(app,'temporary'));
    await launch(app, 'if(localStorage.getItem("theme")!=="dark"||JSON.parse(localStorage.json).enabled!==true||localStorage.count!=="100")throw Error("reopen");localStorage.removeItem("count")',
      { input: 'local', output: 'draft' }, () => get(app,'count') === undefined);
    await launch(control, 'if(localStorage.length!==0)throw Error("module isolation");localStorage.theme="light"', 'local', () => get(control,'theme') === 'light');
    await launch(control, 'if(localStorage.theme!=="light")throw Error("control reopen");localStorage.clear()', 'internal', () => readStorage(control).entries.length === 0);
    await launch(other, 'if(localStorage.length!==0)throw Error("user isolation")', 'internal', () => true);
    await launch(isolated, 'if(localStorage.length!==0)throw Error("app isolation")', 'internal', () => true);
    check(get(app,'theme') === 'dark', 'other app clear affected original');
    await launch(app, 'let denied=false;try{localStorage.setItem("oversize","x".repeat(1024*1024))}catch(e){denied=e.name==="QuotaExceededError"}if(!denied)throw Error("quota");localStorage.clear()',
      { input: 'local', output: 'draft' }, () => readStorage(app).entries.length === 0);
  } finally { for (const scope of scopes) removeSandboxStorage(scope); }
}

async function indexedDBTest() {
  const app: StorageScope = ['browser-idb-test', 'app-engine', 'fixture'];
  const control: StorageScope = ['browser-idb-test', 'website-controls', 'fixture'];
  const other: StorageScope = ['another-idb-user', 'app-engine', 'fixture'];
  const scopes = [app, control, other];
  const root = await navigator.storage.getDirectory();
  const folder = await root.getDirectoryHandle('sandbox-idb-fixture', { create: true });
  const handles = await Promise.all(Array.from({ length: 100 }, (_, i) => folder.getFileHandle('file-' + i + '.txt', { create: true })));
  const writer = await handles[0].createWritable(); await writer.write('original'); await writer.close();
  const browser = window as unknown as Record<string, unknown>;
  const originalOpen = browser.showOpenFilePicker;
  const originalDirectory = browser.showDirectoryPicker;
  browser.showOpenFilePicker = async () => handles;
  browser.showDirectoryPicker = async () => folder;
  const helpers = [
    'const request = r => new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});',
    'const done = tx => new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error)});',
    'function open(version){const r=indexedDB.open("settings",version);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains("prefs"))r.result.createObjectStore("prefs");if(!r.result.objectStoreNames.contains("items")){const s=r.result.createObjectStore("items",{keyPath:"id"});s.createIndex("byName","name")}};return request(r)}',
  ].join('\n');
  async function launch(scope: StorageScope, code: string, mode: 'local' | { input: 'local'; output: 'local' }) {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-downloads');
    document.body.append(frame);
    let session: ReturnType<typeof connectSandbox> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error('IndexedDB/filesystem fixture timed out')), 15000);
        function finish(error?: Error) {
          clearTimeout(timer); window.removeEventListener('message', receive);
          if (error) reject(error); else resolve();
        }
        function receive(event: MessageEvent) {
          if (event.source !== frame.contentWindow || event.data?.fixture !== 'idb') return;
          finish(event.data.error ? new Error(event.data.error) : undefined);
        }
        window.addEventListener('message', receive);
        const source = '<!doctype html><script>(async()=>{try{' + helpers + '\n' + code +
          ';parent.postMessage({fixture:"idb"},"*")}catch(e){parent.postMessage({fixture:"idb",error:String(e)+" "+e.stack},"*")}})()</'+'script>';
        session = connectSandbox(frame, source, mode, message => {
          const value = message as { type?: string; message?: string };
          if (value.type === 'bridge-error') finish(new Error(value.message));
          if (value.type === 'app-log' && value.message) finish(new Error(value.message));
        }, () => {}, () => [], scope, {
          appName: 'Browser fixture', canRead: () => true, canWrite: () => true,
          // Actual OS picker interaction is a manual acceptance test. CI supplies real origin-private handles.
          show: picker => { if (picker) queueMicrotask(picker.choose); },
        });
      });
    } finally { session?.close(); frame.remove(); }
  }
  const cleanup = async () => {
    for (const scope of scopes) {
      const name = storageKey(scope) + ':idb:settings';
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = () => resolve(); request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Fixture database remained open'));
      });
      removeSandboxStorage(scope);
    }
  };
  try {
    await cleanup();
    await launch(app, [
      'const db=await open(1);if(!(db instanceof IDBDatabase)||db.name!=="settings"||db.objectStoreNames.length!==2)throw Error("schema");',
      'const handles=await showOpenFilePicker({multiple:true});if(handles.length!==100||!(handles[0] instanceof FileSystemFileHandle))throw Error("file selection");',
      'const folder=await showDirectoryPicker({mode:"readwrite"});if(folder.kind!=="directory")throw Error("folder");',
      'const tx=db.transaction(["prefs","items"],"readwrite");const completed=done(tx);',
      'const prefs=tx.objectStore("prefs");prefs.put({theme:"dark",nested:{handles},folder},"config");',
      'const items=tx.objectStore("items");items.add({id:1,name:"a"});items.add({id:2,name:"b"});await completed;',
      'const read=db.transaction("items");const rd=done(read);const list=await request(read.objectStore("items").index("byName").getAll(IDBKeyRange.bound("a","b")));if(list.length!==2)throw Error("index");await rd;',
      'const cursorTx=db.transaction("items");const cd=done(cursorTx);const cursorReq=cursorTx.objectStore("items").openCursor();',
      'const seen=[];await new Promise((resolve,reject)=>{cursorReq.onerror=()=>reject(cursorReq.error);cursorReq.onsuccess=()=>{const c=cursorReq.result;if(!c){resolve();return}seen.push(c.value.name);c.continue()}});await cd;if(seen.join(",")!=="a,b")throw Error("cursor");',
      'db.close();',
    ].join('\n'), {input:'local',output:'local'});
    const updated = await handles[0].createWritable(); await updated.write('changed by parent'); await updated.close();
    await launch(app, [
      'const db=await open(1);const tx=db.transaction("prefs");const completed=done(tx);const config=await request(tx.objectStore("prefs").get("config"));await completed;',
      'if(config.theme!=="dark"||config.nested.handles.length!==100||!(config.folder instanceof FileSystemDirectoryHandle))throw Error("stored handles");',
      'const restored=await Promise.all(config.nested.handles.map(h=>h.getFile()));if(restored.length!==100||await restored[0].text()!=="changed by parent")throw Error("fresh contents");',
      'let entries=0;for await(const [name,handle] of config.folder.entries())entries++;if(entries!==100)throw Error("directory restore");',
      'for(let round=0;round<3;round++){let count=0;for await(const [name,handle] of config.folder.entries()){const again=await config.folder.getFileHandle(name);if(again!==handle||!await again.isSameEntry(handle))throw Error("native entry reference reuse");count++}if(count!==100)throw Error("repeat scan")}',
      'const output=await config.folder.getFileHandle("file-0.txt");const writer=await output.createWritable();await writer.write("updated by sandbox");await writer.close();',
      'const tx2=db.transaction("prefs","readwrite");const aborted=new Promise(resolve=>tx2.onabort=resolve);tx2.objectStore("prefs").put("not saved","abort");tx2.abort();await aborted;db.close();',
      'const upgraded=await open(2);if(upgraded.version!==2)throw Error("version");const tx3=upgraded.transaction("prefs");const td=done(tx3);if(await request(tx3.objectStore("prefs").get("abort"))!==undefined)throw Error("abort persisted");await td;upgraded.close();',
      'const names=await indexedDB.databases();if(names.length!==1||names[0].name!=="settings")throw Error("database scope");',
    ].join('\n'), {input:'local',output:'local'});
    check(await (await handles[0].getFile()).text() === 'updated by sandbox', 'local output not written');
    await launch(control, 'const db=await open(1);const tx=db.transaction("prefs","readwrite");const completed=done(tx);tx.objectStore("prefs").put("control","config");await completed;db.close()', 'local');
    await launch(control, 'const db=await open(1);const tx=db.transaction("prefs");const completed=done(tx);if(await request(tx.objectStore("prefs").get("config"))!=="control")throw Error("control reopen");await completed;db.close()', 'local');
    await launch(other, 'if((await indexedDB.databases()).length!==0)throw Error("cross user database");const db=await open(1);const tx=db.transaction("prefs");const completed=done(tx);if(await request(tx.objectStore("prefs").get("config"))!==undefined)throw Error("cross user data");await completed;db.close()', 'local');
  } finally {
    browser.showOpenFilePicker = originalOpen;
    browser.showDirectoryPicker = originalDirectory;
    await cleanup();
    await root.removeEntry('sandbox-idb-fixture', { recursive: true });
  }
}

(async () => {
  try {
    await test(false);
    await test(true);
    await directoryTest();
    await storageTest();
    await indexedDBTest();
    document.body.dataset.result = 'pass';
    document.getElementById('result')!.textContent = 'PASS: monolithic and modular application execution, file bridge, directory input, nested output and transparent localStorage, IndexedDB and 100 remembered filesystem handles.';
  } catch (error) {
    document.body.dataset.result = 'fail';
    document.getElementById('result')!.textContent = String(error);
  }
})();
