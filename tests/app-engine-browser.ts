import { createPreferenceSession } from '../src/features/local-preferences/session';
import { preferenceStore, type PreferenceScope, type LocalFile } from '../src/features/local-preferences/store';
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

async function preferenceTest() {
  const app: PreferenceScope = ['browser-test', 'app-engine', 'fixture'];
  const control: PreferenceScope = ['browser-test', 'website-controls', 'fixture'];
  const other: PreferenceScope = ['another-user', 'app-engine', 'fixture'];
  for (const scope of [app, control, other]) await preferenceStore(scope).reset();
  async function launch(scope: PreferenceScope, code: string, legacy = false) {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-downloads');
    document.body.append(frame);
    const controller = new AbortController();
    let session: ReturnType<typeof connectSandbox> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Preference browser fixture timed out')), 8000);
        const service = createPreferenceSession(scope, 'Fixture', controller.signal, message => session?.send(message),
          () => {}, { canWrite: () => false });
        const source = '<!doctype html><script>(async()=>{try{' + code +
          '; const a=document.createElement("a"); a.download="ok.txt"; a.href=URL.createObjectURL(new Blob(["ok"])); a.click();' +
          '}catch(e){const a=document.createElement("a");a.download="fail.txt";a.href=URL.createObjectURL(new Blob([String(e)]));a.click();}})()<\/script>';
        session = connectSandbox(frame, source, legacy ? 'internal' : { input: 'local', output: 'draft' }, async message => {
          if (service.receive(message)) return;
          const data = message as {type?: string; output?: {name: string; data: Blob}};
          if (data.type === 'download') {
            clearTimeout(timer);
            if (data.output?.name === 'ok.txt') resolve();
            else reject(new Error(await data.output?.data.text()));
          }
        }, () => {});
      });
    } finally { controller.abort(); session?.close(); frame.remove(); }
  }
  try {
    await launch(app, 'await LuxrajCMS.preferences.setItem("settings", {theme:"dark", count:100, enabled:true}); await LuxrajCMS.preferences.setItem("tab","files")');
    await launch(app, 'const p=await LuxrajCMS.preferences.getItem("settings"); if(p.theme!=="dark"||p.count!==100||!p.enabled) throw Error("restore"); if(!await LuxrajCMS.preferences.has("tab")) throw Error("missing tab"); await LuxrajCMS.preferences.removeItem("tab"); if(await LuxrajCMS.preferences.has("tab")) throw Error("remove")');
    await launch(control, 'if(await LuxrajCMS.preferences.has("settings")) throw Error("cross module"); await LuxrajCMS.preferences.setItem("settings",{theme:"light"})', true);
    await launch(control, 'const p=await LuxrajCMS.preferences.getAll(); if(p.settings.theme!=="light") throw Error("control restore"); await LuxrajCMS.preferences.clear(); if(await LuxrajCMS.preferences.has("settings")) throw Error("clear")', true);
    await launch(other, 'if(await LuxrajCMS.preferences.has("settings")) throw Error("cross user")');
    check((await preferenceStore(app).get('settings') as {theme: string}).theme === 'dark', 'cleared another scope');
    // Real browser structured-clone support for FileSystemHandle (OPFS avoids OS picker in CI).
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('luxraj-preference-fixture.txt', { create: true });
    const writer = await handle.createWritable();
    await writer.write('first'); await writer.close();
    await preferenceStore(app).saveSelection('input', { kind: 'files', access: 'read', handles: [handle as unknown as LocalFile] });
    const updated = await handle.createWritable(); await updated.write('updated'); await updated.close();
    const remembered = await preferenceStore(app).selection('input');
    check(remembered?.handles[0].kind === 'file', 'handle not restored');
    check(await (await (remembered!.handles[0] as LocalFile).getFile()).text() === 'updated', 'stale file');
    await preferenceStore(app).clear();
    check(!!await preferenceStore(app).selection('input'), 'clearing settings removed handles');
    await preferenceStore(app).forget('input');
    check(!await preferenceStore(app).selection('input'), 'forget failed');
    await root.removeEntry('luxraj-preference-fixture.txt');
  } finally {
    for (const scope of [app, control, other]) await preferenceStore(scope).reset();
  }
}

(async () => {
  try {
    await test(false);
    await test(true);
    await directoryTest();
    await preferenceTest();
    document.body.dataset.result = 'pass';
    document.getElementById('result')!.textContent = 'PASS: monolithic and modular application execution, file bridge, directory input, nested output and isolated persistent preferences.';
  } catch (error) {
    document.body.dataset.result = 'fail';
    document.getElementById('result')!.textContent = String(error);
  }
})();
