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

(async () => {
  try {
    await test(false);
    await test(true);
    document.body.dataset.result = 'pass';
    document.getElementById('result')!.textContent = 'PASS: monolithic and modular application DOM, CSS, events, theme, route, file input and output.';
  } catch (error) {
    document.body.dataset.result = 'fail';
    document.getElementById('result')!.textContent = String(error);
  }
})();
