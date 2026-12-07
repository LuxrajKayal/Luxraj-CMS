import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { createGitHub, positiveId } from '../github-connection/github.ts';
import { createWorkspaceGit, WorkspaceError } from './git.ts';
import { createWorkspaceHandler } from './handler.ts';
import { createChangeSets } from './change-sets.ts';
import { createCommitReviews } from './commits.ts';
import { createFileDrafts } from './file-drafts.ts';
import { createDraftFilesystem } from './draft-filesystem.ts';
import { createDraftPublication } from './draft-publication.ts';
import { createEditorPublication } from './editor-publication.ts';
import { createEditorTemps } from './editor-temporary.ts';
import { createInjectorStore } from './injector.ts';
import { createMaintenanceStore, createWebsiteStore } from './website-controls.ts';
import { createMembers } from './members.ts';
import { createNativeApps } from './native-apps.ts';
import type { StorageUsage } from '../_shared/workspace-contracts.ts';

function env(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error('Workspace configuration is incomplete.');
  return value;
}

function configure() {
  const origin = new URL(env('CMS_PUBLIC_URL')).origin;
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  const client = createClient(env('SUPABASE_URL'), serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  async function connection(appId: number, ownerId: number) {
    const { data, error } = await client.from('cms_github_connection')
      .select('status, installation_id, app_id, owner_id, revision').eq('singleton', true).single();
    if (error) throw error;
    if (data.status !== 'connected' || data.app_id !== appId || data.owner_id !== ownerId ||
        !positiveId(data.installation_id)) throw new WorkspaceError('connection_required', 409);
    return data;
  }

  async function usage() {
    const { data, error } = await client.rpc('cms_storage_usage');
    if (error || !data) throw error ?? new Error('Storage usage unavailable.');
    return data as StorageUsage;
  }

  async function getCommitLimit() {
    const { data, error } = await client.from('cms_storage_policy').select('maximum_files_per_commit').eq('singleton', true).single();
    if (error) throw error;
    return data.maximum_files_per_commit as number;
  }

  const members = createMembers(client);
  const filesystem = createDraftFilesystem(client, serviceKey);
  const dependencies: Parameters<typeof createWorkspaceHandler>[0] = {
    origin,
    changes: createChangeSets(client),
    fileDrafts: createFileDrafts(client),
    filesystem,
    createWorkingFile: filesystem.createFile,
    draftPublication: createDraftPublication(client, filesystem),
    commits: createCommitReviews(client, getCommitLimit, members.validateSubmission),
    members,
    nativeApps: createNativeApps(client),
    injector: createInjectorStore(client),
    website: createWebsiteStore(client),
    maintenance: createMaintenanceStore(client),
    commitLimit: {
      get: getCommitLimit,
      async set(maximumFiles) {
        const { data, error } = await client.from('cms_storage_policy').update({ maximum_files_per_commit: maximumFiles })
          .eq('singleton', true).select('maximum_files_per_commit').single();
        if (error) throw error;
        return data.maximum_files_per_commit as number;
      },
    },
    storage: {
      usage,
      async set(databaseLimitMb, fileLimitMb) {
        const { error } = await client.from('cms_storage_policy')
          .update({ database_limit_mb: databaseLimitMb, file_limit_mb: fileLimitMb }).eq('singleton', true);
        if (error) throw error;
        return usage();
      },
    },
    async authenticate(token) {
      const { data, error } = await client.auth.getUser(token);
      return error || !data.user || data.user.is_anonymous ? null : data.user.id;
    },
    async isAdmin(userId) {
      const { data, error } = await client.from('cms_user_roles').select('role')
        .eq('user_id', userId).eq('role', 'super_admin').maybeSingle();
      if (error) throw error;
      return data?.role === 'super_admin';
    },
    async openGit() {
      const appId = Number(Deno.env.get('GITHUB_APP_ID'));
      const ownerId = Number(Deno.env.get('GITHUB_INSTALLATION_OWNER_ID'));
      const key = Deno.env.get('GITHUB_APP_PRIVATE_KEY');
      if (!positiveId(appId) || !positiveId(ownerId) || !key) throw new WorkspaceError('connection_required', 409);
      const github = createGitHub(appId, key);
      const saved = await connection(appId, ownerId);
      const installation = await github.installation(saved.installation_id);
      if (!installation?.ready || installation.id !== saved.installation_id ||
          installation.appId !== appId || installation.ownerId !== ownerId) {
        throw new WorkspaceError('connection_required', 409);
      }
      async function checkConnection() {
        if ((await connection(appId, ownerId)).revision !== saved.revision) {
          throw new WorkspaceError('connection_changed', 409);
        }
      }
      await checkConnection();
      const metadata = createWorkspaceGit(await github.workspace(installation));
      return {
        repositories: metadata.repositories,
        async forRepository(repositoryId) {
          await checkConnection();
          return createWorkspaceGit(await github.workspace(installation, repositoryId));
        },
        checkConnection,
        async write(repositoryId, variables, beforeWrite) {
          await checkConnection();
          return github.commit(installation, repositoryId, variables, beforeWrite);
        },
      };
    },
    async getPreference(userId) {
      const { data, error } = await client.from('cms_workspace_preferences')
        .select('repository_id, branch').eq('user_id', userId).maybeSingle();
      if (error) throw error;
      return data ? { repositoryId: data.repository_id, branch: data.branch } : null;
    },
    async savePreference(userId, selection) {
      const { error } = await client.from('cms_workspace_preferences').upsert({
        user_id: userId, repository_id: selection.repositoryId, branch: selection.branch,
      });
      if (error) throw error;
    },
  };
  const editorTemps = createEditorTemps(filesystem, dependencies.openGit, dependencies.isAdmin);
  dependencies.editorTemps = editorTemps.handle;
  dependencies.editorPublication = createEditorPublication(serviceKey, {
    validateTemp: editorTemps.validate,
    cleanupTemp: editorTemps.cleanup,
    openGit: dependencies.openGit,
    isAdmin: dependencies.isAdmin,
    maximumFiles: getCommitLimit,
    readDraft: id => filesystem.read(id, false),
    async assertOrdinaryDraft(id) {
      await filesystem.assertNotTemp(id);
      const { data, error } = await client.from('cms_working_links').select('entry_id').eq('entry_id', id).maybeSingle();
      if (error) throw error;
      if (data) throw new WorkspaceError('linked_draft_requires_review', 409);
    },
  });
  return createWorkspaceHandler(dependencies);
}

let handler: ReturnType<typeof configure> | undefined;
Deno.serve(request => {
  try {
    handler ??= configure();
    return handler(request);
  } catch {
    return Response.json({ error: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
});
