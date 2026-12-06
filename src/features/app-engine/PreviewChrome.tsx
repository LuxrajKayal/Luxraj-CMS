import { useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router';
import { ModuleTopbar } from '../../shared/ui/ModuleChrome';

export function AppTopbar({ title, back }: { title: string; back?: string }) {
  return <ModuleTopbar title={title}>
    {back && <Link className="app-engine-button app-engine-back" to={back}><ArrowLeft size={16} /> Back</Link>}
  </ModuleTopbar>;
}

export function useUnsavedApp(unsaved: boolean, message: string) {
  useEffect(() => {
    if (!unsaved) return;
    function beforeUnload(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = ''; }
    function onLink(event: MouseEvent) {
      const link = event.target instanceof Element && event.target.closest('a[href]');
      if (link && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && !window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', onLink, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', onLink, true);
    };
  }, [unsaved, message]);
}


// A running iframe has state that cannot be reconstructed from its reported dirty flag.
// Intercept ordinary link navigation only; security-driven route changes must remain unblocked.
export function useRunningAppNavigation(unsaved: boolean) {
  const [destination, setDestination] = useState<{ link: HTMLAnchorElement; href: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const allowed = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => {
    function beforeUnload(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = ''; }
    function onLink(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || link === allowed.current || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
      const url = new URL(link.href, window.location.href);
      if (!['http:', 'https:'].includes(url.protocol) || url.href === window.location.href) return;
      event.preventDefault();
      event.stopPropagation();
      setDestination({ link, href: url.href });
    }
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', onLink, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', onLink, true);
    };
  }, []);
  useEffect(() => {
    if (!destination || !dialog.current) return;
    const element = dialog.current;
    if (typeof element.showModal === 'function') element.showModal();
    else element.setAttribute('open', '');
    return () => { if (typeof element.close === 'function' && element.open) element.close(); };
  }, [destination]);
  function dismiss() { setDestination(undefined); }
  function leave() {
    if (!destination) return;
    const { link, href } = destination;
    dismiss();
    // Replay the original link so React Router and its existing handlers keep their semantics.
    allowed.current = link;
    try {
      if (link.isConnected && link.href === href) link.click();
      else window.location.assign(href);
    } finally { allowed.current = null; }
  }
  return destination ? <dialog className="app-engine-dialog people-confirm" ref={dialog} aria-label="Application session active"
    onCancel={event => { event.preventDefault(); dismiss(); }}>
    <h2>Application session active</h2>
    <p>Leaving this page will end the running application and discard its current progress. Previously saved drafts will remain available.</p>
    {unsaved && <p>Unsaved work or generated outputs may be lost.</p>}
    <p>Open the selected feature in a new tab to keep this application running.</p>
    <div className="app-engine-actions">
      <a className="app-engine-button app-engine-primary" href={destination.href} target="_blank" rel="noopener noreferrer" onClick={dismiss}>Open in New Tab</a>
      <button type="button" className="people-danger" onClick={leave}>End Session and Continue</button>
      <button type="button" autoFocus onClick={dismiss}>Cancel</button>
    </div>
  </dialog> : null;
}
