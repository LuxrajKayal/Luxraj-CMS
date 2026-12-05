# Luxraj CMS — Native App Engine
## Section 2: Interface Design and Operational Workflow

The following interface and workflow specification is based on the six selected illustrations and the agreed functionality of the Native App Engine.

The illustrations represent the intended interface structure, navigation, control placement and operational workflow. The existing Luxraj CMS design language will be retained throughout the implementation.

## 2.1 — App Engine Entry Point

**Reference:** `Luxraj CMS App Engine Dashboard.png`

The App Engine will be accessible from the existing CMS sidebar, positioned between Source Control and Users & Permissions.

Selecting App Engine will open a dedicated viewport containing three horizontally arranged cards:

| Card | Function |
|---|---|
| Create App | Create and install applications |
| Run App | Access, execute and manage installed applications |
| Assign Apps to Members | Manage application assignments for existing CMS members |

Each card will open its respective dedicated page. The remaining viewport will remain empty.

There will be no additional dashboards, statistics, activity histories or unnecessary controls on the entry page.

## 2.2 — Application Creation Page

**Reference:** `Luxraj CMS Create App Interface.png`

Selecting Create App from the entry page will open the application creation viewport.

### Interface components

| Component | Function |
|---|---|
| Add Icon | Select an image to represent the application |
| App Name | Enter the application name |
| Description | Optionally describe the application |
| App Dependencies | Select one HTML entry file, up to one CSS file and up to one JavaScript file |
| Select Files | Open the native local file explorer |
| Selected Files | Display the selected application dependencies |
| Remove File | Remove an incorrectly selected dependency |
| Cancel | Cancel the current creation operation |
| Save | Open the repository explorer to choose the installation folder |
| Back | Return to the App Engine entry page |

### Creation workflow

1. Select Create App
2. Add application icon
3. Enter the application name and an optional description.
4. Select and review the application files. The single HTML file is the entry point. Its embedded CSS and JavaScript stay inline. Preserve original filenames and support external CDN resources.
5. Select Save to open the existing Windows-style repository explorer at the previously selected folder, when available.
6. Confirm the destination in LuxrajKayal/Luxraj-CMS on main. Commit the files directly in a subfolder named for the application, then register the app and show it in Run Apps and Assign Apps.

Installation uses direct CMS publishing after destination confirmation. Generated app outputs continue to use the established draft and Source Control workflows.

Once successfully saved, the application will become an installed application within Luxraj CMS.

The application source files will reside within the CMS repository itself, independently of the selected working website repository.

## 2.3 — Run Apps Page

**Reference:** `Luxraj CMS Run Apps Dashboard.png`

The Run Apps page will serve as the application launcher and management interface.

All installed applications will be displayed vertically. Each application will occupy an individual row.

### Run Apps — ← Back

| Application | Description | Actions |
|---|---|---|
| Content Writer | Write and edit articles | Run · Modify · Delete |
| Image Optimizer | Process and optimize images | Run · Modify · Delete |
| Metadata Builder | Generate website metadata | Run · Modify · Delete |

*Conceptual representation of the selected Run Apps layout.*

Each application row contains its icon, name, optional description, Run, Modify and Delete. The description can be edited directly on the row. Modify also allows the description to be added, changed or cleared.

### Management workflow

| Action | Behavior |
|---|---|
| Run | Opens the selected application in the execution viewport |
| Modify | Opens the application modification interface with existing details and dependencies |
| Delete | Removes the application following confirmation |
| Back | Returns to the App Engine entry page |

The Run Apps page is not the execution environment. It is the interface from which applications are launched and maintained.

## 2.4 — Application Execution Viewport

**References:**
`Content Writer_ Innovation in Engineering-1.webp` and `Content Writing CMS Dashboard-2.webp`

Selecting Run will open the dedicated application execution page.

The application will execute natively within the user's browser as an integrated part of Luxraj CMS.

No iframe, sandbox or additional application execution server will be used.

### Viewport structure

The execution page will consist of the existing CMS sidebar, topbar, native application viewport, a collapsible file-control sidebar exclusively on the right, a bottom execution log and Back. File selection opens a dialog on demand.

The application itself will determine the appearance and functionality of its internal interface. The App Engine will not impose application-specific forms, buttons, layouts or processing logic.

The Content Writing application shown in the illustrations is an example of an installed application, not a permanent component of the App Engine.

### Collapsed state

```text
Execution — Content Writer
┌────────────────────────────────────────────────────────┬────┐
│ Content Writer                        New  Open  Save  │  ‹ │
│ Paragraph     B  I  U  List  Link  Image               │    │
│                                                        │    │
│ The Evolution of Electric Power Systems                │    │
│                                                        │    │
│ Electric power systems have transformed modern         │    │
│ society, from the earliest direct current networks     │    │
│ to today's interconnected infrastructure.              │    │
│                                                        │    │
├────────────────────────────────────────────────────────┴────┤
│ Execution Log (Local)                              ← Back  │
└─────────────────────────────────────────────────────────────┘
```

Expanded file-control sidebar:

| Input | Output |
|---|---|
| ○ Select from Local | ○ Save Locally |
| ◉ Select from Repository | ◉ Save as Draft |

*Interactive interface representation. Use the arrow to expand or collapse the file-control sidebar.*

When the sidebar is collapsed, the application will occupy the maximum available viewport. Collapsing or expanding the sidebar must not reload the application or interrupt its work.

## 2.5 — Application Input Workflow

The input controls will contain only two options.

- Select from Local
- Select from Repository

These options determine the behavior of file-selection operations initiated by the running application.

```mermaid
flowchart TD
    A[Application requests a file] --> B[Local selected]
    A --> C[Repository selected]
    B --> D[Native file explorer]
    C --> E[CMS file explorer]
    D --> F[Selected files delivered to app]
    E --> F
```

### Local input mode

When the application initiates a file-selection operation, the browser will open the operating system's native file-selection window.

The selected files will be supplied directly to the application for processing.

### Repository input mode

When the application initiates the same file-selection operation, the CMS will open its existing internal Windows-style repository file explorer instead.

The selected repository files will be retrieved and supplied to the application.

The application should receive standard browser-compatible file objects regardless of the selected input source, where the supported interception mechanism permits.

In repository mode, the picker also provides access to permitted drafts. Members see only explicitly authorized repository files and folders and their own unsubmitted drafts. The previous input mode, repository, branch, file selections and relevant fields will be remembered for subsequent use. Persistent access to local files remains subject to browser permissions.

## 2.6 — Application Output Workflow

The output controls will contain only two options.

- Save Locally
- Save as Draft

The application will initiate its own file-generation or download operation. The App Engine will route the supported output operation according to the selected output mode.

```mermaid
flowchart TD
    A[Application generates output] --> B[Save Locally]
    A --> C[Save as Draft]
    B --> D[Browser download]
    C --> E[Capture generated file]
    E --> F[Existing draft system]
    F --> G[Review & Commit]
```

### Local output mode

The generated file will be downloaded through the browser's normal download mechanism.

### Draft output mode

The generated file will be captured by the App Engine and processed through the existing CMS file-handling and draft-saving services.

For authorized administrators, the output will follow the existing Source Control review and explicit GitHub commit workflow. Restricted members will follow their authorized draft and submission workflow.

Previous output mode selections and destination configurations will be remembered.

The input and output modes will operate independently.

## 2.7 — Inter-Application File Communication

Use the existing CMS draft workflow. The Super Admin can reopen generated drafts through Source Control or file access and can choose to commit them. A member can open any of their unsubmitted drafts from the existing repository input mode in any app assigned to them. Submission locks the draft against member reopening and changes.

Draft selection uses the file picker workflow. There is no additional mode, workflow builder or temporary file store.

## 2.8 — Application Assignment Page

**Reference:** `Luxraj CMS App Assignment Dashboard.webp`

Selecting Assign Apps to Members from the entry page will open the application assignment viewport.

The page will be divided into two primary sections.

| Members | Assign Applications |
|---|---|
| Existing CMS members | Member One |
| **Member One** — Author | ☑ Content Writer |
| Member Two — Developer | ☑ HTML Cleaner |
| Member Three — Author | ☐ Metadata Builder |
| Member Four — Author | ☐ Hero Controller |
| | ☐ Image Optimizer |
| | 2 applications selected |
| | Cancel · Save |

The left section will display existing CMS members, while the right section will display available native applications and the selected member's current assignments.

Selecting or deselecting applications and saving will update that member's assignments.

The existing Sandbox application assignment system will remain independent and unaffected. Both assignment systems will utilize the same existing CMS user accounts.

The Super Admin uses the repository picker to authorize specific repository files and folders for the selected member. Members have no repository commit or deletion permission. Detecting assignment revocation closes the affected app, removes it from the launcher, and refreshes the member viewport. The Super Admin controls retention or deletion of CMS-stored data.

## 2.9 — Execution Log

The execution log will be available at the bottom of the execution viewport, as specified in the original hand-drawn reference.

Execution logs will be stored locally in the user's browser. Their purpose is to assist with application execution diagnostics without creating an unnecessary server-side logging system.

Logs remain in the browser and are capped at 5 MB. Evict the oldest entries first as space is needed. There is no permanent log history or server backup.

## 2.10 — Complete Interface Navigation

```mermaid
flowchart TD
    A[Existing CMS Sidebar] --> B[App Engine]
    B --> C[Create App]
    B --> D[Run Apps]
    B --> E[Assign Apps]
    C --> F["Icon<br/>App name<br/>Dependencies<br/>Save"]
    D --> G["Application list<br/>Run<br/>Modify<br/>Delete"]
    E --> H["Select member<br/>Select apps<br/>Remove apps<br/>Save"]
    G --> I[Execution Viewport]
```

## 2.11 — Interface Implementation Principles

| Principle | Requirement |
|---|---|
| Simplicity | No unnecessary interface elements |
| Consistency | Retain the existing CMS appearance and allow applications to style their own content |
| Usability | Minimum steps to accomplish an operation |
| Viewport priority | Maximum space for the running application |
| Native execution | Browser-based, without iframe or sandbox |
| Persistence | Remember relevant user selections |
| Independence | Applications determine their own functionality |
| Reusability | Reuse existing CMS file, draft and commit services |
| Compatibility | Preserve the existing Sandbox Engine |
| Security | Trusted application source code and backend-enforced permissions |
| Maintainability | Avoid unnecessary dependencies and duplicated logic |

## 2.12 — Illustration Interpretation Rules

The six selected illustrations will be treated as interface references rather than pixel-perfect implementation specifications.

Where an illustration differs from an explicit workflow instruction, the explicit instruction will take precedence. In particular, the execution log must remain at the bottom as originally specified, and the right-hand file-control sidebar must contain only the agreed input and output mode selectors. The sample Stop, Restart and Open in New Tab controls are outside the approved interface. Keep the existing CMS navigation, including Code Injector.

Sample applications, member names and article content shown in the illustrations are demonstration data.

**The ultimate interface objective is to provide a simple application management and execution environment that remains lightweight regardless of the complexity of the installed applications.**
