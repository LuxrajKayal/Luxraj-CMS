import { useEffect, useState, type FormEvent } from 'react';
import { Box, ImagePlus, Upload, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { RepositoryFilePicker } from '../website-controls/RepositoryFilePicker';
import { AppTopbar, useUnsavedApp } from './PreviewChrome';
import { nativeDependency as dependencyKind, type NativeApp } from '../../../supabase/functions/_shared/native-app-contracts';
import { decodeBytes } from '../../../supabase/functions/_shared/file-bytes';
import type { Repository } from '../../../supabase/functions/_shared/workspace-contracts';
import { nativeRequest, packFile, preferenceKey, readPreference, writePreference } from './native-client';
import { workspaceError } from '../workspace/api';

const emptyApp = { name: '', description: '', icon: null as File | null, files: [] as File[] };

export function AppIcon({ file }: { file: File | null }) {
  const [image, setImage] = useState<{ file: File; url: string }>();
  useEffect(() => {
    if (!file || !URL.createObjectURL) return;
    const url = URL.createObjectURL(file);
    setImage({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <span className="app-engine-icon">{image && image.file === file ? <img src={image.url} alt="" /> : <Box aria-hidden="true" size={26} />}</span>;
}

export function InstalledAppIcon({ app, member }: { app: NativeApp; member: boolean }) {
  const [icon, setIcon] = useState<File | null>(null);
  const hasIcon = app.assets.some(file => file.kind === 'icon');
  useEffect(() => {
    const request = new AbortController();
    setIcon(null);
    if (hasIcon) void nativeRequest({ action: 'native_open', appId: app.id, member, iconOnly: true }, request.signal)
      .then(({ files }) => {
        const image = files[0];
        if (image && !request.signal.aborted) setIcon(new File([decodeBytes(image.contents)], image.name, { type: image.mime }));
      }).catch(() => {});
    return () => request.abort();
  }, [app.id, app.revision, hasIcon, member]);
  return <AppIcon file={icon} />;
}

function InstallPicker({ repository, initialPath, name, onPick, close }: {
  repository: Repository; initialPath: string; name: string; onPick(paths: string[]): void; close(): void;
}) {
  const [path] = useState(initialPath);
  const load = useState(() => (path: string, signal: AbortSignal) =>
    nativeRequest({ action: 'native_tree', repositoryId: repository.id, branch: 'main', install: true, path }, signal))[0];
  return <RepositoryFilePicker scope={{ repositoryId: repository.id, branch: 'main' }}
    repositoryLabel={repository.name} label="Choose installation folder"
    folderOnly allowRootFolder initialPath={path} loadDirectory={load}
    hint={'Confirm to commit the files to main in a subfolder named “' + name + '”.'}
    onPick={onPick} onCancel={close} />;
}

export function AppEditor({ app, userId, save }: {
  app?: NativeApp; userId: string; save(app: NativeApp): void;
}) {
  const navigate = useNavigate();
  const [baseline, setBaseline] = useState(emptyApp);
  const [revision, setRevision] = useState(app?.revision);
  const [details, setDetails] = useState(emptyApp);
  const [id] = useState(() => app?.id ?? crypto.randomUUID());
  const [loading, setLoading] = useState(!!app);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [repository, setRepository] = useState<Repository>();
  const unsaved = details !== baseline;
  const back = app ? '/app-engine/run' : '/app-engine';
  const preference = preferenceKey(userId, 'installation');
  const [initialPath] = useState(() => readPreference(preference, ''));
  const discardMessage = 'Discard unsaved application changes?';
  useUnsavedApp(unsaved || busy, discardMessage);
  useEffect(() => {
    if (!app) return;
    const request = new AbortController();
    void nativeRequest({ action: 'native_open', appId: app.id }, request.signal).then(({ files, app: current }) => {
      if (request.signal.aborted) return;
      const toFile = (file: typeof files[number]) => new File([decodeBytes(file.contents)], file.name, { type: file.mime });
      const image = files.find(file => file.kind === 'icon');
      const record = { name: current.name, description: current.description, icon: image ? toFile(image) : null,
        files: files.filter(file => file.kind !== 'icon').map(toFile) };
      setBaseline(record); setDetails(record); setRevision(current.revision); setLoading(false);
    }).catch(failure => { if (!request.signal.aborted) setError(workspaceError(failure)); });
    return () => request.abort();
  }, [app?.id]);

  function addDependencies(selection: File[]) {
    const kinds = selection.map(file => dependencyKind(file.name));
    if (kinds.includes(undefined) || selection.some(file => !filePath([file.name]))) {
      setError('Select valid HTML, CSS or JavaScript files.'); return;
    }
    if (new Set(kinds).size !== kinds.length || (!app && details.files.some(file => kinds.includes(dependencyKind(file.name))))) {
      setError('Select at most one file of each type. Remove a selected dependency before choosing another of the same type.'); return;
    }
    setDetails(current => ({ ...current, files: [...current.files.filter(file => !kinds.includes(dependencyKind(file.name))), ...selection] }));
    setError('');
  }
  async function finish(parent?: string) {
    setError(''); setBusy(true); setRepository(undefined);
    try {
      const files = await Promise.all(details.files.map(file => packFile(crypto.randomUUID(), file.name, file)));
      const icon = details.icon ? { ...await packFile(crypto.randomUUID(), details.icon.name, details.icon), icon: true } : null;
      const result = await nativeRequest({ action: 'native_publish', id, revision, parent,
        name: details.name.trim(), description: details.description.trim(), files: icon ? [...files, icon] : files });
      if (parent !== undefined) writePreference(preference, parent);
      save(result.app);
    } catch (failure) { setError(workspaceError(failure)); }
    finally { setBusy(false); }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const name = details.name.trim();
    if (!name || !filePath([name])) { setError('Enter an application name that can be used as a folder name.'); return; }
    if (!details.files.some(file => dependencyKind(file.name) === 'html')) { setError('Select one HTML file.'); return; }
    setError('');
    if (app) await finish();
    else {
      setBusy(true);
      try {
        const result = await nativeRequest({ action: 'native_repositories' });
        if (!result.installation) throw new Error('native_installation');
        setRepository(result.installation);
      } catch (failure) { setError(workspaceError(failure)); }
      finally { setBusy(false); }
    }
  }

  return <>
    <AppTopbar title={app ? 'Modify App' : 'Create App'} />
    {loading && <p className="app-engine-body" role={error ? 'alert' : 'status'}>{error || 'Loading application files…'}</p>}
    {loading ? <Link className="app-engine-button" to={back}>Back</Link> : <form className="app-engine-body app-engine-editor" onSubmit={submit} noValidate>
      <fieldset disabled={busy} className="app-engine-fields app-engine-editor-fields">
        <label className="app-engine-upload app-engine-icon-upload">
          {details.icon ? <AppIcon file={details.icon} /> : <ImagePlus size={32} aria-hidden="true" />}
          <span>{details.icon ? 'Replace icon' : 'Add Icon'}</span>
          <input type="file" accept="image/*" onChange={event => {
            const file = event.target.files?.[0];
            if (!file) return;
            if (!file.type.startsWith('image/')) setError('Choose an image file for the icon.');
            else { setDetails(current => ({ ...current, icon: file })); setError(''); }
            event.target.value = '';
          }} />
        </label>
        <label>App Name<input value={details.name} required maxLength={120} onChange={event => setDetails(current => ({ ...current, name: event.target.value }))} /></label>
        <label><span>Description <small>(optional)</small></span><textarea rows={2} maxLength={2000} value={details.description}
          onChange={event => setDetails(current => ({ ...current, description: event.target.value }))} /></label>
        <section className="app-engine-fields" aria-label="App Dependencies">
          <h2>App Dependencies</h2>
          <p>One HTML file, with optional CSS and JavaScript files.</p>
          <label className="app-engine-upload app-engine-primary app-engine-button">
            <Upload size={18} aria-hidden="true" /> Select Files
            <input type="file" multiple accept=".html,.htm,.css,.js" onChange={event => {
              if (event.target.files?.length) addDependencies(Array.from(event.target.files));
              event.target.value = '';
            }} />
          </label>
          {details.files.length > 0 && <ul className="app-engine-file-list">
            {details.files.map(file => <li key={file.name}><span className={'app-engine-file-type is-' + dependencyKind(file.name)}>{dependencyKind(file.name)?.toUpperCase()}</span>
              <span>{file.name}</span><button type="button" className="app-engine-icon-button" aria-label={'Remove ' + file.name} onClick={() => {
                setDetails(current => ({ ...current, files: current.files.filter(item => item !== file) })); setError('');
              }}><X size={17} /></button></li>)}
          </ul>}
        </section>
        {error && <p role="alert" className="app-engine-error">{error}</p>}
      </fieldset>
      <div className="app-engine-editor-actions">
        <button type="button" disabled={busy} onClick={() => { if (!unsaved || window.confirm(discardMessage)) navigate(back); }}>Cancel</button>
        <button className="app-engine-primary" disabled={busy} type="submit">{busy ? 'Saving…' : 'Save'}</button>
        <Link className="app-engine-button" to={back}>Back</Link>
      </div>
    </form>}
    {repository && <InstallPicker repository={repository} initialPath={initialPath} name={details.name.trim()}
      onPick={([parent]) => void finish(parent)} close={() => setRepository(undefined)} />}
  </>;
}
