# Sandbox browser storage compatibility

Website Controls and App Engine inject a virtual Storage object before the original application scripts execute. Existing standalone HTML apps can use the same localStorage calls in the CMS without adding a library, changing their HTML or waiting for LuxrajCMS.ready.

Supported localStorage patterns: getItem, setItem, removeItem, clear, key, length, named properties, deletion, enumeration and ordinary string conversion. The initial snapshot is supplied synchronously; mutation messages use the existing private MessageChannel and persist under a parent-owned namespace based on authenticated user, execution module and stable app ID. The application cannot select a different namespace. The opaque-origin sandbox is unchanged.

The local view is updated synchronously; the parent writes are asynchronous and acknowledged. Accepted writes continue when the frame closes; a short drain window lets queued storage messages finish. Normal launch/close/relaunch is covered by the browser fixture. A crash, rapid shutdown before acknowledgment, storage clearing or browser quota failure can still lose unconfirmed writes. Storage errors are surfaced in the CMS; local quota and pending-operation bounds throw QuotaExceededError. A 1 MiB logical per-app limit applies in addition to browser origin quotas. Web Locks serialize cross-tab commits where supported; storage changes are propagated to other same-scope sessions. This is a compatibility facade, not a native Storage object implementation with all browser edge cases.

The existing CMS input/output preferences, draft workflow and repository controls are untouched. App Engine deletion attempts to remove that user's virtual storage in the current browser; data on other devices cannot be remotely erased.

## Scope of this stage

This stage implements transparent localStorage. It does not override indexedDB or sessionStorage or replace file pickers. Remembering actual local OS files requires a separate standard-API-compatible IndexedDB and filesystem-handle bridge. Ordinary HTML input elements and stored path strings do not retain OS access. Do not claim that localStorage automatically restores filesystem handles. The opaque-origin sandbox cannot use native origin-bound IndexedDB directly; do not enable allow-same-origin on an untrusted srcdoc frame to circumvent it. Native filesystem authorization must remain under trusted parent control.

## Acceptance

The real Chromium fixture uses unmodified standard browser calls before the CMS handshake, tests startup reads, persistence across iframe launches, both runtime modes, key enumeration, direct properties, scope isolation, clearing, quota errors and script-safe serialization. The existing monolithic/modular and directory fixtures remain. Test real user applications through the live CMS after deployment; browser restart, native storage quota pressure and cross-tab behavior should also be checked.
