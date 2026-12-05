# Luxraj CMS — Native App Engine
## Section 5 — Architecture Research and Implementation Strategy

The purpose of this architecture study is to determine how the approved Vision, Interface Design and Development Checklist can be implemented within the existing Luxraj CMS, with the minimum necessary changes to its core architecture.

The research is based on the actual `main` branch source code, rather than designing an independent CMS architecture from scratch.

## 5.1 — Existing CMS architecture

The existing CMS already contains much of the infrastructure required by the proposed App Engine.

| Existing technology | Responsibility |
|---|---|
| React | CMS interface and component management |
| TypeScript | Existing CMS application logic |
| Vite | Frontend compilation and packaging |
| React Router | Navigation and viewport management |
| GitHub Pages | Static CMS hosting |
| GitHub App | Authorized repository operations |
| Supabase | Authentication, permissions, persistent data and backend services |
| Lucide | Interface icons |
| Vitest | Existing frontend testing |

The CMS itself is a client-side web application. Therefore, the proposed native browser execution model is compatible with its fundamental architecture.

Importantly, **the CMS can continue using React and TypeScript internally, while newly installed applications use ordinary HTML, CSS and JavaScript.** There is no need to convert every installed application into a React component or require a new CMS build whenever its source files change.

Sources: [package.json](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/package.json), [Vite configuration](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/vite.config.ts), [Deployment workflow](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/.github/workflows/deploy-pages.yml).

## 5.2 — Integration with the existing CMS interface

The current CMS already provides a common sidebar, protected routing system, reusable topbar components and a workspace layout.

| Existing source file | Required integration |
|---|---|
| `dashboardNavigation.ts` | Add the App Engine navigation entry |
| `DashboardLayout.tsx` | Associate the App Engine icon with the navigation entry |
| `AppRoutes.tsx` | Register the App Engine pages and protected routes |
| `ModuleChrome.tsx` | Reuse existing topbar and panel components |
| `MemberWorkspace.tsx` | Integrate assigned native applications into member workstations |

There is one small difference between the illustrations and the current `main` branch: the actual sidebar contains a **Code Injector** entry that is not shown in the illustrations. It should be preserved.

The App Engine should be introduced as another independent CMS feature, not as a replacement for Website Controls.

```text
Luxraj CMS
├── Dashboard
├── Repositories
├── Code Editor
├── File Manager
├── Website Controls
├── Source Control
├── App Engine
│   ├── Create App
│   ├── Run App
│   └── Assign Apps to Members
├── Code Injector
├── Users & Permissions
├── Pending Reviews
├── Chat
└── Settings
```

*Integration with the existing CMS shell, retaining all existing features.*

The entry point does not require a separate dashboard engine. It is simply a navigation page with three cards.

Sources: [Dashboard navigation](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/src/app/layouts/dashboardNavigation.ts), [Dashboard layout](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/src/app/layouts/DashboardLayout.tsx), [Application routes](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/src/app/routes/AppRoutes.tsx).

## 5.3 — Overall implementation architecture

The best approach is to develop one independent App Engine module inside the existing CMS, reusing its current backend services.

```mermaid
flowchart TD
    B[User's Browser] --> E
    subgraph CMS[Luxraj CMS]
        E[Native App Engine] --> C[Creation]
        E --> R[Execution]
        E --> A[Assignment]
        C --> N[Native Application Runtime]
        R --> N
        A --> N
        N --> S[Existing CMS Service Interface]
    end
    S --> G[GitHub: Application source files]
    S --> U[Supabase: Assignments and drafts]
```

The responsibilities will be clearly separated:

- **Browser:** Application execution, processing and rendering.
- **App Engine:** Installation, lifecycle management, file-operation routing and assignment.
- **GitHub:** Permanent application source storage and version history.
- **Supabase:** Existing authentication, assignment data, drafts and authorized backend communication.

No additional execution infrastructure is required.

## 5.4 — Proposed source-code organization

Following the existing feature-based structure of Luxraj CMS, the new frontend module can be organized as follows:

```text
src/
└── features/
    └── app-engine/
        ├── AppEnginePage.tsx
        ├── CreateAppPage.tsx
        ├── RunAppsPage.tsx
        ├── AppExecutionPage.tsx
        ├── AppAssignmentPage.tsx
        ├── NativeRuntime.ts
        ├── FileOperations.ts
        ├── FileControls.tsx
        ├── ExecutionLog.ts
        ├── appPreferences.ts
        ├── api.ts
        └── app-engine.css
```

The backend can be extended within the existing `github-workspace` Edge Function:

```text
supabase/
├── functions/
│   ├── github-workspace/
│   │   └── app-engine.ts
│   └── _shared/
│       └── app-engine-contracts.ts
└── migrations/
    └── [native app registry and assignments]
```

These are proposed file names, not finalized implementation decisions. They describe responsibilities without introducing a new framework, build system or separate application server.

The current Website Controls feature and its sandbox runtime should remain operational and independent.

## 5.5 — Application source storage

Store applications on main in LuxrajKayal/Luxraj-CMS. The Super Admin selects a parent folder using the existing repository explorer. Save restores the last selected parent when available and prepares a subfolder named for the application. Preserve original filenames and accept one HTML entry file, at most one CSS file and at most one JavaScript file. Embedded dependencies stay in HTML. External CDN resources are supported under the browser’s policies.

### Application registry

Rather than scanning the entire repository whenever the Run Apps page opens, the existing Supabase database can maintain a small application registry.

The registry would contain only essential information:

| Field | Purpose |
|---|---|
| Application ID | Permanent unique identity |
| Name | User-visible application name |
| Description | Optional application description, editable in Run Apps and Modify App |
| Directory path | Location of application files |
| Entry HTML | Application's starting file |
| Icon path | Application icon location |
| Source revision | Installed Git commit reference |

The application source files themselves will remain in GitHub. Supabase will only maintain the information necessary to find, manage and assign them.

This follows the general pattern already used by the existing Website Controls registration system.

Source: [website-controls.ts](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/supabase/functions/github-workspace/website-controls.ts).

## 5.6 — Application installation mechanism

The existing CMS GitHub connection is already capable of authenticated repository read and write operations. The GitHub App's access tokens are generated on the backend and scoped to the relevant repository.

Therefore, a second GitHub authentication system is unnecessary.

The application installation workflow can be:

1. Select application icon and dependencies.
2. Validate application files.
3. Open the existing Windows-style repository explorer on Save and show the remembered parent folder when available.
4. On confirmed destination, directly commit all files together under the application-named subfolder in LuxrajKayal/Luxraj-CMS on main.
5. Register the installed Git revision and make the application available in Run Apps and Assign Apps.

The CMS installation uses neither intermediate drafts nor a Source Control review. The owner-initiated direct commit applies to installation. Generated outputs use the regular draft and publishing workflow.

All dependencies should be written as one application-level change rather than as independent, partially completed installations.

The current GitHub implementation already uses `createCommitOnBranch` with an expected branch-head SHA. GitHub supports multiple file additions and deletions in this operation.

However, the current CMS `writeCommit()` implementation only supplies file additions. **Application deletion and removal of obsolete dependencies will require extending that capability.**

Application registration should succeed only after the required repository changes have succeeded. Any interrupted registration must remain recoverable.

The actual application Save operation will necessarily produce a Git commit when publishing files to the repository. This is different from Section 4's restriction on AI agents committing development work: the CMS administrator initiates and authorizes application installation through the CMS.

Sources: [GitHub connection implementation](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/supabase/functions/github-connection/github.ts), [Current commit engine](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/supabase/functions/github-workspace/commits.ts), [GitHub GraphQL mutations](https://docs.github.com/en/graphql/reference/mutations#createcommitonbranch).

## 5.7 — Native Application Runtime: the most important component

This is the central technical challenge of the entire project.

There are three practical methods of executing uploaded HTML, CSS and JavaScript inside an existing web application without an iframe.

| Method | Advantages | Disadvantages |
|---|---|---|
| Direct DOM insertion | Simple, compatible with ordinary HTML | CSS and JavaScript conflicts with CMS |
| Shadow DOM with native JavaScript execution | CSS encapsulation and native execution | Application scripts must target their own root |
| Runtime conversion into React components | Integration with React | Unnecessary complexity and application conversion |

**Recommended method: Shadow DOM with native JavaScript execution and a small application lifecycle interface.**

Shadow DOM is a standard browser feature. It is neither an iframe nor a sandbox. It allows the application to maintain its own visual structure and CSS without unintentionally changing the surrounding CMS interface. It does not provide JavaScript security isolation.

```text
Luxraj CMS
├── Existing CMS Sidebar
└── Execution
    ├── Application Host Element
    │   └── Shadow DOM
    │       ├── Application HTML
    │       ├── Application CSS
    │       └── Application JavaScript
    └── Execution Log / Back
```

*Native execution inside the existing CMS document. JavaScript executes in the shared browser environment, not in an isolated Shadow DOM JavaScript realm.*

### Why CSS encapsulation is necessary

Suppose an uploaded application contains:

```css
button {
    background: red;
}

body {
    background: black;
}

h1 {
    font-size: 50px;
}
```

Without CSS encapsulation, these styles could affect the entire CMS.

With Shadow DOM, ordinary application styles remain scoped to the application's DOM tree. Document-level selectors such as `body`, `html` and `:root` must be adapted to the application host where appropriate.

The CMS interface remains visually independent of the installed application's styling.

### HTML loading

The runtime will retrieve the HTML file, identify its application content and mount it inside the application viewport.

Simply assigning HTML to `innerHTML` does not execute embedded script elements. JavaScript must be loaded and executed deliberately by the runtime.

The application loader must therefore handle:

- HTML content insertion.
- Stylesheet loading.
- JavaScript loading.
- Relative dependency paths.
- Dependency execution order.
- Application initialization.
- Application closure and cleanup.

### JavaScript compatibility

There is an important limitation with Shadow DOM.

An ordinary application may contain:

```javascript
document.getElementById("generate");
```

When its interface is inside a Shadow DOM tree, this lookup will not find the application's internal element.

The application would instead use its supplied root:

```javascript
root.getElementById("generate");
```

This means that completely arbitrary existing web applications cannot be guaranteed to work without adaptation.

I do not recommend developing a complicated JavaScript rewriting engine to overcome this. A small, documented application development convention would be considerably simpler and more reliable.

References: [MDN — Using Shadow DOM](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_shadow_DOM), [MDN — Element.innerHTML](https://developer.mozilla.org/en-US/docs/Web/API/Element/innerHTML).

## 5.8 — Application lifecycle interface

I recommend a minimal JavaScript lifecycle convention for installed applications.

An example of an application's `app.js`:

```javascript
export function mount(root, cms) {

    const button = root.querySelector("#generate");

    function generate() {
        // Application functionality
    }

    button.addEventListener("click", generate);

    return function cleanup() {
        button.removeEventListener("click", generate);
    };
}
```

The `root` represents the application's own interface, and `cms` provides access to supported CMS integration facilities.

This allows developers to continue writing normal HTML, CSS and JavaScript.

The runtime loads the application, calls its initialization function and retains its cleanup function.

The runtime supports embedded scripts and the optional standalone JavaScript file. A module can export the mount function shown above. Classic application scripts receive the application root and CMS services as local bindings and can also define a mount function. Use the supplied root for DOM queries.

Use ordinary file inputs and download links in the application root. For programmatic file pickers, detached download links or direct Blob output, use `cms.openFile(input)`, `cms.download(anchor)` or `cms.saveFile(blob, filename)`. These use the same two modes in each direction. Use `cms.signal`, `cms.onCleanup` and the managed timer methods to release application resources. Applications can use `cms.setDirty(true)` to request a confirmation while their work is unsaved and `cms.console` or `cms.log` to write to their local execution log.

| Lifecycle operation | Engine responsibility |
|---|---|
| Open | Retrieve the installed application |
| Mount | Display HTML and CSS |
| Initialize | Execute application JavaScript |
| Execute | Allow normal browser-based operation |
| Resize | Adjust viewport without remounting |
| Close | Invoke application cleanup |
| Unmount | Remove application elements and managed resources |

The engine can also use `AbortController` for its own event listeners and pending requests.

One limitation must be acknowledged: removing a script element does not undo arbitrary JavaScript that has already executed. Applications must cooperate with lifecycle cleanup, especially when using global listeners, timers, workers or external libraries.

An unresponsive JavaScript application can also block the CMS's main browser thread. Without isolation, the engine cannot guarantee that arbitrary code can always be stopped independently.

Reference: [MDN — AbortController](https://developer.mozilla.org/en-US/docs/Web/API/AbortController).

## 5.9 — Application loading from GitHub

The current CMS already contains repository-reading infrastructure in:

`supabase/functions/github-workspace/git.ts`

It supports repository directory retrieval, Git blob retrieval, commit-specific file access, file-size validation and content-integrity checking.

The Native App Engine should use this existing infrastructure.

The launch process should retrieve all dependencies from the same installed Git revision, preventing a situation where HTML is loaded from one version and JavaScript from another.

The application's source files do not need to be included in the CMS's Vite compilation process.

```mermaid
flowchart TD
    A[Select Run Application] --> B[Retrieve installed Git revision]
    B --> H[HTML]
    B --> C[CSS]
    B --> J[JavaScript]
    H --> R[Native Browser Execution]
    C --> R
    J --> R
```

JavaScript module loading can use browser-native dynamic imports. However, local relative imports and resources must be resolved deliberately when source files are retrieved as bytes or Blob URLs.

The single HTML file is the entry point. Resolve references to the optional CSS and JavaScript by original filename and support embedded dependencies and external CDN resources. A module bundler is unnecessary.

Source: [Existing Git workspace implementation](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/supabase/functions/github-workspace/git.ts).

Reference: [MDN — Dynamic import](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/import).

## 5.10 — Input and output interception research

The existing Sandbox Engine already implements most of the desired behavior.

I inspected the actual `bridge.ts` implementation and identified the following mechanisms.

| Existing mechanism | Purpose |
|---|---|
| `URL.createObjectURL()` | Records generated Blob objects |
| `URL.revokeObjectURL()` | Tracks released Blob URLs |
| `HTMLElement.prototype.click()` | Intercepts programmatically clicked file inputs and downloads |
| `HTMLInputElement.prototype.showPicker()` | Intercepts file-picker requests |
| Click event capture | Intercepts ordinary file input and download actions |
| `DataTransfer` | Supplies repository files to HTML file inputs |
| `input` and `change` events | Notifies the application of selected files |
| `MessageChannel` | Communicates between the sandbox and CMS |

The Native App Engine does not require the `MessageChannel`, sandbox handshake or parent-window communication.

The file-operation functionality, however, is highly relevant.

### Recommended implementation

Develop a native file-operation adapter based on the existing interception behavior, with two independent mode settings.

```text
File Controls
─────────────
Input
○ Select from Local
◉ Select from Repository
─────────────
Output
○ Save Locally
◉ Save as Draft
```

The right sidebar contains only the four approved options. All additional operations occur when the running application initiates them.

Unlike the existing engine, the input and output modes are independent.

| Input mode | Output mode | Result |
|---|---|---|
| Local | Local | Device-to-device processing |
| Local | Draft | Local files processed for repository publishing |
| Repository | Local | Repository files processed and downloaded |
| Repository | Draft | Repository-to-repository processing |

No additional execution mode is necessary.

Source: [Existing sandbox file-operation bridge](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/src/features/website-controls/bridge.ts).

## 5.11 — Local and repository file input

### Local file input

When an application invokes its existing file-selection control, the browser opens the native operating system file picker.

The engine should allow the ordinary browser operation rather than creating another upload system.

Native file picker invocation must respect browser user-activation requirements.

### Repository file input

The existing CMS already has a Windows-style file explorer:

`src/features/website-controls/RepositoryFilePicker.tsx`

The component supports:

- Directory navigation.
- Folder tree.
- Back, forward and parent-folder navigation.
- File search.
- List and grid views.
- Single and multiple file selection.
- Destination selection.
- Initial folder configuration.
- Cancellation.

There is no reason to develop another file explorer.

The existing component can be reused, with small extensions for remembered selections, general application-requested file-type filtering and authorized member access.

```mermaid
flowchart TD
    A[Application clicks Open File] --> B[Input mode: Repository]
    B --> C[Existing CMS Repository File Explorer]
    C --> D[Retrieve files and construct File objects]
    D --> E[Deliver files to application]
```

The existing Sandbox Engine already demonstrates the delivery mechanism:

```javascript
const transfer = new DataTransfer();

for (const file of selectedFiles) {
    transfer.items.add(file);
}

input.files = transfer.files;

input.dispatchEvent(new Event("input", {
    bubbles: true
}));

input.dispatchEvent(new Event("change", {
    bubbles: true
}));
```

The application receives ordinary browser-compatible files, regardless of whether they originated locally or from GitHub.

Source: [RepositoryFilePicker.tsx](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/src/features/website-controls/RepositoryFilePicker.tsx).

Reference: [MDN — HTMLInputElement.showPicker](https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/showPicker).

## 5.12 — Native file interception limitations

This requires careful implementation because the CMS and the installed application share one JavaScript environment.

The existing sandbox can override browser functions throughout its document because that document belongs exclusively to the sandboxed application.

The native runtime cannot safely copy that behavior unchanged.

For example, globally overriding:

```javascript
HTMLElement.prototype.click
```

could interfere with the Code Editor, File Manager, Chat or any other CMS feature.

My recommendation is to prioritize application-root-scoped event handling and a small explicit file interface for cases that cannot reliably be attributed to the running application.

Supported conventional HTML file inputs and download anchors should work automatically where possible.

Detached download elements, direct File System Access API calls, external library downloads and arbitrary network requests may require explicit application integration.

**Universal automatic interception of every possible browser file operation is not technically guaranteed without stronger execution isolation or application cooperation.**

We should not introduce complicated browser-function rewriting merely to claim universal compatibility.

## 5.13 — Output handling and draft storage

The existing CMS draft infrastructure is already sufficient for ordinary native application outputs.

The current `ControlRunner.tsx` performs these operations:

1. Receives the generated file bytes.
2. Determines the repository destination.
3. Inspects the original repository file.
4. Calculates SHA-256.
5. Checks unsaved Code Editor conflicts.
6. Calls the existing `file_save` operation.
7. Updates the draft status.

This workflow can be extracted into a reusable service or adapted for the Native App Engine.

### Existing backend services

| Service | Responsibility |
|---|---|
| `file_manager_tree` | Repository directory browsing |
| `file_inspect` | Inspect destination and original file |
| `file_save` | Save generated file as draft |
| `file_drafts` | Retrieve saved drafts |
| `file_comparison` | Compare original and modified file |
| Existing commit review | Review proposed repository changes |
| Existing commit confirmation | Publish authorized changes |

The current frontend also dispatches a `luxraj:pending-changes` event after draft operations. This already updates the CMS's pending-change indicators.

The Native App Engine should reuse this mechanism rather than adding another notification system.

### Existing limits

The current file service imposes an 8 MiB individual file limit. The inspected commit code also applies an 8 MiB aggregate byte limit to the files included in a commit.

These existing limits must be respected unless separately revised.

### Repository context limitation

The existing File Manager backend requires the requested repository and branch to match the administrator's selected CMS workspace.

Therefore, the Native App Engine must restore or select the appropriate working repository before calling these services, or introduce a narrowly scoped, authorized adaptation.

The application installation repository and the repository being processed by the application must remain separate concepts.

Sources: [ControlRunner.tsx](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/src/features/website-controls/ControlRunner.tsx), [File Manager backend](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/supabase/functions/github-workspace/file-manager.ts), [Workspace API](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/src/features/workspace/api.ts).

## 5.14 — Preference persistence and local execution logs

No additional backend storage service is necessary for these functions.

| Data | Recommended storage |
|---|---|
| Input mode | LocalStorage |
| Output mode | LocalStorage |
| Last repository | LocalStorage |
| Last branch | LocalStorage |
| Last selected paths | LocalStorage |
| Output destinations | LocalStorage |
| Sidebar collapsed state | LocalStorage |
| Execution logs | Bounded local browser storage |
| Last installation parent folder | LocalStorage |

LocalStorage can retain small configuration values across browser sessions. Generated files use the CMS draft system.

Preferences should be associated with both the authenticated user and the application ID.

For example:

```text
luxraj:app-engine:<user-id>:<app-id>
```

This prevents accidental mixing of preferences between different users or applications.

However, this namespacing is not a security boundary. Same-origin JavaScript can access browser storage belonging to the CMS.

### Execution log

The execution log should remain at the bottom of the viewport, as specified.

It should capture runtime initialization, application-reported messages, supported file operations, errors and application closure.

The engine should not permanently override the global browser console, and logs should not contain credentials or confidential file contents.

Logs stay exclusively in the browser. Cap storage at 5 MB and remove the oldest entries first as space is needed. Do not keep permanent log history or transmit logs to a server.

References: [MDN — Window.localStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage).

## 5.15 — Inter-Application File Communication

Reuse the CMS draft system. Super Admin can reopen generated drafts through Source Control or file access and choose when to commit them. Members use the picker in repository input mode for authorized repository files, folders and their own unsubmitted drafts. An unsubmitted draft may be opened in any application currently assigned to that member. On submission the draft is locked against reopening or modification by members. Saved data retention and deletion are controlled by the Super Admin.

Reuse repository input and Save as Draft for this workflow. Do not create a temporary file store, workflow engine, third mode or separate transfer page.

## 5.16 — Application assignment architecture

The current CMS already maintains member accounts and sandbox application assignments in Supabase.

The existing tables include:

| Existing table | Purpose |
|---|---|
| `cms_members` | CMS member profiles |
| `cms_member_apps` | Existing sandbox application assignments |
| `cms_member_files` | Private member-generated files |
| `cms_tasks` | Member tasks |
| `cms_task_submissions` | Submitted work |

The current `cms_member_apps` table is specifically structured around an external HTML application, repository, branch and predefined input paths.

It is therefore not suitable for direct reuse as the native application assignment table.

### Recommended new database tables

Two primary tables cover the application registry and member assignments.

**`cms_native_apps`**

| Column | Purpose |
|---|---|
| `id` | Application ID |
| `name` | Application name |
| `description` | Application description |
| `repository_id` | CMS source repository |
| `branch` | Application source branch |
| `directory` | Application directory |
| `entry_file` | HTML entry file |
| `icon_path` | Application icon |
| `source_commit` | Installed source revision |

**`cms_native_app_assignments`**

| Column | Purpose |
|---|---|
| `user_id` | Existing CMS member |
| `app_id` | Installed native application |

Keep the relationship between existing members and installed apps independent of Sandbox assignments. Store explicit member repository grants for a repository, branch, and individual file or folder path. Enforce those grants on the backend when listing directories and reading files.

No new role system, account system or team management system is necessary.

```mermaid
flowchart TD
    M[cms_members: Existing user accounts] --> S[cms_member_apps: Existing sandbox assignments]
    M --> N[cms_native_app_assignments: New native assignments]
    N --> A[cms_native_apps: Installed applications]
```

The existing assignment system remains untouched.

The proposed tables should follow the existing backend-controlled authorization pattern, including row-level security and explicit access restrictions.

Source: [Existing member database schema](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/supabase/migrations/20261126094753_cms_task17_permissions.sql).

Reference: [Supabase — Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).

## 5.17 — Member-side execution

The existing `MemberWorkspace.tsx` contains the member workstation and application launcher.

At present, the workstation obtains its assigned applications through `member_home` and launches sandbox applications through `member_launch`.

The new native application list should be maintained independently, while the same Native Runtime component can be reused for both administrator-side and member-side execution.

| Operation | Super Admin | Member |
|---|---|---|
| Create application | Yes | No |
| Modify application source | Yes | No |
| Delete application | Yes | No |
| Assign applications | Yes | No |
| Run installed applications | Yes | Assigned apps |
| Select local files | Yes | Yes |
| Read repository files | Authorized workspace | Authorized scope only |
| Save locally | Yes | Yes |
| Save drafts | Repository drafts | Private member drafts |
| Commit to GitHub | Existing authorized workflow | Existing submission workflow |

### Important finding

The current member backend only permits repository input paths explicitly associated with a sandbox application assignment.

Members cannot directly call the administrator's `file_manager_tree` and `file_save` operations.

Therefore, unrestricted reuse of the administrator's repository explorer for members would not work.

A member-authorized file-browsing and retrieval operation will be needed for native applications. Scope each request to the repository, branch and file or folder explicitly authorized by the Super Admin. A folder grant applies to files within that folder. Native assignment alone grants no repository access.

Similarly, the existing `member_save` operation validates sandbox assignment identifiers. Native applications require an adapted member-save operation that validates native assignments while reusing the existing private member file storage and existing submission and review. Members cannot commit or delete repository files. When revocation is detected, refresh the member viewport, close the running app and remove it from the launcher. Saved data remains under Super Admin control.

Source: [Existing member authorization and application operations](https://github.com/LuxrajKayal/Luxraj-CMS/blob/main/supabase/functions/github-workspace/members.ts).

## 5.18 — Communication with existing backend services

The current CMS already uses two frontend request functions:

```javascript
workspaceRequest(...)
memberRequest(...)
```

Both communicate with the existing `github-workspace` Edge Function.

There is no reason to introduce another HTTP communication architecture.

The Native App Engine can extend the existing request contracts with a small number of proposed operations.

| Proposed operation | Responsibility |
|---|---|
| `native_app_list` | List installed applications |
| `native_app_create` | Install application |
| `native_app_update` | Modify application |
| `native_app_delete` | Remove application |
| `native_app_launch` | Retrieve application source |
| `people_native_assign` | Assign native apps |
| `people_native_unassign` | Remove native assignments |
| `member_native_list` | Retrieve assigned native apps |
| `member_native_launch` | Launch assigned native app |
| `member_native_input` | Retrieve authorized input |
| `member_native_save` | Save private output |

These names are illustrative, not finalized API contracts.

All existing repository, draft and authentication capabilities should be reused where applicable.

## 5.19 — Security architecture

The absence of sandbox isolation fundamentally changes the application's trust model.

Native applications execute with the same browser privileges as the CMS frontend.

They can potentially access the CMS document, browser storage, authenticated session information and any frontend services available to the current user.

This is inherent to same-origin JavaScript execution.

Therefore, installed native applications must be considered trusted CMS source code.

The existing CMS architecture already provides useful protections:

| Existing protection | Reuse |
|---|---|
| Supabase session authentication | Yes |
| Super Admin backend authorization | Yes |
| Member account status validation | Yes |
| Scoped GitHub installation tokens | Yes |
| Repository authorization | Yes |
| Server-side file validation | Yes |
| Draft integrity checking | Yes |
| Commit conflict detection | Yes |

GitHub private keys, installation tokens and Supabase service-role credentials must remain on the backend.

Application assignment controls who can launch applications through the CMS. They cannot turn arbitrary same-origin JavaScript into independently permission-isolated software.

This distinction is especially important if third-party libraries or externally developed applications are installed.

Reference: [MDN — Same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy).

## 5.20 — Deployment architecture and experimental development branch

The existing CMS deployment workflow uses GitHub Actions and GitHub Pages.

The `deploy-pages.yml` workflow triggers on pushes to `main`, and publishes the compiled CMS frontend.

The proposed App Engine should not require a fresh CMS deployment every time an installed application is modified.

| Change | CMS rebuild required? |
|---|---|
| Initial App Engine implementation | Yes |
| App Engine interface modification | Yes |
| Native runtime modification | Yes |
| Install a new application | No |
| Modify an installed application | No |
| Delete an installed application | No |
| Assign an application | No |
| Change application preferences | No |
| Process application files | No |

This is achievable by retrieving installed application dependencies dynamically through the existing repository services.

### Experimental branch

The `luxraj-experiment-2` branch is a **dedicated development workspace**, not a demonstration or preview branch.

- All Native App Engine development will take place in `luxraj-experiment-2`.
- Codex works exclusively on `luxraj-experiment-2`. The owner-authorized CMS installation target in Phase 3 is `main`; Phase 2 performs no application publishing.
- No separate public-facing experimental CMS or GitHub Pages deployment is required.
- Development, integration and checklist-based verification will take place in the experimental working environment.
- Generative AI will not commit or push development changes, as specified in Section 4.
- Merging into `main` will remain entirely under the project owner's control.

The architecture will be designed for actual production functionality, not demonstration purposes.

The `luxraj-experiment-2` branch does not automatically publish a separate experimental CMS through the current push-triggered deployment workflow.

A local development environment is the simplest option during development.

The backend is a separate deployment concern. The experimental Git branch does not automatically isolate the production Supabase database or deployed Edge Functions. Deploying experimental Edge Function changes or database migrations to the production Supabase project could affect the live CMS even while `main` remains untouched.

Phase 3 will extend the existing Luxraj CMS Supabase project and Edge Function while preserving existing functionality and data. Phase 2 uses an interface preview and deploys no backend changes. The production GitHub Pages workflow is unchanged.

## 5.21 — Reusability assessment

| Component | Assessment |
|---|---|
| CMS sidebar and navigation | Reuse existing |
| Authentication and user management | Reuse existing |
| GitHub repository communication | Reuse existing |
| Windows-style repository explorer | Reuse with adaptation |
| File-byte processing | Reuse existing |
| Draft storage | Reuse existing |
| Source Control | Reuse existing |
| GitHub commit engine | Extend for deletions |
| Sandbox file interception | Adapt for native runtime |
| Member application access | Extend existing |
| Application creation and registry | New implementation |
| Native browser runtime | New implementation |
| Application assignment | New independent implementation |
| Inter-application files | Reuse existing drafts and extend file selection |
| Preferences and local logs | New implementation |

The research confirms that the project does not require rebuilding the CMS's core infrastructure.

The genuinely new engineering work is concentrated around native application execution, installation, assignment and application-specific file-operation routing.

## 5.22 — Recommended development sequence

The implementation should progress in dependency order, using the Development Checklist as the sole verification source. Phase 2 covers only the interface. The sequence below describes component dependencies for the larger implementation, including Phase 3 functionality.

| Step | Implementation |
|---|---|
| 1 | CMS entry point and page navigation |
| 2 | Create App and Run Apps interfaces |
| 3 | Application repository storage and registration |
| 4 | Application modification and deletion |
| 5 | Native runtime and execution viewport |
| 6 | File-control sidebar |
| 7 | Local and repository input |
| 8 | Local and draft output |
| 9 | Existing Source Control integration |
| 10 | Preference persistence and execution log |
| 11 | Inter-application communication |
| 12 | Application assignment |
| 13 | Member-side execution |
| 14 | Checklist-based verification |

Each phase should deliver a usable portion of the approved functionality.

No separate verification checklist or unnecessary development tracking system should be introduced.

## 5.23 — Proposed technology selection

| Requirement | Technology |
|---|---|
| CMS interface | Existing React and TypeScript |
| Installed applications | HTML, CSS and JavaScript |
| Native rendering | DOM |
| CSS encapsulation | Shadow DOM |
| JavaScript execution | Browser JavaScript engine |
| Application lifecycle | Minimal mount and cleanup convention |
| Application source storage | GitHub repository |
| Application registry | Supabase |
| Assignment storage | Supabase |
| File explorer | Existing RepositoryFilePicker |
| File representation | File, Blob and DataTransfer |
| User preferences | LocalStorage |
| Inter-app file access | Existing CMS draft system |
| Backend communication | Existing Edge Function |
| Output drafts | Existing CMS draft engine |
| Publishing | Existing Source Control |

No new third-party runtime framework is proposed.

## 5.24 — Architectural decisions

The following matters were identified during the architecture discussion. The recommended architecture has been accepted as the planning direction, with detailed implementation contracts to be finalized in Phase 3.

| Decision | Recommended direction |
|---|---|
| Native application rendering | Shadow DOM |
| Application JavaScript convention | Small mount and cleanup interface |
| Application registry | Supabase metadata, GitHub source files |
| Inter-application file communication | Existing drafts and existing file access |
| Member repository input permissions | Explicitly authorized repository and file scope |

The first two decisions are particularly important because they determine how future applications must be written and how easily existing HTML applications can be adapted.

## 5.25 — Research conclusion

The Native App Engine is technically feasible within the current Luxraj CMS architecture.

The simplest implementation is not to build another browser, another CMS, another file manager or another workflow engine.

It is to develop a lightweight native application host that uses the existing browser for execution and the existing CMS for repository communication, file handling, authentication, drafts and publishing.

| Recommended architecture | Responsibility |
|---|---|
| Native Application Runtime | HTML, CSS and JavaScript inside the CMS |
| GitHub | Permanent application source storage |
| Supabase | Registry, assignments and existing CMS services |
| Browser Storage | Preferences and bounded local execution logs |

**The engine remains simple because it reuses what already exists instead of recreating it.**

---

**Research status:** Existing `main` branch frontend architecture, routing, GitHub communication, Sandbox Engine, file explorer, draft operations, commit engine, member assignment infrastructure and relevant database definitions were inspected. Browser implementation techniques were researched against MDN, GitHub and Supabase documentation. The Supabase changelog endpoint was inaccessible.

This is a source-code-based architecture assessment, not a live runtime test. The proposed file structure, database schema and runtime conventions are the planning direction; detailed implementation remains to be completed.

Phase 2 prepares interface interactions in `luxraj-experiment-2`. Phase 3 requires separate owner authorization for functional integration. Section 4 governs AI verification, commits and pushes.
