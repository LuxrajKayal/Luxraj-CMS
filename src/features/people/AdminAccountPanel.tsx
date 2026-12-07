import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { MemberAccount, MemberFields } from '../../../supabase/functions/_shared/member-contracts';
import { memberRequest, workspaceError, workspaceRequest } from '../workspace/api';
import { AccountDetails } from './AccountDetails';
import { memberFile, memberOutput } from './memberFiles';
import { checkPublicPicture } from '../settings/ProfilePictureLocationPage';
import { PersonAvatar } from './MemberWorkspace';
import { usePeopleConfirm } from './PeopleConfirm';
import { picturePublicUrl } from '../../../supabase/functions/_shared/member-contracts';
import type { ProfilePictureLocation } from '../../../supabase/functions/_shared/workspace-contracts';
import { RepositoryFilePicker } from '../website-controls/RepositoryFilePicker';
import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { Upload, FolderOpen, ExternalLink, Trash2 } from 'lucide-react';
import { draftRequest } from '../workspace/draftFiles';
import { verifyPublicPicture } from '../file-manager/profile-proof';

export function AdminAccountPanel({ account, finished, cancelled, standalone=false, accountOnly=false, profileOnly=false }: { account: MemberAccount | null; finished(message: string): void; cancelled?():void; standalone?:boolean; accountOnly?:boolean; profileOnly?:boolean }) {
  const {confirm,confirmation}=usePeopleConfirm();
  const [fields, setFields] = useState<MemberFields>({
    full_name: '', birth_date: '', gender: '', role: 'author', qualifications: '', description: '',
    ...account?.profile, email: account?.email ?? '',
  });
  const [initialFields]=useState(()=>JSON.stringify(fields));
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      // Send only fields operated by this form. Picture and authorization state are backend-controlled.
      const { full_name, birth_date, gender, role, qualifications, description, email } = fields;
      await memberRequest({ action: 'people_save', id: account?.id,
        fields: { full_name, birth_date, gender, role, qualifications, description, email }, ...(account ? {} : { password }) });
      setPassword('');
      finished(account ? 'Account updated.' : 'Account created. Share the credentials with the user yourself.');
    } catch (failure) { setError(workspaceError(failure)); }
    finally { setBusy(false); }
  }
  async function erase() {
    if (!account || !await confirm('Permanently delete ' + account.email + ' and their profile, assignments, tasks and private work? Committed GitHub files are kept.')) return;
    setBusy(true);
    setError('');
    try {
      await memberRequest({ action: 'people_delete', id: account.id });
      finished('Account deleted.');
    } catch (failure) { setError(workspaceError(failure)); }
    finally { setBusy(false); }
  }
  async function cancel(){if(JSON.stringify(fields)!==initialFields||password){if(!await confirm('Discard unsaved account changes?'))return;}setPassword('');cancelled?.();}
  return <section className="people-panel">
    <h2>{accountOnly ? 'Account administration' : account ? 'Personal information' : 'Add New User'}</h2>
    {account?.profile?.disabled && <p>Workspace disabled pending account deletion.</p>}
    <form onSubmit={event => void save(event)}>
      <fieldset disabled={busy || account?.profile?.disabled}>
        {accountOnly ? <label>Login email<input type="email" required value={fields.email} onChange={event=>setFields({...fields,email:event.target.value})}/></label> : <AccountDetails fields={fields} update={setFields} hideEmail={profileOnly} />}
        {!account && <label>Assigned password<input type="password" required minLength={8} maxLength={256}
          autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} /></label>}
        <div className="people-toolbar"><button type="submit" className="people-primary">{account ? 'Save account' : 'Create account'}</button></div>
      </fieldset>
    </form>
    {cancelled&&<button type="button" disabled={busy} onClick={()=>void cancel()}>Cancel</button>}
    {error && <p role="alert">{error}</p>}
    {account&&!profileOnly&&<section className="people-picture"><h3>Account deletion</h3><p>Only delete accounts when their private work and profile are no longer needed.</p><button className="people-danger" type="button" disabled={busy} onClick={()=>void erase()}>Delete account</button></section>}
    {!standalone&&account?.profile&&<AdminPicture key={account.profile.pending_picture??'none'} account={account}/>}
    {confirmation}
  </section>;
}

export function AdminPicture({account,refreshed,manage=false}:{account:MemberAccount;refreshed?():void;manage?:boolean}) {
  const profile=account.profile;
  const picture=profile?.pending_picture;
  const pending=profile?.picture_state==='pending';
  const [operation,setOperation]=useState<'upload'|'existing'|null>(null);
  const [location,setLocation]=useState<ProfilePictureLocation|null>(null);
  const [repositoryName,setRepositoryName]=useState('');
  const [folder,setFolder]=useState('');
  const [filename,setFilename]=useState('');
  const [existing,setExisting]=useState('');
  const [picker,setPicker]=useState<'folder'|'image'|null>(null);
  const [preview,setPreview]=useState<Blob|null>(null);
  const [direct,setDirect]=useState<File|null>(null);
  const [url,setUrl]=useState('');
  const [decoded,setDecoded]=useState(false);
  const [comment,setComment]=useState('');
  const [returning,setReturning]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [verification,setVerification]=useState('');
  const {confirm,confirmation}=usePeopleConfirm();
  const slug=(profile?.full_name??'author').trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'author';
  const name=filename.trim().replace(/\.webp$/i,'')+'.webp';
  const target=folder+'/'+name;
  const publicUrl=location ? picturePublicUrl(location,operation==='existing'?existing:target) : '';
  const valid=!!filename.trim()&&filePath([name])&&!!publicUrl;
  useEffect(()=>{
    const controller=new AbortController();
    workspaceRequest({action:'profile_picture_location'},controller.signal).then(({location:next})=>{
      if(controller.signal.aborted)return;
      setLocation(next);setFolder(next?.folder??'');setFilename(slug);
      if(next)workspaceRequest({action:'load'},controller.signal).then(w=>{if(!controller.signal.aborted)setRepositoryName(w.repositories.find(r=>r.id===next.repositoryId)?.name??'');}).catch(()=>{});
    }).catch(e=>{if(!controller.signal.aborted)setError(workspaceError(e));});
    return()=>controller.abort();
  },[account.id,slug]);
  useEffect(()=>{
    if(!preview){setUrl('');return;}
    const object=URL.createObjectURL(preview);setUrl(object);return()=>URL.revokeObjectURL(object);
  },[preview]);
  useEffect(()=>{
    if(manage||!pending||!picture||profile?.picture_review)return;
    const controller=new AbortController();
    memberRequest({action:'people_picture',userId:account.id,pictureId:picture},controller.signal)
      .then(async r=>{const blob=await memberFile(r.file);if(!controller.signal.aborted){setDecoded(false);setPreview(blob);}})
      .catch(e=>{if(!controller.signal.aborted)setError(workspaceError(e));});
    return()=>controller.abort();
  },[account.id,pending,picture,profile?.picture_review,manage]);
  async function selectScope(){
    if(!location)throw new Error('invalid_profile_destination');
    const w=await workspaceRequest({action:'load'});
    if(w.selection?.repositoryId!==location.repositoryId||w.selection?.branch!==location.branch){
      if(!await confirm('Switch the active repository workspace to the saved picture destination? Your saved drafts are kept.'))return false;
      await workspaceRequest({action:'select',repositoryId:location.repositoryId,branch:location.branch});
    }
    return true;
  }
  async function browse(kind:'folder'|'image'){
    setBusy(true);setError('');
    try{if(await selectScope())setPicker(kind);}catch(e){setError(workspaceError(e));}finally{setBusy(false);}
  }
  function choose(file?:File){
    if(!file)return;setError('');setDecoded(false);setDirect(null);setPreview(null);
    if(file.size<15000||file.size>150000||!/\.webp$/i.test(file.name)){setError('Choose a WebP image between 15 and 150 KB.');return;}
    setFilename(file.name.replace(/\.webp$/i,''));setDirect(file);setPreview(file);
  }
  async function stage(){
    if(!location||!valid||!decoded||(!pending&&!direct))return;
    setBusy(true);setError('');
    try{
      if(!await selectScope())return;
      const scope={repositoryId:location.repositoryId,branch:location.branch};
      const directory=await workspaceRequest({action:'file_manager_tree',...scope,path:folder.split('/')});
      let replaceBlob:string|undefined;
      if(directory.entries.some(e=>e.name.toLowerCase()===name.toLowerCase())){
        const item=directory.entries.find(e=>e.name===name);
        if(!item||item.kind!=='file')throw new Error('commit_file_conflict');
        const inspection=await workspaceRequest({action:'file_inspect',...scope,path:target.split('/'),commit:directory.commit});
        if(!inspection.original?.blob)throw new Error('commit_file_conflict');
        if(!await confirm('Replace existing repository file '+target+'? Other profiles or pages using this URL may also show the replacement.'))return;
        replaceBlob=inspection.original.blob;
      }
      const args={filename:name,destinationPath:target,...(replaceBlob?{replaceBlob}:{})};
      if(pending&&picture)await memberRequest({action:'people_stage_picture',userId:account.id,pictureId:picture,...args});
      else if(direct)await memberRequest({action:'people_upload_picture',userId:account.id,file:await memberOutput(crypto.randomUUID(),direct.name,direct),...args});
      setNotice('Picture staged. Confirm the commit in Source Control.');setDirect(null);setOperation(null);
    }catch(e){setError(workspaceError(e));}finally{setBusy(false);}
  }
  async function assign(){
    if(!existing||!publicUrl)return;
    setBusy(true);setError('');
    try{
      if(!await checkPublicPicture(publicUrl))throw new Error('The selected image is not publicly accessible yet.');
      if(!await confirm('Assign this existing public picture? No repository file will be changed.'))return;
      await memberRequest({action:'people_assign_picture',userId:account.id,path:existing,expectedUrl:publicUrl});
      setOperation(null);setExisting('');setNotice('Existing public picture assigned.');refreshed?.();
    }catch(e){setError(workspaceError(e));}finally{setBusy(false);}
  }
  async function returnPicture(){
    if(!picture||!comment.trim())return;
    setBusy(true);setError('');
    try{await memberRequest({action:'people_return_picture',userId:account.id,pictureId:picture,comment});setNotice('Picture returned for correction.');refreshed?.();}
    catch(e){setError(workspaceError(e));}finally{setBusy(false);}
  }
  async function removePicture(){
    if(!await confirm('Remove this profile picture reference? The published file and Git history are kept.'))return;
    setBusy(true);setError('');
    try{await memberRequest({action:'people_remove_picture',userId:account.id});refreshed?.();setNotice('Profile picture removed.');}
    catch(e){setError(workspaceError(e));}finally{setBusy(false);}
  }
  async function verify(){
    if(!profile?.approved_picture_url)return;setVerification('Checking…');
    try {
      const proof = await draftRequest({ action: 'fs_profile_proof', userId: account.id });
      const verified = proof.sha256 ? await verifyPublicPicture(proof.url, proof.sha256, AbortSignal.timeout(15000))
        : await checkPublicPicture(proof.url);
      setVerification(verified ? 'Public picture loads successfully.' : 'Public picture unavailable. Check website deployment.');
    } catch (error) { setVerification(workspaceError(error)); }
  }
  const editing=(!manage&&pending&&!profile?.picture_review&&!notice)||operation==='upload';
  return <section className="people-panel picture-workspace">
    <h2>{pending?'Profile picture review':'Profile picture'}</h2>
    <div className="picture-comparison">
      <div className="picture-preview-card"><small>Current public picture</small><PersonAvatar name={profile?.full_name??account.email} url={profile?.approved_picture_url} previousUrl={profile?.previous_picture_url}/><strong>{profile?.approved_picture_url?'Published':'Not published'}</strong></div>
      {(editing||operation==='existing')&&<div className="picture-preview-card"><small>{pending?'Submitted picture':'New picture'}</small>
        {operation==='existing'&&publicUrl?<img className="people-avatar" src={publicUrl} alt="Selected public picture" referrerPolicy="no-referrer"/>:url?<img className="people-avatar" src={url} alt={pending?'Pending profile picture':'Super Admin upload preview'} onLoad={()=>setDecoded(true)} onError={()=>{setDecoded(false);setError('Invalid WebP preview.');}}/>:<p>Choose an image</p>}</div>}
    </div>
    {profile?.approved_picture_url&&<div className="picture-public-url"><small>Public URL</small><code>{profile.approved_picture_url}</code><div className="people-toolbar"><a href={profile.approved_picture_url} target="_blank" rel="noreferrer"><ExternalLink size={14}/> Open public picture</a><button disabled={busy} onClick={()=>void verify()}>Verify public picture</button></div>{verification&&<p role="status">{verification}</p>}</div>}
    {profile?.picture_state==='returned'&&<p>Returned: {profile.picture_comment}</p>}
    {manage&&pending&&!profile?.picture_review&&<p>Picture submitted or staged. <Link to={'/pending-reviews?tab=profiles&user='+account.id}>Open picture review</Link> · <Link to="/source-control">Source Control</Link></p>}
    {profile?.picture_review&&<p>GitHub review in progress. <Link to={'/source-control/commit?review='+profile.picture_review}>Verify in Source Control</Link></p>}
    {manage&&!pending&&!profile?.disabled&&!profile?.picture_review&&!operation&&<div className="people-toolbar"><button className="people-primary" onClick={()=>{setOperation('upload');setNotice('');setError('');}}><Upload size={16}/> Upload from device</button><button onClick={()=>{setOperation('existing');setNotice('');setError('');void browse('image');}}><FolderOpen size={16}/> Select from repository</button>{profile?.approved_picture_url&&<button className="people-danger" disabled={busy} onClick={()=>void removePicture()}><Trash2 size={16}/> Remove picture</button>}</div>}
    {operation==='upload'&&<label>Choose WebP picture (15–150 KB)<input type="file" accept="image/webp,.webp" disabled={busy} onChange={e=>{choose(e.target.files?.[0]);e.target.value='';}}/></label>}
    {(editing||operation==='existing')&&<>
      {location?<><div className="picture-destination"><small>Website · {repositoryName||'Saved repository'} / {location.branch}</small>
        {operation==='existing'?<div className="people-toolbar"><code>{existing||'No picture selected'}</code><button disabled={busy} onClick={()=>void browse('image')}>Browse pictures</button></div>:<>
        <label>Publication filename<div className="picture-filename"><input value={filename} maxLength={245} onChange={e=>setFilename(e.target.value)} disabled={busy}/><span>.webp</span></div></label>
        <div className="people-toolbar"><code>{folder}</code><button disabled={busy} onClick={()=>void browse('folder')}>Browse folders</button></div></>}
        <small>Resolved public URL</small><code>{publicUrl||'Select a path inside the published website.'}</code></div></>:<p>Configure the shared profile picture destination in Settings before publishing.</p>}
      <div className="people-toolbar picture-actions">
        {operation&&<button disabled={busy} onClick={()=>{setOperation(null);setExisting('');setDirect(null);setPreview(null);setError('');}}>Cancel</button>}
        {pending&&<button disabled={busy} onClick={()=>setReturning(v=>!v)}>Return for correction</button>}
        {operation==='existing'?<button className="people-primary" disabled={busy||!publicUrl||!existing} onClick={()=>void assign()}>Assign selected picture</button>:<button className="people-primary" disabled={busy||!valid||!decoded} onClick={()=>void stage()}>{pending?'Approve & Stage':'Stage picture'}</button>}
      </div>
      {returning&&<div className="picture-destination"><label>Correction comment<textarea value={comment} maxLength={2000} onChange={e=>setComment(e.target.value)}/></label><button className="people-danger" disabled={busy||!comment.trim()} onClick={()=>void returnPicture()}>Return picture</button></div>}
    </>}
    {picker&&location&&<RepositoryFilePicker scope={{repositoryId:location.repositoryId,branch:location.branch}} initialPath={folder} label={picker==='folder'?'Choose publication folder':'Choose existing profile picture'} folderOnly={picker==='folder'} imageOnly={picker==='image'} imageUrl={path=>picturePublicUrl(location,path)} onPick={paths=>{const path=paths[0];if(picker==='folder'){if(!picturePublicUrl(location,path+'/sample.webp')){setError('Select a folder within the published website.');return;}setFolder(path);}else{if(!picturePublicUrl(location,path)){setError('Select an image within the published website.');return;}setExisting(path);}setPicker(null);setError('');}} onCancel={()=>setPicker(null)}/>}
    {confirmation}
    {notice&&<p role="status">{notice} {notice.includes('staged')&&<Link to="/source-control">Open Source Control</Link>}</p>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
