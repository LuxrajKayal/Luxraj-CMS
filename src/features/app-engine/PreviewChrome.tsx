import { useEffect } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router';
import { ModuleTopbar } from '../../shared/ui/ModuleChrome';

export function AppTopbar({ title, back }: { title: string; back?: string }) {
  return <ModuleTopbar title={title}>
    <small className="app-engine-preview">Interface preview · Sample data</small>
    {back && <Link className="app-engine-button app-engine-back" to={back}><ArrowLeft size={16} /> Back</Link>}
  </ModuleTopbar>;
}

export function useUnsavedPreview(unsaved: boolean, message: string) {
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
