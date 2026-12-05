import type { Directory } from '../workspace/api';

export type AppDetails = { name: string; description: string; icon: File | null; files: File[] };
export type PreviewApp = AppDetails & { id: string; folder: string };
export type RepositoryAccess = { path: string; kind: 'file' | 'folder' };
export type PreviewAssignment = { appIds: string[]; access: RepositoryAccess[] };
export type PreviewDraft = { id: string; name: string; content: string; submitted?: boolean };

export const emptyApp: AppDetails = { name: '', description: '', icon: null, files: [] };
export const emptyAssignment: PreviewAssignment = { appIds: [], access: [] };
export const installScope = { repositoryId: 1, branch: 'main' };
export const installRepository = 'LuxrajKayal/Luxraj-CMS';
export const inputScope = { repositoryId: 2, branch: 'main' };
export const inputRepository = 'Sample website';

export const previewMembers = [
  { id: 'riya', name: 'Riya Das', role: 'Author' },
  { id: 'neha', name: 'Neha Verma', role: 'Developer' },
  { id: 'amit', name: 'Amit Sharma', role: 'Advisor' },
];

export function initialApps(): PreviewApp[] {
  return [
    { ...emptyApp, id: 'content-writer', name: 'Content Writer', description: 'Write and edit articles.' },
    { ...emptyApp, id: 'metadata-builder', name: 'Metadata Builder', description: 'Prepare titles and descriptions for website pages.' },
    { ...emptyApp, id: 'html-cleaner', name: 'HTML Cleaner', description: 'Review and tidy article markup.' },
  ].map(app => ({ ...app, folder: 'apps/native/' + app.id,
    files: [new File([], 'index.html'), new File([], 'styles.css'), new File([], 'app.js')] }));
}

export const initialAssignment: PreviewAssignment = {
  appIds: ['content-writer', 'metadata-builder'],
  access: [{ kind: 'folder', path: 'articles' }],
};

export const initialDrafts: PreviewDraft[] = [
  { id: 'article', name: 'engineering-draft.html', content: 'Engineering turns research and ideas into practical systems.' },
  { id: 'submitted', name: 'submitted-article.html', content: '', submitted: true },
];

const installTree: Record<string, Directory['entries']> = {
  '': [{ name: 'apps', kind: 'folder' }, { name: 'src', kind: 'folder' }],
  apps: [{ name: 'native', kind: 'folder' }],
};

const inputTree: Record<string, Directory['entries']> = {
  '': [{ name: 'articles', kind: 'folder' }, { name: 'assets', kind: 'folder' }, { name: 'index.html', kind: 'file' }],
  articles: [{ name: 'innovation.html', kind: 'file' }, { name: 'power-systems.html', kind: 'file' }],
  assets: [{ name: 'styles.css', kind: 'file' }],
};

export async function loadInstallFolder(path: string): Promise<Directory> {
  return { commit: '', entries: installTree[path] ?? [] };
}

export async function loadInputFolder(path: string, access?: RepositoryAccess[]): Promise<Directory> {
  const entries = inputTree[path] ?? [];
  return { commit: '', entries: access ? entries.filter(entry => {
    const target = path ? path + '/' + entry.name : entry.name;
    return access.some(rule => target === rule.path || (rule.kind === 'folder' && target.startsWith(rule.path + '/')) ||
      (entry.kind === 'folder' && rule.path.startsWith(target + '/')));
  }) : entries };
}
