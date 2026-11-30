import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { I18nProvider } from './i18n';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/print.css';

// DEV only: http://localhost:5173/#primitives shows every primitive and state. In a production build the constant
// condition folds to `null`, so the preview (and its chunk) is not part of the bundle.
const Preview = import.meta.env.DEV ? lazy(() => import('./dev/PrimitivesPreview')) : null;
const ChartsPreview = import.meta.env.DEV ? lazy(() => import('./dev/ChartsPreview')) : null; // http://localhost:5173/#charts (F3f review page)
const showPreview = import.meta.env.DEV && window.location.hash === '#primitives';
const showCharts = import.meta.env.DEV && window.location.hash === '#charts';

const root = document.getElementById('root');
if (!root) throw new Error('#root element not found');

createRoot(root).render(
  <StrictMode>
    <I18nProvider>
      {showPreview && Preview ? (
        <Suspense fallback={null}>
          <Preview />
        </Suspense>
      ) : showCharts && ChartsPreview ? (
        <Suspense fallback={null}>
          <ChartsPreview />
        </Suspense>
      ) : (
        <App />
      )}
    </I18nProvider>
  </StrictMode>,
);
