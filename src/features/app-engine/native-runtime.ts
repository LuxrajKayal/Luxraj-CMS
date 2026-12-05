import { parse } from 'acorn';
import { decodeBytes } from '../../../supabase/functions/_shared/file-bytes';
import type { NativeBundle } from '../../../supabase/functions/_shared/native-app-contracts';

type Ports = {
  open(input: HTMLInputElement): boolean;
  capture(file: () => Promise<Blob>, name: string): boolean;
  dirty(value: boolean): void;
  log(message: string): void;
};
type Cleanup = () => void;
type Mount = (root: ShadowRoot, cms: object) => void | Cleanup | Promise<void | Cleanup>;
type Module = { mount?: Mount };

export function startNativeApp(host: HTMLElement, bundle: NativeBundle, ports: Ports) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const root = host.attachShadow({ mode: 'open' });
  const urls = new Set<string>();
  const sourceNames = new Set<string>();
  const scripts = new Set<HTMLScriptElement>();
  const mounted = new Set<Mount>();
  const cleanup: Cleanup[] = [];
  const makeUrl = (blob: Blob) => {
    const url = URL.createObjectURL(blob);
    urls.add(url);
    return url;
  };
  const onCleanup = (dispose: Cleanup) => {
    if (signal.aborted) dispose();
    else cleanup.push(dispose);
  };
  function caught(error: unknown) { ports.log(error instanceof Error ? error.message : String(error)); }
  function report(...args: unknown[]) {
    ports.log(args.map(value => value instanceof Error ? value.message : typeof value === 'string' ? value : String(value)).join(' '));
  }
  function download(anchor: HTMLAnchorElement) {
    if (signal.aborted || !/^(blob:|data:)/i.test(anchor.href)) return false;
    // Start the fetch before returning to apps that revoke their temporary URL immediately.
    return ports.capture(() => fetch(anchor.href, { signal }).then(response => {
      if (!response.ok) throw new Error('Download data unavailable.');
      return response.blob();
    }), anchor.download || 'download');
  }
  function saveFile(blob: Blob, name: string) {
    if (signal.aborted) return;
    if (ports.capture(() => Promise.resolve(blob), name)) return;
    const anchor = document.createElement('a');
    const url = makeUrl(blob);
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    const release = window.setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); }, 30_000);
    onCleanup(() => window.clearTimeout(release));
  }
  function openFile(input: HTMLInputElement) {
    if (!signal.aborted && !ports.open(input)) input.click();
  }
  function schedule(repeat: boolean, callback: () => void, delay?: number) {
    const run = () => { if (!signal.aborted) try { callback(); } catch (failure) { caught(failure); } };
    const id = repeat ? window.setInterval(run, delay) : window.setTimeout(run, delay);
    onCleanup(() => { if (repeat) window.clearInterval(id); else window.clearTimeout(id); });
    return id;
  }
  const logger = { log: report, info: report, warn: (...args: unknown[]) => report('Warning', ...args), error: (...args: unknown[]) => report('Error', ...args) };
  const cms = { signal, root, onCleanup, openFile, saveFile, download(anchor: HTMLAnchorElement) {
    if (!signal.aborted && !download(anchor)) anchor.click();
  }, setDirty(value: boolean) { if (!signal.aborted) ports.dirty(value); },
  log: report, console: logger, setTimeout: (run: () => void, delay?: number) => schedule(false, run, delay),
  setInterval: (run: () => void, delay?: number) => schedule(true, run, delay) };

  root.addEventListener('click', event => {
    const target = event.composedPath().find(node => node instanceof HTMLInputElement && node.type === 'file');
    if (target instanceof HTMLInputElement && !target.disabled && ports.open(target)) event.preventDefault();
  }, { capture: true, signal });
  root.addEventListener('click', event => {
    if (event.defaultPrevented) return;
    const target = event.composedPath().find(node => node instanceof HTMLAnchorElement && node.hasAttribute('download'));
    if (target instanceof HTMLAnchorElement && download(target)) event.preventDefault();
  }, { signal });
  root.addEventListener('change', event => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'file' && event.isTrusted) {
      ports.log('Local file selection completed.');
    }
  }, { signal });
  window.addEventListener('error', event => {
    if (urls.has(event.filename) || sourceNames.has(event.filename) || [...scripts].some(script => script.src === event.filename)) {
      caught(event.error ?? event.message);
    }
  }, { signal });

  const assets = new Map(bundle.files.map(file => [file.name, file]));
  const content = (name: string) => new TextDecoder().decode(decodeBytes(assets.get(name)!.contents));
  const entry = bundle.files.find(file => file.kind === 'html');
  const externalUrl = (reference: string) => {
    if (!/^(https?:)?\/\//i.test(reference.trim())) return undefined;
    return new URL(reference, window.location.href).href;
  };
  function localName(reference: string) {
    try {
      const name = decodeURIComponent(reference.trim().replace(/^\.\//, '').split(/[?#]/)[0]);
      return assets.has(name) ? name : undefined;
    } catch { return undefined; }
  }
  function assetUrl(name: string) {
    const file = assets.get(name)!;
    return makeUrl(new Blob([decodeBytes(file.contents)], { type: file.mime }));
  }
  const cssSource = (css: string) => css
    .replace(/(^|[{},])([ \t\r\n]*)(?:html|body|:root)(?=[ \t\r\n,{>+~.#:[\]])/g, '$1$2:host')
    .replace(/url\(\s*(["']?)([^)'"]+)\1\s*\)/gi, (whole, _quote, reference: string) => {
      const name = localName(reference);
      return name ? 'url("' + assetUrl(name) + '")' : whole;
    });
  function style(source: string) {
    const element = document.createElement('style');
    element.textContent = cssSource(source);
    root.append(element);
  }
  function externalStyle(url: string) {
    const element = document.createElement('link');
    element.rel = 'stylesheet'; element.href = url;
    element.addEventListener('error', () => ports.log('Could not load stylesheet ' + new URL(url).hostname), { signal });
    root.append(element);
  }
  function loadScript(url: string, source: HTMLScriptElement) {
    return new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url;
      if (source.type.toLowerCase() === 'module') script.type = 'module';
      for (const attribute of ['crossorigin', 'integrity', 'referrerpolicy']) {
        if (source.hasAttribute(attribute)) script.setAttribute(attribute, source.getAttribute(attribute)!);
      }
      scripts.add(script);
      signal.addEventListener('abort', () => resolve(), { once: true });
      script.addEventListener('load', () => resolve(), { once: true, signal });
      script.addEventListener('error', () => reject(new Error('Could not load script ' + new URL(url).hostname)), { once: true, signal });
      document.head.append(script);
    });
  }
  const modules = new Map<string, string>();
  function moduleUrl(source: string, name?: string): string {
    if (name && modules.has(name)) return modules.get(name)!;
    const ast = parse(source, { sourceType: 'module', ecmaVersion: 'latest' });
    const replacements = ast.body.flatMap(node => {
      if (node.type !== 'ImportDeclaration' && node.type !== 'ExportNamedDeclaration' && node.type !== 'ExportAllDeclaration') return [];
      const specifier = node.source;
      if (!specifier || typeof specifier.value !== 'string') return [];
      const dependency = localName(specifier.value);
      if (!dependency || dependency === name || assets.get(dependency)?.kind !== 'js') return [];
      return [{ start: specifier.start, end: specifier.end, value: JSON.stringify(moduleUrl(content(dependency), dependency)) }];
    });
    for (const item of replacements.reverse()) source = source.slice(0, item.start) + item.value + source.slice(item.end);
    const url = makeUrl(new Blob([source], { type: 'text/javascript' }));
    if (name) modules.set(name, url);
    return url;
  }
  async function runScript(script: HTMLScriptElement, loaded: Set<string>) {
    const type = script.type.trim().toLowerCase();
    if (type && !['module', 'text/javascript', 'application/javascript'].includes(type)) return;
    const source = script.getAttribute('src');
    const name = source ? localName(source) : undefined;
    if (name) loaded.add(name);
    if (name && assets.get(name)?.kind !== 'js') throw new Error('Invalid application script dependency.');
    const external = source && externalUrl(source);
    if (type !== 'module' && external) { await loadScript(external, script); return; }
    if (source && !external && !name) throw new Error('Application script dependency is missing.');
    const code = name ? content(name) : script.textContent ?? '';
    let module = type === 'module';
    if (!module && name) {
      try { parse(code, { sourceType: 'script', ecmaVersion: 'latest' }); }
      catch { module = true; }
    }
    let mount: Mount | undefined;
    if (module) {
      if (external && script.hasAttribute('integrity')) await loadScript(external, script);
      if (signal.aborted) return;
      const url = external || moduleUrl(code, name);
      const imported = await import(/* @vite-ignore */ url) as Module;
      mount = imported.mount;
    } else {
      // Classic application scripts use lexical root, CMS services, and managed timers.
      const sourceName = new URL('/native-app/' + encodeURIComponent(bundle.app.id) + '/' +
        encodeURIComponent(name ?? 'embedded-' + sourceNames.size + '.js'), window.location.href).href;
      sourceNames.add(sourceName);
      const run = new Function('root', 'cms', 'console', 'setTimeout', 'setInterval',
        code + '\nreturn typeof mount === "function" ? mount : undefined;\n//# sourceURL=' + sourceName) as (...args: unknown[]) => Mount | undefined;
      mount = run(root, cms, logger, cms.setTimeout, cms.setInterval);
    }
    if (!signal.aborted && mount && !mounted.has(mount)) {
      mounted.add(mount);
      const dispose = await mount(root, cms);
      if (typeof dispose === 'function') onCleanup(dispose);
    }
  }
  async function initialize() {
    if (!entry) throw new Error('The application has no HTML entry file.');
    const parsed = new DOMParser().parseFromString(content(entry.name), 'text/html');
    const defaults = document.createElement('style');
    defaults.textContent = ':host { display:block; min-height:100%; color:initial; font:initial; }';
    root.append(defaults);
    const scriptNodes = [...parsed.querySelectorAll('script')];
    scriptNodes.forEach(script => script.remove());
    const styles = new Set<string>();
    for (const node of parsed.querySelectorAll('style,link[rel~="stylesheet"]')) {
      if (node instanceof HTMLStyleElement) style(node.textContent ?? '');
      else {
        const href = node.getAttribute('href') ?? '';
        const local = localName(href);
        const external = externalUrl(href);
        if (local && assets.get(local)?.kind === 'css') { styles.add(local); style(content(local)); }
        else if (external) externalStyle(external);
      }
      node.remove();
    }
    const css = bundle.files.find(file => file.kind === 'css');
    if (css && !styles.has(css.name)) style(content(css.name));
    for (const attribute of parsed.body.attributes) {
      if (attribute.name === 'class') host.classList.add(...parsed.body.classList);
      else if (['id', 'style', 'dir', 'lang'].includes(attribute.name)) host.setAttribute(attribute.name, attribute.value);
    }
    for (const element of parsed.body.querySelectorAll('[src], [href]')) {
      for (const attribute of ['src', 'href']) {
        const local = localName(element.getAttribute(attribute) ?? '');
        if (local) element.setAttribute(attribute, assetUrl(local));
      }
    }
    root.append(...parsed.body.childNodes);
    const loaded = new Set<string>();
    for (const script of scriptNodes) {
      if (signal.aborted) return;
      await runScript(script, loaded);
    }
    const js = bundle.files.find(file => file.kind === 'js');
    if (js && !loaded.has(js.name) && !signal.aborted) {
      const script = document.createElement('script');
      script.setAttribute('src', js.name);
      if (modules.has(js.name)) script.type = 'module';
      await runScript(script, loaded);
    }
    if (!signal.aborted) ports.log('Application started.');
  }
  return { initialize, dispose() {
    lifetime.abort();
    for (const dispose of cleanup.reverse()) try { dispose(); } catch (error) { caught(error); }
    for (const script of scripts) script.remove();
    for (const url of urls) URL.revokeObjectURL(url);
    host.remove();
    ports.log('Application closed.');
  } };
}
