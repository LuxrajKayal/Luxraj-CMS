export const dashboardNavigation = [
  { label: 'Dashboard', path: '/dashboard' },
  { label: 'Repositories', path: '/repositories' },
  { label: 'Code Editor', path: '/code-editor' },
  { label: 'File Manager', path: '/file-manager' },
  { label: 'Website Controls', path: '/website-controls' },
  { label: 'Source Control', path: '/source-control' },
  ...(import.meta.env.DEV ? [{ label: 'App Engine', path: '/app-engine' }] : []),
  { label: 'Code Injector', path: '/code-injector' },
  { label: 'Users & Permissions', path: '/users-permissions' },
  { label: 'Pending Reviews', path: '/pending-reviews' },
  { label: 'Chat', path: '/chat' },
  { label: 'Settings', path: '/settings' },
];
