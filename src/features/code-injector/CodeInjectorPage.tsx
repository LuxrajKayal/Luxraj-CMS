import { lazy, Suspense, useState } from 'react';
import { Link, NavLink, useMatch } from 'react-router';
import { PanelLeft } from 'lucide-react';
import { ModulePanel, ModuleTopbar } from '../../shared/ui/ModuleChrome';
import { BranchPicker, useWorkspace } from '../workspace/WorkspaceLayout';
import { BoilerplateGenerator } from './BoilerplateGenerator';
import './code-injector.css';

const SourceInjector = lazy(() => import('./SourceInjector'));

export default function CodeInjectorPage({ independent = false }: { independent?: boolean } = {}) {
  const injector = useMatch('/code-injector/inject');
  const { workspace: { repositories, selection }, saving } = useWorkspace();
  const [expanded, setExpanded] = useState(true);
  const repository = repositories.find(item => item.id === selection?.repositoryId);
  const scope = !saving && repository && selection?.branch
    ? { repositoryId: repository.id, branch: selection.branch } : null;
  return <div className="module-stack injector-shell">
    <ModuleTopbar title="Code Injector">
      <button type="button" aria-label="Code Injector navigation" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        <PanelLeft size={17} aria-hidden="true" />
      </button>
      {repository && <Link to="/repositories">{repository.name}</Link>}
      <BranchPicker />
    </ModuleTopbar>
    <div className="injector-body">
      <ModulePanel title="Code Injector sections" hidden={!expanded}>
        <nav aria-label="Code Injector sections">
          <NavLink to="/code-injector" end>Boilerplate Generator</NavLink>
          <NavLink to="/code-injector/inject">Code Injector</NavLink>
        </nav>
      </ModulePanel>
      {injector
        ? <Suspense fallback={<p role="status">Loading injector tools…</p>}>
          <SourceInjector key={JSON.stringify(scope)} scope={scope} repository={repository?.name} independent={independent} />
        </Suspense>
        : <BoilerplateGenerator key={JSON.stringify(scope)} scope={scope} repository={repository?.name} />}
    </div>
  </div>;
}
