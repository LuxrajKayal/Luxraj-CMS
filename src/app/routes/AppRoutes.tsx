import { ChatEntry } from '../../features/chat/ChatEntry';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { AuthLayout } from '../layouts/AuthLayout';
import { LoginPage } from './LoginPage';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { RequireSuperAdmin } from './RequireSuperAdmin';
import {
  GithubCallback, GithubOnboarding, GithubSettings, RequireGithubConnection,
} from '../../features/github-connection/GithubConnectionPages';
import { WorkspaceLayout } from '../../features/workspace/WorkspaceLayout';
import { RepositoriesPage } from '../../features/workspace/RepositoriesPage';
import { CodeEditorPage } from '../../features/workspace/CodeEditorPage';
import { SettingsLayout } from '../../features/settings/SettingsLayout';
import { DraftManagementPage } from '../../features/settings/DraftManagementPage';
import { StorageManagementPage } from '../../features/settings/StorageManagementPage';
import { CommitLimitPage } from '../../features/settings/CommitLimitPage';
import { ProfilePictureLocationPage } from '../../features/settings/ProfilePictureLocationPage';
import { MaintenancePage } from '../../features/settings/MaintenancePage';
import { lazy, Suspense } from 'react';

function SubmissionRouteRedirect({to}:{to:string}){const {search}=useLocation();return <Navigate to={to+search} replace/>;}
function CodeEditorRepositoryRedirect() {
  const { search, state } = useLocation();
  const params = new URLSearchParams(search);
  params.set('source', 'repository');
  return <Navigate to={'/code-editor?' + params.toString()} state={state} replace />;
}
const ChatPage = lazy(() => import('../../features/chat/ChatPage'));
const CodeInjectorPage = lazy(() => import('../../features/code-injector/CodeInjectorPage'));
const UnifiedFileManager = lazy(() => import('../../features/file-manager/UnifiedFileManager'));
function FileManagerEntry() { return <Suspense fallback={<p role="status">Loading File Manager…</p>}><UnifiedFileManager /></Suspense>; }
function SourceControlRedirect({ legacy = false, commit = false }: { legacy?: boolean; commit?: boolean }) {
  const { search } = useLocation(); const params = new URLSearchParams(search);
  params.set('activity', 'source'); if (legacy) params.set('legacy','1'); if (commit) params.set('commit','1');
  return <Navigate to={'/file-manager?' + params.toString()} replace/>;
}
const WebsiteControlsPage = lazy(() => import('../../features/website-controls/WebsiteControlsPage'));
const UsersPermissionsPage = lazy(() => import('../../features/people/UsersPermissionsPage'));
const AdminDashboard = lazy(() => import('../../features/people/UsersPermissionsPage').then(module => ({ default: module.AdminDashboard })));
const MemberLayout = lazy(() => import('../../features/people/MemberWorkspace').then(module => ({ default: module.MemberLayout })));
const MemberLanding = lazy(() => import('../../features/people/MemberWorkspace').then(module => ({ default: module.MemberLanding })));
const MemberDashboard = lazy(() => import('../../features/people/MemberWorkspace').then(module => ({ default: module.MemberDashboard })));
const MemberDraftsPage = lazy(() => import('../../features/people/MemberWorkspace').then(module => ({ default: module.MemberDraftsPage })));
const PendingReviews = lazy(() => import('../../features/people/UsersPermissionsPage').then(module => ({ default: module.PendingReviews })));
const MemberProfilePage = lazy(() => import('../../features/people/MemberWorkspace').then(module => ({ default: module.MemberProfilePage })));
const MemberTasksPage = lazy(() => import('../../features/people/MemberWorkspace').then(module => ({ default: module.MemberTasksPage })));
const MemberWorkstation = lazy(() => import('../../features/people/MemberWorkspace').then(module => ({ default: module.MemberWorkstation })));
const AppEngine = lazy(() => import('../../features/app-engine/AppEngine'));

// The live CMS stays usable with Task 5 authorization until the GitHub App backend is configured.
const githubConnectionEnabled = import.meta.env.DEV || import.meta.env.VITE_GITHUB_CONNECTION_ENABLED === 'true';

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<LoginPage />} />
      </Route>

      <Route path="/chat-entry" element={<ChatEntry />} />
      <Route path="/member" element={<Suspense fallback={<p role="status">Loading member workspace…</p>}><MemberLayout /></Suspense>}>
        <Route index element={<MemberLanding />} />
        <Route path="dashboard" element={<MemberDashboard />} />
        <Route path="drafts" element={<MemberDraftsPage />} />
        <Route path="profile" element={<MemberProfilePage />} />
        <Route path="workstation" element={<MemberWorkstation />} />
        <Route path="app-engine/*" element={<Suspense fallback={<p role="status">Loading App Engine…</p>}><AppEngine member /></Suspense>} />
        <Route path="tasks" element={<MemberTasksPage />} />
        <Route path="chat" element={<Suspense fallback={<p role="status">Loading chat…</p>}><ChatPage /></Suspense>} />
      </Route>

      <Route element={<RequireSuperAdmin />}>
        {githubConnectionEnabled && <Route path="/github/connect" element={<GithubOnboarding />} />}
        {githubConnectionEnabled && <Route path="/github/callback" element={<GithubCallback />} />}
        <Route element={githubConnectionEnabled ? <RequireGithubConnection /> : <Outlet />}>
          <Route element={<DashboardLayout />}>
            <Route path="/dashboard" element={<Suspense fallback={<p role="status">Loading dashboard…</p>}><AdminDashboard /></Suspense>} />
          </Route>
        </Route>
        <Route element={<DashboardLayout />}>
          <Route path="/app-engine/*" element={<Suspense fallback={<p role="status">Loading App Engine…</p>}><AppEngine independent /></Suspense>} />
          <Route path="/users-permissions" element={<Suspense fallback={<p role="status">Loading Users &amp; Permissions…</p>}>
            <UsersPermissionsPage />
          </Suspense>} />
          <Route path="/chat" element={<Suspense fallback={<p role="status">Loading chat…</p>}><ChatPage /></Suspense>} />
          <Route path="/pending-reviews" element={<Suspense fallback={<p role="status">Loading reviews…</p>}><PendingReviews /></Suspense>} />
          <Route path="/source-control" element={<SourceControlRedirect />} />
          <Route path="/source-control/drafts" element={<SourceControlRedirect />} />
          <Route path="/source-control/commit" element={<SourceControlRedirect commit />} />
          <Route path="/code-editor" element={<CodeEditorPage />} />
          <Route path="/code-editor/repository" element={<CodeEditorRepositoryRedirect />} />
          <Route path="/code-editor/submission" element={<SubmissionRouteRedirect to="/code-editor"/>} />
          <Route element={<WorkspaceLayout allowDisconnected />}>
            <Route path="/file-manager" element={<FileManagerEntry />} />
            <Route path="/file-manager/repository" element={<FileManagerEntry />} />
            <Route path="/file-manager/submission" element={<SubmissionRouteRedirect to="/file-manager"/>} />
            <Route path="/source-control/repository-changes" element={<SourceControlRedirect legacy />} />
          </Route>
          {githubConnectionEnabled && (
            <Route element={<WorkspaceLayout />}>
              <Route path="/repositories" element={<RepositoriesPage />} />
              <Route path="/website-controls" element={<Suspense fallback={<p role="status">Loading Website Controls…</p>}>
                <WebsiteControlsPage independent />
              </Suspense>} />
            </Route>
          )}
          <Route element={<WorkspaceLayout allowDisconnected />}>
            <Route path="/code-injector/*" element={<Suspense fallback={<p role="status">Loading Code Injector…</p>}>
              <CodeInjectorPage independent />
            </Suspense>} />
          </Route>
          <Route path="/settings" element={<SettingsLayout />}>
            <Route index element={githubConnectionEnabled
              ? <GithubSettings />
              : <p>GitHub connection will be available after backend setup.</p>} />
            <Route path="drafts" element={<DraftManagementPage independent />} />
            <Route path="storage" element={<StorageManagementPage />} />
            <Route path="commit-limit" element={<CommitLimitPage />} />
            <Route path="maintenance" element={<MaintenancePage independent />} />
            {githubConnectionEnabled && <Route element={<WorkspaceLayout />}>
              <Route path="profile-picture-location" element={<ProfilePictureLocationPage />} />
            </Route>}
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}
