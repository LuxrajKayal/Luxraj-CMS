import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const chrome = process.env.CHROME_BIN || (process.platform === 'win32'
  ? join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe') : 'google-chrome');
const profile = await mkdtemp(join(tmpdir(), 'luxraj-app-engine-test-'));
const url = 'http://127.0.0.1:4173/Luxraj-CMS/tests/app-engine-browser.html';
const child = spawn(chrome, ['--headless', '--remote-debugging-port=0', '--disable-gpu',
  '--disable-background-networking', '--disable-dev-shm-usage', ...(process.env.CI ? ['--no-sandbox'] : []), '--no-first-run', '--user-data-dir=' + profile, 'about:blank'],
{ windowsHide: true, stdio: 'ignore' });
let childError;
child.on('error', error => { childError = error; });
let socket;
try {
  let port;
  for (let attempt = 0; attempt < 100 && !port; attempt++) {
    if (childError) throw childError;
    port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0];
    if (!port) await delay(100);
  }
  if (!port) throw new Error('Chrome did not start.');
  const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const page = tabs.find(tab => tab.type === 'page' && tab.url === 'about:blank');
  if (!page) throw new Error('Chrome did not expose its isolated test tab.');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  const errors = [];
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description);
    if (!message.id) return;
    pending.get(message.id)?.(message.result);
    pending.delete(message.id);
  });
  function command(method, params = {}) {
    const id = ++sequence;
    return new Promise(resolve => {
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  await command('Runtime.enable');
  await command('Page.navigate', { url });
  for (let attempt = 0; attempt < 450; attempt++) {
    const response = await command('Runtime.evaluate', {
      expression: '[document.body?.dataset.result, document.getElementById("result")?.textContent]', returnByValue: true,
    });
    const [status, text] = response?.result?.value ?? [];
    if (status === 'pass') { console.log(text); break; }
    if (status === 'fail' || attempt === 449) throw new Error(text + '\n' + errors.filter(Boolean).join('\n'));
    await delay(100);
  }
} finally {
  socket?.close();
  child.kill();
}
