import { ChatProvider } from '../features/chat/ChatProvider';
import { ChatNotificationRouter } from '../features/chat/ChatEntry';
import { HashRouter } from 'react-router';
import { ErrorBoundary } from '../shared/ui/ErrorBoundary';
import { AppErrorFallback } from './AppErrorFallback';
import { AppRoutes } from './routes/AppRoutes';
import { AuthProvider } from '../core/auth/AuthProvider';
import { EditBuffers } from '../features/workspace/EditBuffers';

export function App() {
  return (
    <ErrorBoundary fallback={<AppErrorFallback />}>
      <AuthProvider>
        <ChatProvider>
        <EditBuffers>
          <HashRouter>
            <ChatNotificationRouter />
            <AppRoutes />
          </HashRouter>
        </EditBuffers>
        </ChatProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
