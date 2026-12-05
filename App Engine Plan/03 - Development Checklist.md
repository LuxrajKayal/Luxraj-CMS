# Section 3 — Development Checklist

Phase 2 checkmarks cover the approved interface. Phase 3 checkmarks cover local implementation checks in TypeScript, isolated Chrome, or isolated PostgreSQL. Live GitHub and Supabase integration and final owner testing remain pending.

### 3.1 — App Engine Entry Point

- [x] ~~CMS sidebar entry point~~
- [x] ~~App Engine sidebar icon~~
- [x] ~~App Engine entry point positioning~~
- [x] ~~App Engine main viewport~~
- [x] ~~App Engine topbar~~
- [x] ~~Create App card~~
- [x] ~~Run App card~~
- [x] ~~Assign Apps to Members card~~
- [x] ~~Create App page navigation~~
- [x] ~~Run App page navigation~~
- [x] ~~Assign Apps page navigation~~
- [ ] Existing CMS sidebar collapse compatibility

### 3.2 — Create App Interface

- [x] ~~Create App dedicated viewport~~
- [x] ~~Create App topbar~~
- [x] ~~Add Icon circular selection field~~
- [x] ~~Application icon selection~~
- [ ] Application icon preview
- [x] ~~Application icon replacement~~
- [x] ~~App Name input field~~
- [x] ~~Optional description field~~
- [x] ~~App Dependencies section~~
- [x] ~~Select Files button~~
- [x] ~~Native local file explorer integration~~
- [x] ~~Multiple file selection~~
- [x] ~~HTML file selection~~
- [x] ~~CSS file selection~~
- [x] ~~JavaScript file selection~~
- [x] ~~Selected dependencies list~~
- [x] ~~One required HTML file and at most one CSS file and one JavaScript file~~
- [x] ~~File-type icons~~
- [x] ~~Individual dependency removal~~
- [x] ~~Cancel button~~
- [x] ~~Save button~~
- [x] ~~Back button~~
- [x] ~~Unsaved application changes confirmation~~
- [x] ~~Existing repository explorer for installation destination selection~~
- [x] ~~Previously selected installation folder shown on the next creation~~

### 3.3 — Application Creation Engine

- [x] ~~Unique application identification~~
- [ ] Application name validation
- [x] ~~Application dependency validation~~
- [x] ~~Automatic selection of the single HTML entry file~~
- [x] ~~Original dependency filenames preserved~~
- [ ] Embedded CSS and JavaScript support
- [ ] Application source file storage in LuxrajKayal/Luxraj-CMS on main
- [ ] Application icon storage
- [ ] Dedicated application directory creation
- [ ] App-named subfolder under the selected destination
- [ ] Direct CMS commit after confirmed installation destination
- [ ] Application registration
- [ ] Application metadata storage
- [ ] Application description storage
- [ ] Application installation
- [ ] Application creation error handling
- [ ] Application creation success confirmation
- [ ] Installed application availability in Run Apps
- [ ] Installed application availability in Assign Apps

### 3.4 — Run Apps Interface

- [x] ~~Run Apps dedicated viewport~~
- [x] ~~Run Apps topbar~~
- [ ] Installed applications list
- [x] ~~Individual application rows~~
- [x] ~~Application icon display~~
- [x] ~~Application name display~~
- [x] ~~Application description display~~
- [x] ~~Editable application description~~
- [x] ~~Run button for each application~~
- [x] ~~Modify button for each application~~
- [x] ~~Delete button for each application~~
- [x] ~~Back button~~
- [ ] Application list refresh after creation
- [ ] Application list refresh after modification
- [ ] Application list refresh after deletion

### 3.5 — Application Modification

- [x] ~~Application modification viewport~~
- [ ] Existing application icon retrieval
- [ ] Existing application name retrieval
- [ ] Existing application description retrieval
- [ ] Existing application dependencies retrieval
- [ ] Application icon modification
- [x] ~~Application name modification~~
- [x] ~~Application description modification~~
- [x] ~~HTML file replacement~~
- [ ] CSS file replacement
- [ ] JavaScript file replacement
- [ ] Dependency addition
- [ ] Dependency removal
- [ ] Save modified application
- [ ] Update application files in CMS repository
- [ ] Update application registration
- [ ] Preserve existing member assignments
- [ ] Cancel modification
- [ ] Back navigation

### 3.6 — Application Deletion

- [x] ~~Application deletion confirmation~~
- [ ] Application source file removal
- [ ] Application icon removal
- [ ] Application metadata removal
- [ ] Application registration removal
- [ ] Associated application assignment removal
- [ ] Associated application preferences cleanup
- [ ] Application directory removal
- [ ] Application deletion verification

### 3.7 — Application Execution Interface

- [x] ~~Dedicated application execution viewport~~
- [x] ~~Execution topbar~~
- [x] ~~Running application name display~~
- [x] ~~Maximum available application viewport~~
- [x] ~~Existing CMS sidebar retention~~
- [x] ~~Collapsible file-control sidebar~~
- [x] ~~Sidebar expand button~~
- [x] ~~Sidebar collapse button~~
- [x] ~~Collapsed sidebar state~~
- [x] ~~Expanded sidebar state~~
- [x] ~~Automatic application viewport resizing~~
- [x] ~~Uninterrupted execution during sidebar expansion~~
- [x] ~~Uninterrupted execution during sidebar collapse~~
- [x] ~~Bottom execution log bar~~
- [x] ~~Back button~~
- [x] ~~Return to Run Apps page~~
- [ ] Unsaved application output confirmation

### 3.8 — Native Application Runtime

- [ ] Application source file retrieval
- [x] ~~HTML loading~~
- [x] ~~HTML rendering~~
- [x] ~~CSS loading~~
- [x] ~~CSS application~~
- [x] ~~JavaScript loading~~
- [x] ~~JavaScript execution~~
- [x] ~~Application dependency loading order~~
- [x] ~~Relative dependency path resolution~~
- [x] ~~Native browser execution~~
- [x] ~~Execution without iframe~~
- [x] ~~Execution without sandbox~~
- [x] ~~Execution without additional server~~
- [ ] Browser API compatibility
- [ ] Internet communication compatibility
- [ ] External JavaScript library compatibility
- [ ] External CSS library compatibility
- [ ] External API communication compatibility
- [ ] Application CSS conflict prevention
- [ ] Application JavaScript conflict prevention
- [x] ~~CMS service communication~~
- [x] ~~Application initialization~~
- [ ] Application execution error handling
- [x] ~~Application termination~~
- [x] ~~Application resource cleanup~~
- [x] ~~Application event listener cleanup~~
- [ ] Application timer cleanup
- [x] ~~Application stylesheet cleanup~~
- [ ] Safe application switching

### 3.9 — File-Control Sidebar

- [x] ~~File Controls heading~~
- [x] ~~Input section~~
- [x] ~~Select from Local radio button~~
- [x] ~~Select from Repository radio button~~
- [x] ~~Output section~~
- [x] ~~Save Locally radio button~~
- [x] ~~Save as Draft radio button~~
- [x] ~~Independent input mode selection~~
- [x] ~~File-control sidebar only on the right~~
- [x] ~~Independent output mode selection~~
- [x] ~~Application-specific mode persistence~~
- [x] ~~Mode switching without application reload~~

### 3.10 — Local File Input

- [x] ~~Application-initiated file selection detection~~
- [x] ~~Local input mode detection~~
- [ ] Native browser file picker invocation
- [ ] Operating system file explorer integration
- [ ] Single file selection support
- [ ] Multiple file selection support
- [ ] Application-requested file-type filtering
- [ ] Selected file delivery to application
- [ ] Text file input support
- [ ] Binary file input support
- [ ] File selection cancellation
- [ ] Local file access permission handling
- [ ] Local file input error handling

### 3.11 — Repository File Input

- [x] ~~Repository input mode detection~~
- [x] ~~Application file-selection interception~~
- [x] ~~Existing CMS Windows-style file explorer integration~~
- [ ] Repository selection
- [ ] Branch selection
- [ ] Repository folder navigation
- [ ] Repository file selection
- [ ] Multiple repository file selection
- [ ] Application-requested file-type filtering
- [ ] Repository file retrieval
- [ ] Repository file integrity verification
- [ ] Browser-compatible File object generation
- [ ] Selected repository file delivery to application
- [ ] File input event dispatch
- [ ] File change event dispatch
- [ ] Repository file selection cancellation
- [ ] Repository file access authorization
- [ ] Repository file input error handling

### 3.12 — Local File Output

- [ ] Local output mode detection
- [ ] Application-initiated download handling
- [ ] Native browser download integration
- [ ] Generated filename preservation
- [ ] Generated file extension preservation
- [ ] Generated file content preservation
- [ ] Text file download support
- [ ] Binary file download support
- [ ] Multiple file download support
- [ ] Local output error handling

### 3.13 — Save as Draft Output

- [x] ~~Draft output mode detection~~
- [x] ~~Application-generated file capture~~
- [x] ~~Blob-based download capture~~
- [ ] Data URL-based download capture
- [ ] Programmatic download capture
- [x] ~~Explicit application output support~~
- [ ] Multiple generated file capture
- [x] ~~Text file capture~~
- [ ] Binary file capture
- [x] ~~Generated filename preservation~~
- [x] ~~Generated file extension preservation~~
- [x] ~~Generated file MIME type preservation~~
- [ ] Generated file integrity validation
- [ ] Existing file-size limit compatibility
- [x] ~~Generated output file list~~
- [x] ~~Output destination selection~~
- [x] ~~Existing CMS repository destination explorer~~
- [ ] Repository destination path validation
- [ ] Duplicate destination detection
- [ ] Generated output discard option
- [x] ~~Save Drafts button~~
- [ ] Existing Supabase draft storage integration
- [x] ~~Draft save status display~~
- [ ] Draft save error handling
- [ ] Unsaved output protection

### 3.14 — Source Control and Commit Integration

- [ ] Existing Source Control integration
- [ ] Generated draft visibility in Source Control
- [ ] Original repository file retrieval
- [ ] Modified file comparison
- [ ] New file identification
- [ ] Existing file modification identification
- [ ] Text file diff compatibility
- [ ] Binary file comparison compatibility
- [ ] Repository conflict detection
- [ ] Unsaved Code Editor buffer conflict detection
- [ ] Commit file selection
- [ ] Commit review
- [ ] Commit confirmation
- [ ] Existing GitHub commit engine integration
- [ ] Commit success verification
- [ ] Commit failure handling
- [ ] Draft status synchronization after commit

### 3.15 — File Operation Interception

- [x] ~~Native application file-operation detection~~
- [x] ~~Application-specific file-input interception~~
- [x] ~~Application-specific download interception~~
- [ ] Detached download element handling
- [x] ~~Blob URL lifecycle handling~~
- [x] ~~Application file-operation scope detection~~
- [ ] CMS file operations protection
- [x] ~~File interception activation~~
- [ ] File interception deactivation
- [x] ~~File interception cleanup on application closure~~
- [ ] Existing Sandbox interception independence

### 3.16 — Application Preferences and Persistence

- [x] ~~Individual application preference storage~~
- [x] ~~Individual user preference separation~~
- [x] ~~Last selected input mode preservation~~
- [x] ~~Last selected output mode preservation~~
- [ ] Last selected repository preservation
- [ ] Last selected branch preservation
- [ ] Last selected repository folder preservation
- [ ] Last selected repository files preservation
- [ ] Last selected output destination preservation
- [ ] Previously added selection fields preservation
- [x] ~~File-control sidebar state preservation~~
- [ ] Preference restoration on application reopening
- [ ] Preference restoration after browser refresh
- [ ] Local file reselection and permission handling

### 3.17 — Inter-Application File Communication

- [ ] Inter-application file-transfer mechanism definition
- [ ] Existing CMS draft storage reuse for inter-application files
- [ ] Draft access through existing Source Control or file access for Super Admin
- [ ] Application output availability for other applications
- [ ] Previous application output selection
- [ ] Output-to-input file transfer
- [ ] Single file transfer
- [ ] Multiple file transfer
- [ ] Text file transfer
- [ ] Binary file transfer
- [ ] Filename preservation during transfer
- [ ] File content preservation during transfer
- [ ] Sequential application processing
- [ ] Transfer without local download
- [ ] Transfer without manual upload
- [ ] Transfer without intermediate GitHub commit
- [ ] Inter-application file access authorization
- [ ] Super Admin management of saved inter-application drafts
- [ ] File-transfer error handling

### 3.18 — Execution Log

- [x] ~~Bottom execution log interface~~
- [ ] Application execution log capture
- [x] ~~Application console message capture~~
- [ ] Application warning capture
- [ ] Application error capture
- [x] ~~Application initialization log~~
- [x] ~~Application termination log~~
- [x] ~~File operation log~~
- [x] ~~Execution log timestamps~~
- [x] ~~Application-specific log identification~~
- [x] ~~Local browser log storage~~
- [x] ~~Local execution log storage capped at 5 MB~~
- [x] ~~Oldest log entries evicted first with no permanent history~~
- [x] ~~No execution log transmission or server backup~~
- [x] ~~CMS log separation~~
- [ ] Execution log cleanup

### 3.19 — Application Assignment Interface

- [x] ~~Assign Apps dedicated viewport~~
- [x] ~~Assign Apps topbar~~
- [x] ~~Members panel~~
- [ ] Existing CMS members list
- [x] ~~Member search field~~
- [x] ~~Member profile icon~~
- [x] ~~Member name display~~
- [x] ~~Member role display~~
- [x] ~~Member selection~~
- [x] ~~Selected member highlighting~~
- [x] ~~Selected member information display~~
- [x] ~~Available Apps section~~
- [ ] Installed native applications list
- [x] ~~Individual application checkboxes~~
- [x] ~~Existing assignment checkbox population~~
- [x] ~~Authorized repository file selection interface~~
- [x] ~~Authorized repository folder selection interface~~
- [x] ~~Multiple application selection~~
- [x] ~~Multiple application deselection~~
- [x] ~~Assigned Apps section~~
- [x] ~~Assigned application display~~
- [x] ~~Individual assignment removal button~~
- [x] ~~Remove All button~~
- [x] ~~Cancel button~~
- [x] ~~Save button~~
- [x] ~~Back button~~

### 3.20 — Application Assignment Engine

- [ ] Existing CMS user account integration
- [x] ~~Native application assignment storage~~
- [x] ~~Backend storage and enforcement of explicit repository, branch and path grants~~
- [x] ~~Member-specific application assignment~~
- [x] ~~Multiple applications assigned to one member~~
- [ ] Single application assigned to multiple members
- [ ] Existing assignment retrieval
- [x] ~~Assignment modification~~
- [ ] Individual assignment removal
- [x] ~~Complete assignment removal~~
- [ ] Assignment save confirmation
- [x] ~~Assignment persistence~~
- [ ] Assignment synchronization after application modification
- [ ] Assignment cleanup after application deletion
- [x] ~~Independent native application assignment system~~
- [ ] Existing Sandbox assignment system preservation

### 3.21 — Member-Side Application Access

- [x] ~~Member-side Native App Engine access~~
- [x] ~~Assigned native applications list~~
- [x] ~~Assigned application icon display~~
- [x] ~~Assigned application name display~~
- [x] ~~Assigned application description display~~
- [x] ~~Assigned application Run button~~
- [x] ~~Member-side execution viewport~~
- [x] ~~Member-side collapsible file-control sidebar~~
- [ ] Member-side local file input
- [ ] Member-side authorized repository file input
- [x] ~~Repository input picker with unsubmitted draft access~~
- [x] ~~Submitted draft reopening and modification prevention~~
- [ ] Member-side local file output
- [ ] Member-side private draft output
- [ ] Existing member submission workflow integration
- [ ] Member-side inter-application file communication
- [ ] Member-side application preference persistence
- [ ] Member-side local execution log
- [x] ~~Unassigned application access prevention~~
- [x] ~~Application assignment revocation enforcement~~
- [x] ~~Member viewport refresh and running app closure when revocation is detected~~
- [ ] Super Admin control of saved data retention and deletion

### 3.22 — Security and Authorization

- [ ] Trusted application source installation
- [ ] Authorized application creation
- [ ] Authorized application modification
- [ ] Authorized application deletion
- [ ] Authorized application assignment
- [ ] Application execution authorization
- [ ] Existing CMS authentication integration
- [ ] Existing user permission integration
- [ ] Backend-enforced repository permissions
- [x] ~~Backend-enforced draft permissions~~
- [ ] Backend-enforced commit permissions
- [ ] Unauthorized repository access prevention
- [ ] Unauthorized application access prevention
- [ ] Private credential protection
- [ ] Member privilege escalation prevention
- [ ] Cross-user data access prevention
- [ ] Browser security policy compatibility

### 3.23 — Existing CMS Compatibility

- [ ] Dashboard compatibility
- [ ] Repositories compatibility
- [ ] Code Editor compatibility
- [ ] File Manager compatibility
- [ ] Website Controls compatibility
- [ ] Existing Sandbox Engine compatibility
- [ ] Source Control compatibility
- [ ] Users & Permissions compatibility
- [ ] Pending Reviews compatibility
- [ ] Chat compatibility
- [ ] Settings compatibility
- [ ] Existing authentication compatibility
- [ ] Existing Supabase services compatibility
- [ ] Existing GitHub services compatibility
- [ ] Existing CMS responsive layout compatibility

### 3.24 — Testing and Verification

- [ ] App Engine entry point testing
- [ ] Application creation testing
- [ ] Application modification testing
- [ ] Application deletion testing
- [ ] Application registration testing
- [ ] Native application execution testing
- [ ] Multiple application compatibility testing
- [ ] Application switching testing
- [ ] Application closure testing
- [ ] Collapsible sidebar testing
- [ ] Local file input testing
- [ ] Repository file input testing
- [ ] Local file output testing
- [ ] Draft output testing
- [ ] Multiple file processing testing
- [ ] Binary file processing testing
- [ ] Source Control integration testing
- [ ] GitHub commit testing
- [ ] Inter-application file-transfer testing
- [ ] Application preference persistence testing
- [ ] Execution log testing
- [ ] Application assignment testing
- [ ] Application assignment removal testing
- [ ] Member-side execution testing
- [ ] Authorization testing
- [ ] Application resource cleanup testing
- [ ] Existing CMS regression testing
- [ ] Existing Sandbox Engine regression testing
- [ ] Interface reference compliance verification
- [ ] Vision compliance verification
- [ ] Usability verification
- [ ] Final development review
