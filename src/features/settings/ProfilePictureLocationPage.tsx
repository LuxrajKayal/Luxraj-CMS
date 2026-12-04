import { useEffect, useState, type FormEvent } from 'react';
import type { ProfilePictureLocation } from '../../../supabase/functions/_shared/workspace-contracts';
import { useFileDirectory, type FileScope } from '../file-manager/FileDestination';
import { memberRequest, workspaceError, workspaceRequest, type Workspace } from '../workspace/api';
import { useWorkspace } from '../workspace/WorkspaceLayout';
import '../file-manager/file-manager.css';
import { RepositoryFilePicker } from '../website-controls/RepositoryFilePicker';
import '../website-controls/website-controls.css';

export function publicPictureBase(value: string) {
  try {
    const input = value.trim();
    if (!input) return '';
    const url = new URL(input.includes('://') ? input : 'https://' + input);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !url.hostname.includes('.') || /%2f|%5c|%00/i.test(url.pathname) ||
      /\.(?:webp|png|jpe?g|gif|avif|svg|ico|bmp)(?:\/|$)/i.test(decodeURIComponent(url.pathname))) return '';
    return url.href.replace(/\/+$/, '') + '/';
  } catch { return ''; }
}

export function pictureDirectory(folder: string[], root: string, base: string) {
  const normalized = publicPictureBase(base);
  const segments = root ? root.split('/') : [];
  if (!normalized || segments.length >= folder.length || !segments.every((part, index) => folder[index] === part)) return '';
  return normalized + folder.slice(segments.length).map(encodeURIComponent).join('/') + '/';
}

function initialRoot(location: ProfilePictureLocation | null, folder: string[]) {
  if (location?.publicBase) {
    for (let i = 0; i < folder.length; i++) {
      const root = folder.slice(0, i).join('/');
      if (pictureDirectory(folder, root, location.publicBase) === location.publicPrefix) return root;
    }
  }
  return folder[0] === 'site' && folder.length > 1 ? 'site' : '';
}

export function checkPublicPicture(url: string): Promise<boolean> {
  return new Promise(resolve => {
    const image = new Image();
    const finish = (ok: boolean) => { window.clearTimeout(timeout); image.onload = null; image.onerror = null; resolve(ok); };
    const timeout = window.setTimeout(() => finish(false), 15000);
    image.referrerPolicy = 'no-referrer';
    image.onload = () => finish(image.naturalWidth > 0);
    image.onerror = () => finish(false);
    image.src = url;
  });
}

function LocationForm({ scope, location, onSaved, onReady, busy }: {
  scope: FileScope; location: ProfilePictureLocation | null; onSaved(value: ProfilePictureLocation): void;
  onReady?(value: boolean): void; busy?: boolean;
}) {
  const matches = location?.repositoryId === scope.repositoryId && location.branch === scope.branch;
  const [folder, setFolder] = useState(() => matches ? location!.folder.split('/') : []);
  const [browse,setBrowse]=useState(false);
  const [root, setRoot] = useState(() => initialRoot(matches ? location : null, folder));
  const savedBase = matches && location?.publicBase ? new URL(location.publicBase) : null;
  const [origin, setOrigin] = useState(() => savedBase?.origin ?? '');
  const [basePath, setBasePath] = useState(() => savedBase?.pathname === '/' ? '' : savedBase?.pathname ?? '');
  const originOnly = publicPictureBase(origin);
  const base = originOnly && new URL(originOnly).pathname === '/' && !/[?#\\]/.test(basePath) &&
    !basePath.split('/').some(part => part === '.' || part === '..') ?
    originOnly + basePath.trim().replace(/^\/+|\/+$/g, '') : '';
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { directory, error: directoryError } = useFileDirectory(scope, folder);
  const prefix = pictureDirectory(folder, root, base);
  const normalized = publicPictureBase(base);
  const unchanged = !!matches && !!prefix && location?.folder === folder.join('/') &&
    location.publicPrefix === prefix && location.publicBase === normalized;
  useEffect(() => { onReady?.(unchanged && !!directory && !saving); }, [onReady, unchanged, directory, saving]);
  function choose(next: string[]) {
    onReady?.(false); setFolder(next);
    if (root && !next.join('/').startsWith(root + '/')) setRoot(next[0] === 'site' && next.length > 1 ? 'site' : '');
    else if (!root && next[0] === 'site' && next.length === 2) setRoot('site');
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!directory || !prefix || !normalized) return;
    if (location?.publicBase && normalized !== location.publicBase &&
      !window.confirm('Update the public website URL for ALL existing profile pictures? Confirm that the images are hosted at their same relative paths on the new website.')) return;
    setSaving(true); setError(''); onReady?.(false);
    try {
      const result = await workspaceRequest({ action: 'save_profile_picture_location', ...scope, folder: folder.join('/'), publicPrefix: prefix, publicBase: normalized });
      onSaved(result.location);
    } catch (failure) { setError(workspaceError(failure)); }
    finally { setSaving(false); }
  }
  return <form className="file-location-form" onSubmit={event => void save(event)}>
    <section className="picture-location-group"><h3>Publication destination</h3><div className="people-toolbar"><code>{folder.join('/') || '/'}</code><button type="button" disabled={saving||busy} onClick={()=>setBrowse(true)}>Browse folders</button></div>
    {browse&&<RepositoryFilePicker scope={scope} label="Choose profile picture folder" initialPath={folder.join('/')} folderOnly onPick={paths=>{choose(paths[0].split('/'));setBrowse(false);}} onCancel={()=>setBrowse(false)}/>}</section>
    <label>Website origin <input value={origin} onChange={event => { onReady?.(false); setOrigin(event.target.value); }}
      disabled={saving || busy} maxLength={2048} required placeholder="luxrajkayal.github.io" /></label>
    <label>Website base path <input value={basePath} onChange={event => { onReady?.(false); setBasePath(event.target.value); }}
      disabled={saving || busy} maxLength={2048} placeholder="/Luxraj-Blog/" /></label>
    <small>Change the origin alone to keep the base path. Clear the base path if moving to a website at the domain root. Do not include the assets folder or an image.</small>
    <label>Website publishing root <select value={root} disabled={saving || busy} onChange={event => { onReady?.(false); setRoot(event.target.value); }}>
      <option value="">Repository root</option>
      {folder.slice(0, -1).map((_, index) => { const value = folder.slice(0, index + 1).join('/'); return <option key={value} value={value}>{value}/</option>; })}
    </select></label>
    <p>Resolved public directory: <code>{prefix || 'Choose a folder and enter the public website URL.'}</code></p>
    <p>Example picture: <code>{prefix ? prefix + 'author1.webp' : '—'}</code></p>
    {location?.publicBase && normalized && normalized !== location.publicBase && <p role="status">Saving changes the website URL for all existing pictures. Their individual relative paths are preserved.</p>}
    {location && matches && (location.folder !== folder.join('/') || (normalized === location.publicBase && prefix !== location.publicPrefix)) && <p>Changing the folder affects new uploads. Existing published files are not moved.</p>}
    <button type="submit" disabled={saving || busy || !directory || !prefix || unchanged}>{location?.publicBase && normalized !== location.publicBase ? 'Apply website URL to all pictures' : 'Save picture location'}</button>
    {(error || directoryError) && <p role="alert">{error || directoryError}</p>}
    {unchanged && <p role="status">Saved destination ready.</p>}
  </form>;
}

function Destination({ workspace, saving, select, onReady, busy }: {
  workspace: Workspace; saving: boolean; select(repositoryId: number, branch?: string): Promise<boolean>;
  onReady?(value: boolean): void; busy?: boolean;
}) {
  const [location, setLocation] = useState<ProfilePictureLocation | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const { repositories, selection, branches } = workspace;
  useEffect(() => {
    const controller = new AbortController();
    workspaceRequest({ action: 'profile_picture_location' }, controller.signal)
      .then(result => { if (!controller.signal.aborted) { setLocation(result.location); setLoaded(true); } })
      .catch(failure => { if (!controller.signal.aborted) setError(workspaceError(failure)); });
    return () => controller.abort();
  }, []);
  const selectedLocation = !!location && selection?.repositoryId === location.repositoryId && selection.branch === location.branch;
  useEffect(() => { if (!selectedLocation || saving || !loaded) onReady?.(false); }, [selectedLocation, saving, loaded, onReady]);
  function switchScope(repositoryId: number, branch?: string) { onReady?.(false); void select(repositoryId, branch); }
  return <section className="file-location-form" aria-label="Profile picture destination">
    <fieldset className="file-scope" disabled={saving || busy}>
      <label>Website / repository <select value={selection?.repositoryId ?? ''} onChange={event => switchScope(Number(event.target.value))}>
        <option value="" disabled>Choose a website repository</option>
        {repositories.map(repo => <option key={repo.id} value={repo.id}>{repo.name}</option>)}
      </select></label>
      {selection && <label>Branch <select value={selection.branch ?? ''} onChange={event => switchScope(selection.repositoryId, event.target.value)}>
        {!selection.branch && <option value="" disabled>Choose a branch</option>}
        {branches.map(branch => <option key={branch} value={branch}>{branch}</option>)}
      </select></label>}
    </fieldset>
    {location && <p>Saved destination: <code>{repositories.find(repo => repo.id === location.repositoryId)?.name} · {location.branch} · {location.folder}</code></p>}
    {location && !selectedLocation && <button type="button" disabled={saving || busy} onClick={() => switchScope(location.repositoryId, location.branch)}>Use saved destination</button>}
    {loaded && !saving && selection?.branch && <LocationForm key={JSON.stringify([selection.repositoryId, selection.branch, location])}
      scope={{ repositoryId: selection.repositoryId, branch: selection.branch }} location={location}
      onReady={onReady} busy={busy} onSaved={value => { setLocation(value); setStatus('Picture location saved.'); }} />}
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
  </section>;
}

// Pending Reviews does not require an active GitHub workspace for unrelated task reviews.
export function ReviewPictureDestination({ onReady, busy }: { onReady(value: boolean): void; busy: boolean }) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    workspaceRequest({ action: 'load' }, controller.signal)
      .then(value => { if (!controller.signal.aborted) setWorkspace(value); })
      .catch(failure => { if (!controller.signal.aborted) setError(workspaceError(failure)); });
    return () => controller.abort();
  }, []);
  async function select(repositoryId: number, branch?: string) {
    if (saving) return false;
    setSaving(true); setError('');
    try { setWorkspace(await workspaceRequest({ action: 'select', repositoryId, branch })); return true; }
    catch (failure) { setError(workspaceError(failure)); return false; }
    finally { setSaving(false); }
  }
  return <><h4>Publication destination</h4>{error && <p role="alert">{error}</p>}
    {workspace ? <Destination workspace={workspace} saving={saving} select={select} onReady={onReady} busy={busy} /> :
      !error && <p role="status">Loading destination explorer…</p>}</>;
}

function BulkPictureVerification() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [failures, setFailures] = useState<{ name: string; url: string }[]>([]);
  async function verify() {
    setBusy(true); setStatus(''); setFailures([]);
    try {
      const { accounts } = await memberRequest({ action: 'people_list' });
      const items = accounts.flatMap(account => account.profile?.approved_picture_url ? [{ name: account.profile.full_name, url: account.profile.approved_picture_url }] : []);
      const failed: typeof items = [];
      for (let i = 0; i < items.length; i += 8) {
        const batch = items.slice(i, i + 8);
        const results = await Promise.all(batch.map(item => checkPublicPicture(item.url)));
        failed.push(...batch.filter((_, index) => !results[index]));
      }
      setFailures(failed); setStatus((items.length - failed.length) + ' of ' + items.length + ' public pictures loaded successfully.');
    } catch (failure) { setStatus(workspaceError(failure)); }
    finally { setBusy(false); }
  }
  return <section className="people-picture"><h3>Bulk public picture verification</h3>
    <button type="button" disabled={busy} onClick={() => void verify()}>{busy ? 'Checking public pictures…' : 'Verify all public pictures'}</button>
    {status && <p role="status">{status}</p>}
    {failures.map(item => <p key={item.url}>{item.name}: <a href={item.url} target="_blank" rel="noreferrer">Public picture unavailable</a></p>)}
  </section>;
}

export function ProfilePictureLocationPage() {
  const { workspace, saving, select } = useWorkspace();
  return <section><h2>Author Profile Picture Location</h2>
    <p>Choose the shared destination once. Change the public website URL here after a site migration to update every associated picture without editing individual profiles.</p>
    <Destination workspace={workspace} saving={saving} select={select} />
    <BulkPictureVerification />
  </section>;
}
