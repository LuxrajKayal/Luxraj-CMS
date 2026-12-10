import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Pencil } from 'lucide-react';
import type { FileVersion, HtmlDiscovery } from '../../../supabase/functions/_shared/workspace-contracts';
import { useEditBuffers } from '../workspace/EditBuffers';
import { hasEditorChange, type EditorDocument } from '../workspace/editorSession';
import { repositoryDocumentKey } from '../file-manager/editorStorage';
import { workspaceError, workspaceRequest } from '../workspace/api';
import { defaultSelection, identification, openingTag, pagesFor, prepareBoilerplate, websites } from './boilerplate';
import { boilerplateStatus, inspectBoilerplate, isExcluded, managedAttributes, readBoilerplateSettings, type Classification, type Inspection, type Status } from './boilerplate-settings';

export type Scope = { repositoryId: number; branch: string };
type Row = { path: string; blob?: string; inspection: Inspection; classification?: Classification };
const initial = { category: defaultSelection.category_key, pageType: defaultSelection.cms_page_type_key };
const statuses: Status[] = ['No Boilerplate', 'Partial', 'Mismatch', 'Partial + Mismatch', 'Available', 'Unmapped', 'Invalid / Unreadable'];

function ClassificationFields({ value, change, disabled = false }: { value: Classification; change(value: Classification): void; disabled?: boolean }) {
  return <div className="workspace-actions">
    <label>Website Type <select value={value.category} disabled={disabled} onChange={event => {
      const category = event.target.value;
      change({ category, pageType: pagesFor(category).some(page => page.cms_page_type_key === value.pageType) ? value.pageType : '' });
    }}>{websites.map(website => <option key={website.category_key} value={website.category_key}>{website.website_type}</option>)}</select></label>
    <label>Page Type <select value={value.pageType} disabled={disabled} onChange={event => change({ ...value, pageType: event.target.value })}>
      <option value="">Choose a page type</option>{pagesFor(value.category).map(page => <option key={page.cms_page_type_key} value={page.cms_page_type_key}>{page.page_type}</option>)}
    </select></label>
  </div>;
}
function InspectionTable({ row, classification }: { row: Row; classification?: Classification }) {
  const expected = classification && identification(classification.category, classification.pageType);
  return <div className="boilerplate-values">
    {row.inspection.invalid && <p role="alert">{row.inspection.invalid}</p>}
    <table><thead><tr><th>Attribute</th><th>Existing</th><th>Expected</th></tr></thead><tbody>
      {managedAttributes.map(name => <tr key={name}><th scope="row">{name}</th>
        <td>{Object.hasOwn(row.inspection.values, name) ? JSON.stringify(row.inspection.values[name]) : 'Missing'}{row.inspection.duplicates.includes(name) ? ' (duplicate)' : ''}</td>
        <td>{expected?.[name] ?? 'Not classified'}</td></tr>)}
    </tbody></table>
  </div>;
}
function infer(row: Row): Classification | undefined {
  const category = row.inspection.values['data-cms-website'];
  const pageType = row.inspection.values['data-cms-seo-type'];
  return category && pageType && identification(category, pageType) ? { category, pageType } : undefined;
}

export function BoilerplateGenerator({ scope, repository }: { scope: Scope | null; repository?: string }) {
  const navigate = useNavigate();
  const { buffers, unified, setUnified } = useEditBuffers();
  const latest = useRef({ buffers, unified });
  latest.current = { buffers, unified };
  const [mode, setMode] = useState<'manual' | 'bulk'>('manual');
  const [classification, setClassification] = useState<Classification>(initial);
  const [discovery, setDiscovery] = useState<HtmlDiscovery | null>(null);
  const [limit, setLimit] = useState(0);
  const [manual, setManual] = useState<Row | null>(null);
  const [path, setPath] = useState('');
  const [manualForce, setManualForce] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [settingsPath, setSettingsPath] = useState('site/settings/boilerplate-setting.json');
  const [selected, setSelected] = useState<string[]>([]);
  const [forced, setForced] = useState<string[]>([]);
  const [editing, setEditing] = useState('');
  const [override, setOverride] = useState<Classification>(initial);
  const [filter, setFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const attrs = identification(classification.category, classification.pageType);
  const snippet = attrs ? openingTag(attrs) : '';
  const manualStatus = manual ? boilerplateStatus(manual.inspection, classification) : null;
  const activeScope = scope;
  const blocked = (file: string) => !!activeScope && (
    !!latest.current.buffers[JSON.stringify([activeScope.repositoryId, activeScope.branch, file])] ||
    latest.current.unified.documents.some(item => item.document.provider === 'repository' &&
      item.document.location.scope.repositoryId === activeScope.repositoryId && item.document.location.scope.branch === activeScope.branch &&
      item.document.location.path.join('/') === file && (hasEditorChange(item) || !!item.document.temp)));
  const eligible = (row: Row) => !!row.classification && !row.inspection.invalid && !blocked(row.path) &&
    (boilerplateStatus(row.inspection, row.classification) !== 'Available' || forced.includes(row.path));
  const visible = rows.filter(row => (filter === 'All' || boilerplateStatus(row.inspection, row.classification) === filter) && row.path.toLowerCase().includes(search.toLowerCase()));
  const selectedRows = rows.filter(row => selected.includes(row.path) && eligible(row));

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return;
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setError(''); setStatus('');
    try { await operation(controller.signal); }
    catch (failure) {
      if (controller.signal.aborted) return;
      const code = failure instanceof Error ? failure.message : '';
      if (code === 'branch_changed' || code === 'selection_changed') {
        setDiscovery(null); setManual(null); setPath(''); setRows([]); setLoaded(false); setSelected([]); setForced([]);
        setError('Repository or branch changed. Detect HTML files again.');
      } else setError(code && !/^[a-z_]+(?::\d+)?$/.test(code) ? code : workspaceError(failure));
    } finally { request.current = null; if (!controller.signal.aborted) { setBusy(false); setProgress(''); } }
  }
  function detect() {
    if (!scope) return;
    setDiscovery(null); setManual(null); setPath(''); setRows([]); setLoaded(false); setSelected([]); setForced([]); setEditing('');
    void run(async signal => {
      const [result, policy] = await Promise.all([workspaceRequest({ action: 'discover_html', ...scope }, signal), workspaceRequest({ action: 'commit_limit' }, signal)]);
      if (!signal.aborted) { setDiscovery(result); setLimit(policy.maximumFiles); }
    });
  }
  async function read(file: string, head: string, signal: AbortSignal): Promise<FileVersion> {
    if (!scope) throw new Error('Select a repository and branch.');
    const result = await workspaceRequest({ action: 'editor_read', ...scope, path: file.split('/'), commit: head }, signal);
    if (result.commit !== head) throw new Error('branch_changed');
    return result;
  }
  async function scan(file: string, head: string, signal: AbortSignal, target?: Classification): Promise<Row> {
    try {
      const version = await read(file, head, signal);
      return { path: file, blob: version.blob, inspection: inspectBoilerplate(version.source), classification: target };
    } catch (failure) {
      if (signal.aborted) throw failure;
      const code = failure instanceof Error ? failure.message : '';
      if (!['file_too_large', 'unsupported_file', 'remote_missing', 'invalid_utf8'].includes(code)) throw failure;
      return { path: file, classification: target, inspection: { values: {}, duplicates: [], invalid: workspaceError(failure) } };
    }
  }
  function openManual(file: string) {
    setPath(file); setManual(null); setManualForce(false);
    if (!discovery || !file) return;
    void run(async signal => {
      const row = await scan(file, discovery.commit, signal);
      if (!signal.aborted) { setManual(row); const existing = infer(row); if (existing) setClassification(existing); }
    });
  }
  function loadSettings(source: (signal: AbortSignal) => Promise<string>) {
    if (!discovery) return;
    setRows([]); setSelected([]); setForced([]); setEditing(''); setLoaded(false); setFilter('All'); setSearch('');
    void run(async signal => {
      const config = readBoilerplateSettings(await source(signal));
      const files = discovery.files.filter(file => !isExcluded(file, config.exclude));
      const stale = Object.keys(config.files).filter(file => !discovery.files.includes(file) && !isExcluded(file, config.exclude));
      const scanned: Row[] = [];
      for (let offset = 0; offset < files.length; offset += 6) {
        if (signal.aborted) return;
        setProgress('Inspecting ' + Math.min(offset + 6, files.length) + ' of ' + files.length + ' HTML files…');
        const batch = await Promise.all(files.slice(offset, offset + 6).map(file => scan(file, discovery.commit, signal, config.files[file])));
        scanned.push(...batch);
      }
      if (!signal.aborted) {
        setRows(scanned); setLoaded(true);
        setStatus('Settings loaded: ' + scanned.length + ' eligible paths, ' + (discovery.files.length - scanned.length) +
          ' excluded.' + (stale.length ? ' ' + stale.length + ' mapped paths no longer exist.' : ''));
      }
    });
  }
  function toggle(row: Row, value: boolean) {
    setSelected(old => value ? [...new Set([...old, row.path])] : old.filter(file => file !== row.path));
  }
  function force(row: Row, value: boolean) {
    setForced(old => value ? [...new Set([...old, row.path])] : old.filter(file => file !== row.path));
    if (!value) toggle(row, false);
    else if (!blocked(row.path)) toggle(row, true);
  }
  function applyOverride(row: Row) {
    if (!identification(override.category, override.pageType)) return;
    setRows(old => old.map(item => item.path === row.path ? { ...item, classification: override } : item));
    setSelected(old => old.filter(file => file !== row.path)); setForced(old => old.filter(file => file !== row.path)); setEditing('');
  }
  function prepare(items: Row[]) {
    if (!scope || !repository || !discovery || !items.length) return;
    if (items.length > limit) { setError('Select up to ' + limit + ' files per commit.'); return; }
    void run(async signal => {
      const sessionBlocked = () => !!latest.current.unified.pending || latest.current.unified.documents.some(hasEditorChange);
      if (sessionBlocked()) throw new Error('Resolve existing Code Editor Source Control changes before preparing boilerplates.');
      const destination = { ...scope, repository };
      const documents: EditorDocument[] = [];
      for (const row of items) {
        if (signal.aborted) return;
        if (blocked(row.path)) throw new Error('Unsaved editor changes or a saved editing file: ' + row.path);
        const expected = row.classification && identification(row.classification.category, row.classification.pageType);
        if (!expected || row.inspection.invalid) throw new Error('File is not eligible: ' + row.path);
        const version = await read(row.path, discovery.commit, signal);
        if (version.blob !== row.blob) throw new Error('branch_changed');
        const proposed = prepareBoilerplate(version.source, expected).source;
        if (proposed === version.source) continue;
        const parts = row.path.split('/');
        documents.push({ document: { provider: 'repository', id: repositoryDocumentKey(destination, parts),
          location: { provider: 'repository', scope: destination, path: parts }, source: version.source, version },
          current: proposed, comparisonBase: version.source, readOnly: true });
      }
      if (signal.aborted) return;
      if (!documents.length) { setStatus('No changes needed; the selected boilerplates already match.'); return; }
      if (sessionBlocked() || items.some(row => blocked(row.path))) throw new Error('Editor changes appeared during preparation. Resolve them before retrying.');
      // Hand off exact unsaved repository changes to the existing editor Source Control.
      // It owns diff, signed review, commit limits, confirmation and reconciliation.
      const ids = new Set(documents.map(item => item.document.id));
      setUnified(old => ({ ...old, documents: [...old.documents.filter(item => !ids.has(item.document.id)), ...documents],
        active: documents[0].document.id, activity: 'changes', sidebar: true, focus: false, graphScope: destination }));
      navigate('/code-editor');
    });
  }
  async function copy() {
    try { await navigator.clipboard.writeText(snippet); setStatus('Boilerplate copied.'); setError(''); }
    catch { setError('Clipboard access is unavailable. Select and copy the displayed HTML.'); }
  }

  return <section className="module-body module-scroll boilerplate">
    <h2>Boilerplate Generator</h2>
    <h3>Repository HTML files</h3>
    {scope ? <p className="boilerplate-scope">{repository} · {scope.branch}</p> : <p><Link to="/repositories">Select a repository and branch</Link> to detect files.</p>}
    <button type="button" disabled={!scope || busy} onClick={detect}>Detect all HTML/HTM files from the repository</button>
    {discovery && <><p role="status">{discovery.files.length} HTML/HTM files detected · Maximum {limit} files per commit.</p>
      <fieldset className="injector-detection-mode" disabled={busy}><legend>Injection mode</legend>
        <label><input type="radio" name="boilerplate-mode" checked={mode === 'manual'} onChange={() => setMode('manual')}/> Manual Mode</label>
        <label><input type="radio" name="boilerplate-mode" checked={mode === 'bulk'} onChange={() => setMode('bulk')}/> Bulk Mode</label>
      </fieldset></>}
    {(!discovery || mode === 'manual') && <>
      {discovery && <label className="boilerplate-file">HTML file <select value={path} disabled={busy} onChange={event => openManual(event.target.value)}>
        <option value="">Choose an HTML file</option>{discovery.files.map(file => <option key={file}>{file}</option>)}
      </select></label>}
      <ClassificationFields value={classification} disabled={busy} change={value => { setClassification(value); setManualForce(false); }}/>
      {snippet && <pre aria-label="HTML boilerplate"><code>{snippet}</code></pre>}
      <button type="button" disabled={!snippet || busy} onClick={() => void copy()}>Copy</button>
      {manual && <><p><strong>{manualStatus}</strong></p><InspectionTable row={manual} classification={classification}/>
        {manualStatus === 'Available' && <label><input type="checkbox" checked={manualForce} disabled={busy} onChange={event => setManualForce(event.target.checked)}/> Force reinjection</label>}
        {blocked(manual.path) && <p role="alert">This file has unsaved editor changes or a saved editing file. Resolve it in Code Editor first.</p>}
        <button type="button" disabled={busy || !attrs || !!manual.inspection.invalid || blocked(manual.path) || (manualStatus === 'Available' && !manualForce)}
          onClick={() => prepare([{ ...manual, classification }])}>Inject</button></>}
    </>}
    {discovery && mode === 'bulk' && <>
      <h3>Bulk settings</h3>
      <label>Repository settings path <input value={settingsPath} disabled={busy} onChange={event => setSettingsPath(event.target.value)}/></label>
      <div className="workspace-actions">
        <button type="button" disabled={busy || !settingsPath.trim()} onClick={() => loadSettings(async signal => (await read(settingsPath.trim(), discovery.commit, signal)).source)}>Load boilerplate-setting.json</button>
        <label>Or load local JSON <input aria-label="Load local boilerplate settings" type="file" accept=".json,application/json" disabled={busy} onChange={event => {
          const file = event.target.files?.[0]; event.target.value = ''; if (file) loadSettings(() => file.text());
        }}/></label>
      </div>
      {loaded && <>
        <div className="boilerplate-status-summary">{statuses.map(value => <button key={value} type="button" disabled={busy} aria-pressed={filter === value} onClick={() => setFilter(filter === value ? 'All' : value)}>{value}: {rows.filter(row => boilerplateStatus(row.inspection, row.classification) === value).length}</button>)}</div>
        <div className="workspace-actions">
          <label>Filter status <select value={filter} disabled={busy} onChange={event => setFilter(event.target.value)}><option>All</option>{statuses.map(value => <option key={value}>{value}</option>)}</select></label>
          <label>Search paths <input value={search} disabled={busy} onChange={event => setSearch(event.target.value)}/></label>
          <button type="button" disabled={busy} onClick={() => setSelected(visible.filter(eligible).map(row => row.path))}>Select all eligible (filtered)</button>
          <button type="button" disabled={busy} onClick={() => setSelected([])}>Clear selection</button>
        </div>
        <p>{selectedRows.length} selected · Limit {limit} per commit. Select a batch, or prepare the first {limit} selected files and rescan after committing.</p>
        <div className="boilerplate-list">{visible.map(row => {
          const value = boilerplateStatus(row.inspection, row.classification);
          const isForced = forced.includes(row.path);
          return <div className="boilerplate-row" key={row.path} data-available={value === 'Available' && !isForced}>
            <div className="boilerplate-row-main">
              <input type="checkbox" aria-label={'Select ' + row.path} checked={selected.includes(row.path) && eligible(row)} disabled={busy || !eligible(row)} onChange={event => toggle(row, event.target.checked)}/>
              <div className="boilerplate-row-info"><strong>{row.path}</strong><small>{row.classification ? row.classification.category + ' · ' + row.classification.pageType : 'Classification required'}</small>
                <small data-status={value}>{value}{blocked(row.path) ? ' · Editor changes' : ''}</small></div>
              <button type="button" title="Inspect / Edit" aria-label={'Edit ' + row.path} disabled={busy} onClick={() => { setEditing(editing === row.path ? '' : row.path); setOverride(row.classification ?? infer(row) ?? initial); }}><Pencil size={15}/></button>
              {value === 'Available' && <label><input type="checkbox" aria-label={'Force ' + row.path} checked={isForced} disabled={busy || blocked(row.path)} onChange={event => force(row, event.target.checked)}/> Force</label>}
            </div>
            {editing === row.path && <div className="boilerplate-edit"><InspectionTable row={row} classification={override}/><ClassificationFields value={override} change={setOverride} disabled={busy}/>
              <div className="workspace-actions"><button type="button" onClick={() => setEditing('')}>Cancel</button><button type="button" disabled={busy || !identification(override.category, override.pageType)} onClick={() => applyOverride(row)}>Apply override</button></div></div>}
          </div>;
        })}</div>
        <button type="button" disabled={busy || !selectedRows.length || limit < 1} onClick={() => prepare(selectedRows.slice(0, limit))}>Inject Selected ({Math.min(selectedRows.length, limit)})</button>
      </>}
    </>}
    {busy && <div className="workspace-actions"><p role="status">{progress || 'Processing boilerplate…'}</p><button type="button" onClick={() => { request.current?.abort(); setBusy(false); setProgress(''); }}>Cancel operation</button></div>}
    {error && <p className="workspace-alert" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <p>Injection prepares unsaved repository changes in the existing Source Control. Review diffs and explicitly confirm the commit there. No draft is created.</p>
  </section>;
}
