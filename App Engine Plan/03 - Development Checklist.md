# Section 3 — Development Checklist

Phase 2 checkmarks verify the development-only interface using sample data. Live installation, native execution, permissions, file operations and persistence require Phase 3 verification.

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

- [ ] Unique application identification
- [ ] Application name validation
- [ ] Application dependency validation
- [ ] Automatic selection of the single HTML entry file
- [ ] Original dependency filenames preserved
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
- [ ] Uninterrupted execution during sidebar expansion
- [ ] Uninterrupted execution during sidebar collapse
- [x] ~~Bottom execution log bar~~
- [x] ~~Back button~~
- [x] ~~Return to Run Apps page~~
- [ ] Unsaved application output confirmation

### 3.8 — Native Application Runtime

- [ ] Application source file retrieval
- [ ] HTML loading
- [ ] HTML rendering
- [ ] CSS loading
- [ ] CSS application
- [ ] JavaScript loading
- [ ] JavaScript execution
- [ ] Application dependency loading order
- [ ] Relative dependency path resolution
- [ ] Native browser execution
- [ ] Execution without iframe
- [ ] Execution without sandbox
- [ ] Execution without additional server
- [ ] Browser API compatibility
- [ ] Internet communication compatibility
- [ ] External JavaScript library compatibility
- [ ] External CSS library compatibility
- [ ] External API communication compatibility
- [ ] Application CSS conflict prevention
- [ ] Application JavaScript conflict prevention
- [ ] CMS service communication
- [ ] Application initialization
- [ ] Application execution error handling
- [ ] Application termination
- [ ] Application resource cleanup
- [ ] Application event listener cleanup
- [ ] Application timer cleanup
- [ ] Application stylesheet cleanup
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
- [ ] Application-specific mode persistence
- [x] ~~Mode switching without application reload~~

### 3.10 — Local File Input

- [ ] Application-initiated file selection detection
- [ ] Local input mode detection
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

- [ ] Repository input mode detection
- [ ] Application file-selection interception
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

- [ ] Draft output mode detection
- [ ] Application-generated file capture
- [ ] Blob-based download capture
- [ ] Data URL-based download capture
- [ ] Programmatic download capture
- [ ] Explicit application output support
- [ ] Multiple generated file capture
- [ ] Text file capture
- [ ] Binary file capture
- [ ] Generated filename preservation
- [ ] Generated file extension preservation
- [ ] Generated file MIME type preservation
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
- [ ] Draft save status display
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

- [ ] Native application file-operation detection
- [ ] Application-specific file-input interception
- [ ] Application-specific download interception
- [ ] Detached download element handling
- [ ] Blob URL lifecycle handling
- [ ] Application file-operation scope detection
- [ ] CMS file operations protection
- [ ] File interception activation
- [ ] File interception deactivation
- [ ] File interception cleanup on application closure
- [ ] Existing Sandbox interception independence

### 3.16 — Application Preferences and Persistence

- [ ] Individual application preference storage
- [ ] Individual user preference separation
- [ ] Last selected input mode preservation
- [ ] Last selected output mode preservation
- [ ] Last selected repository preservation
- [ ] Last selected branch preservation
- [ ] Last selected repository folder preservation
- [ ] Last selected repository files preservation
- [ ] Last selected output destination preservation
- [ ] Previously added selection fields preservation
- [ ] File-control sidebar state preservation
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
- [ ] Application console message capture
- [ ] Application warning capture
- [ ] Application error capture
- [ ] Application initialization log
- [ ] Application termination log
- [ ] File operation log
- [ ] Execution log timestamps
- [ ] Application-specific log identification
- [ ] Local browser log storage
- [ ] Local execution log storage capped at 5 MB
- [ ] Oldest log entries evicted first with no permanent history
- [ ] No execution log transmission or server backup
- [ ] CMS log separation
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
- [ ] Native application assignment storage
- [ ] Backend storage and enforcement of explicit repository, branch and path grants
- [ ] Member-specific application assignment
- [ ] Multiple applications assigned to one member
- [ ] Single application assigned to multiple members
- [ ] Existing assignment retrieval
- [ ] Assignment modification
- [ ] Individual assignment removal
- [ ] Complete assignment removal
- [ ] Assignment save confirmation
- [ ] Assignment persistence
- [ ] Assignment synchronization after application modification
- [ ] Assignment cleanup after application deletion
- [ ] Independent native application assignment system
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
- [ ] Submitted draft reopening and modification prevention
- [ ] Member-side local file output
- [ ] Member-side private draft output
- [ ] Existing member submission workflow integration
- [ ] Member-side inter-application file communication
- [ ] Member-side application preference persistence
- [ ] Member-side local execution log
- [ ] Unassigned application access prevention
- [ ] Application assignment revocation enforcement
- [ ] Member viewport refresh and running app closure when revocation is detected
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
- [ ] Backend-enforced draft permissions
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
