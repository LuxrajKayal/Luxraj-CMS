import { useEffect, useState, type FormEvent } from 'react';
import { Box, ImagePlus, Upload, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { RepositoryFilePicker } from '../website-controls/RepositoryFilePicker';
import { AppTopbar, useUnsavedPreview } from './PreviewChrome';
import { emptyApp, installRepository, installScope, loadInstallFolder, type PreviewApp } from './previewData';

function dependencyKind(name: string) {
  const extension = name.split('.').at(-1)?.toLowerCase();
  if (extension === 'htm' || extension === 'html') return 'html';
  if (extension === 'css' || extension === 'js') return extension;
}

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

export function AppEditor({ app, apps, userId, save }: {
  app?: PreviewApp; apps: PreviewApp[]; userId: string; save(app: PreviewApp): void;
}) {
  const navigate = useNavigate();
  const [details, setDetails] = useState(app ?? emptyApp);
  const [error, setError] = useState('');
  const [choosing, setChoosing] = useState(false);
  const unsaved = details !== (app ?? emptyApp);
  const back = app ? '/app-engine/run' : '/app-engine';
  const preference = 'luxraj:app-engine-preview:install-folder:' + userId;
  const [initialPath] = useState(() => {
    try { return localStorage.getItem(preference) ?? 'apps/native'; }
    catch { return 'apps/native'; }
  });
  const discardMessage = 'Discard unsaved application changes?';
  useUnsavedPreview(unsaved, discardMessage);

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
  function finish(folder: string) {
    save({ ...details, id: app?.id ?? crypto.randomUUID(), name: details.name.trim(), description: details.description.trim(), folder });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const name = details.name.trim();
    if (!name || !filePath([name])) { setError('Enter an application name that can be used as a folder name.'); return; }
    if (!details.files.some(file => dependencyKind(file.name) === 'html')) { setError('Select one HTML file.'); return; }
    setError('');
    if (app) finish(app.folder);
    else setChoosing(true);
  }
  function chooseFolder([parent]: string[]) {
    const folder = parent ? parent + '/' + details.name.trim() : details.name.trim();
    if (apps.some(item => item.folder.toLowerCase() === folder.toLowerCase())) {
      setChoosing(false);
      setError('An application already uses that destination. Choose a different name or folder.');
      return;
    }
    try { localStorage.setItem(preference, parent); } catch { /* Optional preview preference. */ }
    finish(folder);
  }

  return <>
    <AppTopbar title={app ? 'Modify App' : 'Create App'} />
    <form className="app-engine-body app-engine-editor" onSubmit={submit} noValidate>
      <div className="app-engine-fields">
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
        <label>App Name<input value={details.name} required onChange={event => setDetails(current => ({ ...current, name: event.target.value }))} /></label>
        <label><span>Description <small>(optional)</small></span><textarea rows={2} value={details.description}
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
      </div>
      <div className="app-engine-editor-actions">
        <button type="button" onClick={() => { if (!unsaved || window.confirm(discardMessage)) navigate(back); }}>Cancel</button>
        <button className="app-engine-primary" type="submit">Save</button>
        <Link className="app-engine-button" to={back}>Back</Link>
      </div>
    </form>
    {choosing && <RepositoryFilePicker
      scope={installScope} repositoryLabel={installRepository} label="Choose installation folder"
      folderOnly allowRootFolder initialPath={initialPath} loadDirectory={loadInstallFolder}
      hint={'A subfolder named “' + details.name.trim() + '” will be used in the preview.'}
      onPick={chooseFolder} onCancel={() => setChoosing(false)} />}
  </>;
}
