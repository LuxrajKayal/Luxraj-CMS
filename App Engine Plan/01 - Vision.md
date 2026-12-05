# Luxraj CMS — Native App Engine

## Section 1: Vision

The vision of the Luxraj CMS Native App Engine is to establish a simple, extensible and interconnected application platform within Luxraj CMS, where independently developed web applications can be created, installed, executed, modified, removed and assigned to existing CMS members as integral parts of the CMS itself.

The App Engine will utilize the existing browser's rendering and JavaScript execution capabilities. Applications will execute directly within the CMS environment on the user's browser, without relying on iframes, sandboxes, remote browsers or additional application execution servers.

Applications use one required HTML entry file, up to one CSS file and up to one JavaScript file. HTML may embed CSS and JavaScript and may refer to external CDN resources. Original filenames are preserved. The Super Admin selects an installation folder in the LuxrajKayal/Luxraj-CMS repository on main. The CMS commits the application files together in a named subfolder after the Super Admin confirms the destination. The App Engine will manage the complete application lifecycle without requiring manual modification of the core CMS source code whenever an application is added, modified or removed.

The App Engine will remain independent of the purpose, functionality, interface and complexity of individual applications. Each application will determine its own appearance, processing logic and functionality, while the App Engine will provide the necessary execution environment and communication facilities.

The App Engine will encompass three fundamental lifecycles:

- **Application Creation Lifecycle** — Complete management of applications, including creation, installation, modification and deletion.
- **Application Execution Lifecycle** — Native browser execution, file input and output management, execution diagnostics and inter-application communication.
- **Application Assignment Lifecycle** — Assignment, modification and removal of application access for existing CMS members.

The App Engine will be accessible through the existing CMS sidebar. Its entry page will provide three simple navigation options: Create App, Run App and Assign Apps to Members. Each option will open its respective dedicated viewport.

The application execution viewport will prioritize the running application by providing the maximum available workspace. The surrounding CMS controls will remain minimal, with a collapsible right sidebar for input and output modes and a bottom execution log. Logs stay in the browser, with a 5 MB maximum and oldest-first eviction.

The input and output operations will be initiated by the application itself. The App Engine will determine how supported file operations are handled according to the user's selected modes.

For input operations, users will be able to choose between local file selection through the browser's native file-selection mechanism and repository file selection through the existing CMS Windows-style file explorer.

For output operations, users will be able to choose between saving generated files locally and saving them as drafts through the existing CMS draft management system. Authorized repository changes will continue to follow the existing Source Control review and explicit GitHub commit workflow.

The input and output modes will operate independently. Previous mode selections, file selections, repository locations, output destinations and relevant configurations will be remembered to minimize repetitive operations.

Applications reuse the existing CMS draft system to pass files between apps. The Super Admin can reopen generated drafts through Source Control or existing file access and can choose to commit them. Members can open their own unsubmitted drafts from any app assigned to them. Submitted drafts are locked for members and remain under Super Admin control.

Installed applications will be assignable to existing CMS members through a dedicated assignment interface. The native application assignment system and the existing Sandbox application assignment system will remain independent while utilizing the same CMS user accounts and respecting existing backend authorization. The Super Admin authorizes specific repository files and folders for each member and controls retention or deletion of saved data. Detected assignment revocation closes the affected runtime and refreshes the member viewport.

The existing Sandbox Engine will remain independent and unaffected by the introduction of the Native App Engine.

The App Engine will reuse existing CMS services wherever practical, avoiding unnecessary duplication of file management, repository communication, draft storage, Source Control, commit operations and user management functionality.

**Usability will be the highest priority, simplicity will be the fundamental architectural principle, and extensibility will be an inherent capability.**

The App Engine must avoid unnecessary architectural complexity, restrictive application-specific logic, excessive interface controls and additional infrastructure. The complexity of an individual application should belong to the application itself, not to the App Engine responsible for running it.

The ultimate objective is to establish a lightweight, flexible, maintainable and universally usable native application platform within Luxraj CMS that can continuously evolve through the addition of independently developed applications without unnecessarily increasing the complexity of the CMS itself.
