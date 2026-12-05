import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FilePlus, FolderOpen, Save, X } from 'lucide-react';
import { RepositoryFilePicker } from '../website-controls/RepositoryFilePicker';
import { AppTopbar, useUnsavedPreview } from './PreviewChrome';
import { inputRepository, inputScope, loadInputFolder, type PreviewApp, type PreviewDraft, type RepositoryAccess } from './previewData';

const sampleDocument = 'Electric power systems have evolved from local networks into connected grids that supply homes, businesses, and industry.';
type Output = PreviewDraft & { destination: string };

function DraftPicker({ drafts, pick, back, close }: {
  drafts: PreviewDraft[]; pick(draft: PreviewDraft): void; back(): void; close(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<PreviewDraft>();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (typeof element.showModal === 'function') element.showModal();
    else element.setAttribute('open', '');
  }, []);
  return <dialog className="app-engine-dialog people-confirm" ref={dialog} aria-label="Choose a draft"
    onCancel={event => { event.preventDefault(); close(); }}>
    <h2>Choose a draft</h2>
    <div className="app-engine-draft-list">
      {drafts.map(draft => <label key={draft.id}>
        <input type="radio" name="preview-draft" checked={draft.id === selected?.id} onChange={() => setSelected(draft)} /> {draft.name}
      </label>)}
      {!drafts.length && <p>No drafts available.</p>}
    </div>
    <div className="app-engine-actions">
      <button type="button" onClick={back}>Browse repository</button>
      <button type="button" onClick={close}>Cancel</button>
      <button type="button" className="app-engine-primary" disabled={!selected} onClick={() => selected && pick(selected)}>Open</button>
    </div>
  </dialog>;
}

export function AppExecution({ app, back, member, access, drafts, addDraft }: {
  app: PreviewApp; back: string; member: boolean; access?: RepositoryAccess[]; drafts: PreviewDraft[]; addDraft(draft: PreviewDraft): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [input, setInput] = useState<'local' | 'repository'>('local');
  const [output, setOutput] = useState<'local' | 'draft'>('local');
  const [picker, setPicker] = useState<'repository' | 'drafts'>();
  const [destination, setDestination] = useState<Output>();
  const [name, setName] = useState('The Evolution of Electric Power Systems');
  const [content, setContent] = useState(sampleDocument);
  const [changed, setChanged] = useState(false);
  const [outputs, setOutputs] = useState<Output[]>([]);
  const [error, setError] = useState('');
  const [messages, setMessages] = useState<string[]>(['Preview opened.']);
  const fileInput = useRef<HTMLInputElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const directory = useCallback((path: string) => loadInputFolder(path, access), [access]);
  const selectableDrafts = member ? drafts.filter(draft => !draft.submitted) : drafts;
  useUnsavedPreview(changed || outputs.length > 0, 'Leave this app and discard unsaved output?');

  function log(message: string) {
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setMessages(current => [...current, time + ' · ' + message]);
  }
  function closeInput() { setPicker(undefined); openButton.current?.focus(); }
  function openDocument(title: string, body: string) {
    if (changed && !window.confirm('Replace unsaved application output?')) return;
    setName(title); setContent(body); setChanged(false); closeInput();
    log('Opened ' + title + ' in the preview.');
  }
  function saveOutput() {
    const filename = (name.trim() || 'untitled').replace(/[\\/:*?"<>|]/g, '-') + (name.trim().toLowerCase().endsWith('.html') ? '' : '.html');
    if (output === 'draft') {
      setOutputs(current => [...current, { id: crypto.randomUUID(), content, name: filename, destination: '' }]);
      setError('');
      log('Prepared a draft preview for ' + filename + '.');
    } else log('Local download selected for ' + filename + '.');
    setChanged(false);
  }
  function saveDrafts() {
    const targets = outputs.map(item => item.destination.normalize('NFC').toLowerCase());
    if (!member && (targets.some(target => !target) || new Set(targets).size !== targets.length)) {
      setError('Choose a different repository destination for each output.'); return;
    }
    outputs.forEach(addDraft);
    log(outputs.length + (outputs.length === 1 ? ' draft saved' : ' drafts saved') + ' in the preview.');
    setOutputs([]); setError('');
  }

  return <div className="app-engine-execution">
    <AppTopbar title={'Execute App · ' + app.name} back={back} />
    <div className={'app-engine-run-area' + (expanded ? ' is-expanded' : '')}>
      <div className="app-engine-viewport">
        <section className="app-engine-example" aria-label="Sample application">
          <header>
            <div><h2>{app.name}</h2>{app.description && <p>{app.description}</p>}</div>
            <div className="app-engine-actions">
              <button type="button" onClick={() => openDocument('Untitled', '')}><FilePlus size={17} /> New</button>
              <button type="button" ref={openButton} onClick={() => input === 'local' ? fileInput.current?.click() : setPicker('repository')}><FolderOpen size={17} /> Open</button>
              <button type="button" onClick={saveOutput}><Save size={17} /> Save</button>
              <input ref={fileInput} type="file" hidden onChange={event => {
                const file = event.target.files?.[0];
                if (file) openDocument(file.name, '');
                event.target.value = '';
              }} />
            </div>
          </header>
          <div className="app-engine-example-fields">
            <label>Title<input value={name} onChange={event => { setName(event.target.value); setChanged(true); }} /></label>
            <label className="app-engine-example-content">Document<textarea value={content} onChange={event => {
              setContent(event.target.value); setChanged(true);
            }} /></label>
          </div>
        </section>
        {!!outputs.length && <section className="app-engine-panel app-engine-output" aria-label="Generated outputs">
          <h2>Generated outputs</h2>
          <ul className="app-engine-file-list">
            {outputs.map(item => <li key={item.id}>
              <span>{item.name}</span>
              {!member && <button type="button" onClick={() => setDestination(item)}>{item.destination || 'Choose destination'}</button>}
              <button type="button" className="app-engine-icon-button" aria-label={'Discard ' + item.name} onClick={() => {
                setOutputs(current => current.filter(file => file.id !== item.id)); setError('');
              }}><X size={17} /></button>
            </li>)}
          </ul>
          {error && <p role="alert" className="app-engine-error">{error}</p>}
          <button type="button" className="app-engine-primary" onClick={saveDrafts}>Save Drafts</button>
        </section>}
      </div>
      <aside className="app-engine-file-controls" aria-label="File Controls">
        <div className="app-engine-file-heading">
          <button type="button" className="app-engine-icon-button" aria-expanded={expanded} aria-controls="app-engine-file-modes"
            aria-label={expanded ? 'Collapse file controls' : 'Expand file controls'} onClick={() => setExpanded(value => !value)}>
            {expanded ? <ChevronRight size={20} /> : <ChevronLeft size={20} />}
          </button>
          {expanded && <h2>File Controls</h2>}
        </div>
        <div id="app-engine-file-modes" hidden={!expanded}>
          <fieldset><legend>Input</legend>
            <label><input type="radio" name="app-engine-input" checked={input === 'local'} onChange={() => setInput('local')} /> Select from Local</label>
            <label><input type="radio" name="app-engine-input" checked={input === 'repository'} onChange={() => setInput('repository')} /> Select from Repository</label>
          </fieldset>
          <fieldset><legend>Output</legend>
            <label><input type="radio" name="app-engine-output" checked={output === 'local'} onChange={() => setOutput('local')} /> Save Locally</label>
            <label><input type="radio" name="app-engine-output" checked={output === 'draft'} onChange={() => setOutput('draft')} /> Save as Draft</label>
          </fieldset>
        </div>
      </aside>
    </div>
    <details className="app-engine-log">
      <summary>Execution Log <small>(Local)</small></summary>
      <ol aria-label="Preview log entries">{messages.map((message, index) => <li key={index}>{message}</li>)}</ol>
    </details>
    {picker === 'repository' && <RepositoryFilePicker
      scope={inputScope} repositoryLabel={inputRepository} loadDirectory={directory}
      label="Open repository file" onPickDraft={() => setPicker('drafts')} onCancel={closeInput}
      onPick={([path]) => openDocument(path.split('/').at(-1)!, sampleDocument)} />}
    {picker === 'drafts' && <DraftPicker drafts={selectableDrafts} close={closeInput} back={() => setPicker('repository')}
      pick={draft => openDocument(draft.name, draft.content)} />}
    {destination && <RepositoryFilePicker scope={inputScope} repositoryLabel={inputRepository} loadDirectory={directory}
      label="Choose draft destination" destination={destination.destination || destination.name}
      onCancel={() => setDestination(undefined)} onPick={([path]) => {
        setOutputs(current => current.map(item => item.id === destination.id ? { ...item, destination: path } : item));
        setDestination(undefined); setError('');
      }} />}
  </div>;
}
