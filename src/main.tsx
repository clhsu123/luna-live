import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

const DigitalHuman = lazy(() => import('./DigitalHuman'));
const path = location.pathname.replace(/\/+$/, '') || '/';
if (path === '/portraits') {
  // Keep retired wardrobe bookmarks, without starting a session on the way.
  location.replace('/anam');
} else {
  const anam = path === '/anam' || path === '/digital';
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <Suspense fallback={<p role="status">載入 Luna Live…</p>}>
        <DigitalHuman anam={anam} portrait={!anam} companion={!anam} />
      </Suspense>
    </React.StrictMode>
  );
}
