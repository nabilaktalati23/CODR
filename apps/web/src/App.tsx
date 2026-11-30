import { useState } from 'react';
import { RouterProvider, createBrowserRouter } from 'react-router';
import AuthProvider from './app/AuthProvider';
import { appRoutes } from './app/routes';

/* The product shell grows in W3+; for now: the router and the session. */
export default function App() {
  const [router] = useState(() => createBrowserRouter(appRoutes()));
  return (
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  );
}
