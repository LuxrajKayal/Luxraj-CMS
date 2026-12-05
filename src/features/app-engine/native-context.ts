/** Compatibility for trusted classic scripts, not a JavaScript security boundary. */
export function nativeContext(host: HTMLElement, root: ShadowRoot, key: string, signal: AbortSignal, ports: {
  open(input: HTMLInputElement): boolean; download(anchor: HTMLAnchorElement): boolean; log(message: string): void;
}) {
  const html = document.createElement('html'), head = document.createElement('head'), body = document.createElement('body');
  html.append(head, body); root.append(html);
  let ready: DocumentReadyState = 'loading', title = '';
  let url = new URL('/native-app/' + encodeURIComponent(key) + '/', window.location.origin);
  const trail = [{ href: url.href, state: null as unknown }]; let index = 0;
  const warn = (error: unknown) => ports.log(error instanceof Error ? error.message : String(error));
  function scrollToHash() {
    const viewport = host.parentElement;
    if (!viewport) return;
    let id = url.hash.slice(1); try { id = decodeURIComponent(id); } catch { /* Keep original. */ }
    const target = root.getElementById(id);
    if (target) viewport.scrollTop += target.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    else if (!id || id === 'top') viewport.scrollTop = 0;
  }
  function updateURL(value: string, replace = false, state: unknown = null, emit = true) {
    const old = url.href;
    const next = new URL(value, old);
    if (!['http:', 'https:'].includes(next.protocol) || next.origin !== url.origin) { ports.log('Navigation outside the application was blocked.'); return; }
    url = next;
    const item = { href: next.href, state };
    if (replace) trail[index] = item;
    else { trail.splice(index + 1); trail.push(item); index++; }
    if (emit && new URL(old).hash !== next.hash) {
      scrollToHash(); root.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: old, newURL: next.href }));
    }
  }
  function moveHistory(delta = 0) {
    const next = index + delta;
    if (next < 0 || next >= trail.length || next === index) return;
    const old = url.href; index = next; url = new URL(trail[index].href);
    root.dispatchEvent(new PopStateEvent('popstate', { state: trail[index].state }));
    if (new URL(old).hash !== url.hash) { scrollToHash(); root.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: old, newURL: url.href })); }
  }
  const location = new Proxy(Object.create(null) as Record<string, unknown>, {
    get(_target, prop) {
      if (prop === 'assign') return (value: string) => updateURL(value);
      if (prop === 'replace') return (value: string) => updateURL(value, true);
      if (prop === 'reload') return () => ports.log('Application reload is not supported; close and reopen the app.');
      if (prop === 'toString' || prop === Symbol.toPrimitive) return () => url.href;
      return Reflect.get(url, prop, url);
    }, set(_target, prop, value) {
      if (prop === 'href') updateURL(String(value));
      else { const next = new URL(url.href); Reflect.set(next, prop, value, next); updateURL(next.href); }
      return true;
    },
  });
  const history = { get length() { return trail.length; }, get state() { return trail[index].state; },
    pushState: (state: unknown, _title: string, value?: string) => updateURL(value ?? url.href, false, state, false),
    replaceState: (state: unknown, _title: string, value?: string) => updateURL(value ?? url.href, true, state, false),
    back: () => moveHistory(-1), forward: () => moveHistory(1), go: moveHistory };
  function storage(store: Storage) {
    const prefix = 'luxraj:native-app-storage:' + encodeURIComponent(key) + ':';
    const keys = () => Array.from({ length: store.length }, (_, i) => store.key(i)!).filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length));
    const api = { get length() { return keys().length; }, key: (i: number) => keys()[i] ?? null,
      getItem: (name: string) => store.getItem(prefix + name), setItem: (name: string, value: string) => store.setItem(prefix + name, String(value)),
      removeItem: (name: string) => store.removeItem(prefix + name), clear: () => keys().forEach(name => store.removeItem(prefix + name)) };
    return new Proxy(api, { get(target, prop) { return prop in target ? Reflect.get(target, prop) : typeof prop === 'string' ? api.getItem(prop) ?? undefined : undefined; },
      set(target, prop, value) { if (typeof prop === 'string' && !(prop in target)) api.setItem(prop, value); return true; },
      deleteProperty(_target, prop) { if (typeof prop === 'string') api.removeItem(prop); return true; } });
  }
  type Listener = EventListenerOrEventListenerObject;
  const add = (target: EventTarget, type: string, listener: Listener, options?: boolean | AddEventListenerOptions) => {
    if (!listener || signal.aborted) return;
    target.addEventListener(type, listener, options);
    signal.addEventListener('abort', () => target.removeEventListener(type, listener, options), { once: true });
  };
  function observer(Observer: typeof MutationObserver) {
    return class extends Observer { constructor(callback: MutationCallback) { super(callback); signal.addEventListener('abort', () => this.disconnect(), { once: true }); } };
  }
  function navigateLink(anchor: HTMLAnchorElement) {
    const href = anchor.getAttribute('href');
    if (href == null) return;
    if (href.startsWith('#')) { updateURL(href); scrollToHash(); }
    else if (anchor.target === '_blank' && /^https?:\/\//i.test(href)) window.open(href, '_blank', 'noopener,noreferrer');
    else ports.log('Navigation outside the application was blocked.');
  }
  const patched = new WeakSet<Element>();
  function patch<T extends Element>(element: T): T {
    if (patched.has(element)) return element; patched.add(element);
    if (element instanceof HTMLInputElement) {
      const click = element.click.bind(element); element.click = () => { if (element.type !== 'file' || root.contains(element) || !ports.open(element)) click(); };
      if (typeof element.showPicker === 'function') { const show = element.showPicker.bind(element); element.showPicker = () => { if (element.type !== 'file' || !ports.open(element)) show(); }; }
    } else if (element instanceof HTMLAnchorElement) {
      const click = element.click.bind(element); element.click = () => {
        if (root.contains(element)) click();
        else if (element.hasAttribute('download')) { if (!ports.download(element)) click(); }
        else navigateLink(element);
      };
    } else if (element instanceof HTMLFormElement) element.submit = () => ports.log('Native form navigation was blocked.');
    return element;
  }
  const fields = Object.create(null) as Record<PropertyKey, any>;
  const docFields = Object.create(null) as Record<PropertyKey, any>;
  let scope: any;
  const doc = new Proxy(docFields, {
    get(target, prop) { if (prop === 'readyState') return ready; if (prop === 'title') return title;
      if (['URL', 'documentURI', 'baseURI'].includes(String(prop))) return url.href;
      if (prop === 'location') return location; if (prop === 'defaultView') return scope;
      if (prop === 'activeElement') return root.activeElement; if (prop === 'styleSheets') return root.styleSheets;
      return Reflect.get(target, prop); },
    set(target, prop, value) { if (prop === 'title') title = String(value); else if (prop === 'location') updateURL(String(value));
      else setField(target, prop, value, root); return true; },
  });
  function setField(target: Record<PropertyKey, any>, prop: PropertyKey, value: any, eventTarget: EventTarget) {
    if (typeof prop === 'string' && /^on[a-z]+$/.test(prop)) {
      const type = prop.slice(2); if (typeof target[prop] === 'function') eventTarget.removeEventListener(type, target[prop]);
      if (typeof value === 'function') add(eventTarget, type, value);
    }
    return Reflect.set(target, prop, value);
  }
  Object.assign(docFields, { documentElement: html, head, body, scrollingElement: body, compatMode: 'CSS1Compat',
    querySelector: root.querySelector.bind(root), querySelectorAll: root.querySelectorAll.bind(root), getElementById: root.getElementById.bind(root),
    getElementsByClassName: html.getElementsByClassName.bind(html), getElementsByTagName: (tag: string) => root.querySelectorAll(tag),
    getElementsByName: (name: string) => Array.from(root.querySelectorAll('[name]')).filter(el => el.getAttribute('name') === name),
    createElement: (tag: string, options?: ElementCreationOptions) => patch(document.createElement(tag, options)),
    createElementNS: document.createElementNS.bind(document), createTextNode: document.createTextNode.bind(document),
    createDocumentFragment: document.createDocumentFragment.bind(document), createComment: document.createComment.bind(document),
    createRange: document.createRange.bind(document), createTreeWalker: document.createTreeWalker.bind(document),
    importNode: document.importNode.bind(document), contains: root.contains.bind(root),
    addEventListener: (type: string, listener: Listener, options?: boolean | AddEventListenerOptions) => add(root, type, listener, options),
    removeEventListener: root.removeEventListener.bind(root), dispatchEvent: root.dispatchEvent.bind(root) });
  const windowTarget = (type: string) => ['resize', 'orientationchange', 'online', 'offline'].includes(type) ? window : root;
  Object.assign(fields, { document: doc, history, localStorage: storage(window.localStorage), sessionStorage: storage(window.sessionStorage),
    MutationObserver: observer(MutationObserver),
    addEventListener: (type: string, listener: Listener, options?: boolean | AddEventListenerOptions) => add(windowTarget(type), type, listener, options),
    removeEventListener: (type: string, listener: Listener, options?: boolean | EventListenerOptions) => windowTarget(type).removeEventListener(type, listener, options),
    dispatchEvent: root.dispatchEvent.bind(root),
    requestAnimationFrame: (callback: FrameRequestCallback) => { const id = window.requestAnimationFrame(time => { if (!signal.aborted) callback(time); }); signal.addEventListener('abort', () => window.cancelAnimationFrame(id), { once: true }); return id; },
  });
  scope = new Proxy(fields, {
    has(_target, prop) { return typeof prop === 'string' && !prop.startsWith('__luxraj_') && prop !== 'event'; },
    get(target, prop) {
      if (prop === Symbol.unscopables) return undefined;
      if (['window', 'self', 'globalThis', 'parent', 'top', 'frames'].includes(String(prop))) return scope;
      if (prop === 'location') return location;
      if (Reflect.has(target, prop)) return Reflect.get(target, prop);
      const value = Reflect.get(window, prop, window);
      return typeof value === 'function' && /^[a-z]/.test(String(prop)) ? value.bind(window) : value;
    }, set(target, prop, value) { if (prop === 'location') updateURL(String(value)); else setField(target, prop, value, windowTarget(String(prop).slice(2))); return true; },
  });
  function expose(name: string, get: () => unknown, set?: (value: unknown) => void) {
    if (['document', 'window', 'self', 'globalThis', 'location', 'history', 'localStorage', 'sessionStorage', 'root', 'cms'].includes(name)) return;
    Object.defineProperty(fields, name, { configurable: true, enumerable: true, get, set });
  }
  function prepare(element: Element) {
    patch(element);
    for (const attr of Array.from(element.attributes)) {
      if (!/^on[a-z]+$/i.test(attr.name)) continue;
      const name = attr.name.toLowerCase(), source = attr.value; element.removeAttribute(attr.name);
      try {
        const run = new Function('__luxraj_scope__', 'event', 'with(__luxraj_scope__){' + source + '\n}');
        Reflect.set(element, name, function(this: Element, event: Event) {
          try { if (run.call(this, scope, event) === false) event.preventDefault(); } catch (error) { warn(error); }
        });
      } catch (error) { warn(error); }
    }
  }
  function scan(node: Node) { if (node instanceof Element) { prepare(node); node.querySelectorAll('*').forEach(prepare); } }
  const changes = new MutationObserver(records => { for (const record of records) { if (record.type === 'attributes') { if (record.target instanceof Element) prepare(record.target); } else record.addedNodes.forEach(scan); } });
  changes.observe(root, { childList: true, subtree: true, attributes: true });
  signal.addEventListener('abort', () => changes.disconnect(), { once: true });
  for (const type of ['click', 'change', 'input', 'submit', 'keydown', 'keyup', 'pointerdown', 'pointerup', 'error', 'load']) {
    root.addEventListener(type, event => {
      event.composedPath().forEach(node => { if (node instanceof Element && root.contains(node)) prepare(node); });
      if (type === 'submit') event.preventDefault();
      if (type === 'click' && !event.defaultPrevented) {
        const link = event.composedPath().find(node => node instanceof HTMLAnchorElement && node.hasAttribute('href') && !node.hasAttribute('download'));
        if (link instanceof HTMLAnchorElement) { event.preventDefault(); if (!link.onclick) navigateLink(link); }
      }
    }, { capture: true, signal });
    root.addEventListener(type, event => { event.stopPropagation(); }, { signal });
  }
  return { scope, fields, expose, html, head, body,
    install(parsed: Document) { title = parsed.title; for (const [from, to] of [[parsed.documentElement, html], [parsed.body, body]]) {
      for (const attr of Array.from(from.attributes)) to.setAttribute(attr.name, attr.value);
    } body.append(...Array.from(parsed.body.childNodes)); scan(html); },
    ready() { ready = 'interactive'; root.dispatchEvent(new Event('readystatechange')); root.dispatchEvent(new Event('DOMContentLoaded')); ready = 'complete'; root.dispatchEvent(new Event('readystatechange')); root.dispatchEvent(new Event('load')); },
  };
}
