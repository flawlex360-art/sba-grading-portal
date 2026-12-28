import React from 'react';

const RETRY_FLAG_KEY = 'websba_chunk_reload_at';
const RETRY_COOLDOWN_MS = 15000;

/**
 * Wraps React.lazy() so that if a user on an older cached PWA tab navigates to a lazy-loaded
 * screen right after a new Vercel deployment (stale chunk hash), the app reloads cleanly ONCE
 * to pick up the fresh bundle instead of throwing an unhandled chunk error.
 */
export function lazyWithRetry(importer) {
  return React.lazy(async () => {
    try {
      const mod = await importer();
      return mod;
    } catch (err) {
      const msg = String(err?.message || '').toLowerCase();
      const isChunkErr =
        msg.includes('failed to fetch dynamically imported module') ||
        msg.includes('importing a module script failed') ||
        msg.includes('loading chunk') ||
        msg.includes('loading css chunk') ||
        err?.name === 'ChunkLoadError';

      if (isChunkErr && typeof window !== 'undefined') {
        try {
          const lastReload = Number(sessionStorage.getItem(RETRY_FLAG_KEY) || 0);
          const now = Date.now();
          if (!lastReload || now - lastReload > RETRY_COOLDOWN_MS) {
            sessionStorage.setItem(RETRY_FLAG_KEY, String(now));
            window.location.reload();
            return new Promise(() => {});
          }
        } catch {
          // Storage blocked — fall through and rethrow
        }
      }
      throw err;
    }
  });
}
