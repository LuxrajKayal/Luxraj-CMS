# Local application preferences

Website Controls and App Engine share the same parent-origin local preference provider. Applications remain in the existing isolated sandbox. Preferences are scoped to the authenticated user, execution module and stable application ID, and retained in IndexedDB on this browser profile. Existing App Engine localStorage settings are unchanged.

## Application settings

Use the existing LuxrajCMS bridge (available in both modes):

```js
await LuxrajCMS.ready;
const saved = await LuxrajCMS.preferences.getItem("settings");
if (saved !== null) restoreSettings(saved);
// On a meaningful setting change:
await LuxrajCMS.preferences.setItem("settings", {
  theme: "dark", interval: 15, includeNested: true
});
```

Values may be JSON strings, numbers, booleans, null, arrays or objects. Methods are asynchronous: getItem(key), setItem(key, value), has(key), getAll(), removeItem(key), clear(). Missing keys return null; use has to distinguish a stored null. clear removes custom settings only. The app chooses which values to persist and how to restore them. Ordinary window.localStorage inside the isolated iframe is not overridden. Existing apps do not automatically persist their custom variables.

## Remember local inputs and outputs

```js
// Run when the application opens, without prompting for a new selection.
const result = await LuxrajCMS.localFiles.restore("sourceFiles");
for (const { path, file } of result.files) {
  // File is freshly read from disk, not a saved snapshot.
  console.log(path, await file.text());
}
// On an explicit Choose Files action:
const chosen = await LuxrajCMS.localFiles.selectFiles("sourceFiles", { multiple: true });
// On a Reconnect action if browser permissions were lost:
const restored = await LuxrajCMS.localFiles.reconnect("sourceFiles");
// On a Forget action:
await LuxrajCMS.localFiles.forget("sourceFiles");
```

Use distinct keys for distinct input fields. A file selection returns kind, access, name, files (array of path and File), unavailable (array of name and reason), and truncated. A missing selection has kind null. Preserve the selected order, including duplicate basenames. An unavailable file does not invalidate other files. A canceled picker does not replace the saved selection.

```js
// Choose the directory once; subsequent launches can read it without selecting again.
await LuxrajCMS.localFiles.selectDirectory("sourceFolder", { mode: "read" });
const folder = await LuxrajCMS.localFiles.restore("sourceFolder");
const scanned = await LuxrajCMS.localFiles.readDirectory("sourceFolder", {
  extensions: [".html", ".htm", ".css", ".js"]
});
```

Directory restore returns its descriptor and permission status; readDirectory reads its current contents recursively, preserving relative paths and excluding .git. Empty extensions means all eligible files. Apps must check unavailable and truncated before assuming a scan is complete.

For an authorized administrator in Local output mode (App Engine) or Local execution mode (Website Controls), choose a writable output folder using selectDirectory(key, {mode:"readwrite"}). Then writeFile(key, ["relative", "file.html"], content) accepts text, Blob or ArrayBuffer and resolves after the write finishes. The same selected folder can be used as an input. Do not write automatically on startup; present an application-level preview and approval before applying changes. Each write is individual, not a transactional multi-file operation. Existing directory output behavior remains available. Members cannot use this new writable-directory API. forgetAll removes saved handles only, not custom settings or files on disk.

## Security and limits

The trusted parent chooses files via the browser picker using a real user click; native handles are never returned to the sandbox. Permission is checked again when restoring files or writing. If permission is lost, reconnect prompts via trusted parent controls; browsers may require separate authorization for each file. Unsupported browsers can still use ordinary application file inputs and downloads, but cannot remember OS file handles. Absolute system paths, background access and guaranteed permanent permissions are not supported. Browser storage clearing or eviction may remove preferences. No cross-device syncing. Do not save passwords or secrets.

Limits: 1 MiB of JSON settings per user/application/module; 64 named selections and 2,000 saved handles per scope; one read returns up to 2,000 files and 256 MiB of file metadata-backed content; directory traversal visits at most 20,000 entries; each output file at most 8 MiB. Browser storage quotas also apply. The provider rejects malformed values, oversized data and too many simultaneous requests. App Engine deletion attempts to clear the current user's local preferences. Revocation and logout close the running session; local data on other devices cannot be remotely erased.

## Validation

Unit tests cover preference validation, 100-file restoration, missing permissions, changed file content and recursive directory reads. The Chromium fixture exercises both bridge modes, isolated scopes, persistence across sandbox relaunch, real IndexedDB handle serialization using the browser-private filesystem, and settings/handle cleanup. Real OS folder selection and permission persistence require interactive acceptance testing in a supported browser.
