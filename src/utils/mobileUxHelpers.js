import { useEffect, useRef, useState } from 'react';

/**
 * Unified, Samsung-Internet & Android-Chrome-safe SPA History Manager.
 *
 * Why real hash URLs + synchronous pushState matter on Android (especially Samsung Internet):
 * 1. Chromium / Samsung Internet's "History Manipulation Intervention" silently skips
 *    `history.pushState()` entries created outside a direct click/tap gesture (e.g., inside
 *    async effects or after lazy chunk loading) OR entries with an unchanged URL.
 * 2. By pushing real `#/...` hashes synchronously inside click/tap handlers for tabs,
 *    drill-downs, and modals — and replacing modal entries in-place when a menu item triggers
 *    navigation — every Back press reliably steps backwards inside WebSBA without leaving
 *    for the previous website until the user is actually back at their starting screen.
 */
export function createAppHistoryManager(win = typeof window !== 'undefined' ? window : null) {
  const modalStack = [];
  const routeListeners = new Set();
  let seq = 0;
  let ignoreNextPopCount = 0;
  let listenerAttached = false;

  const normalizeHash = (rawHash = '') => {
    const clean = String(rawHash || '').trim();
    if (!clean) return '#/';
    return clean.startsWith('#') ? clean : `#${clean}`;
  };

  const getBaseHash = () => {
    const raw = String(win?.location?.hash || '#/');
    return raw.replace(/~m\d+$/, '') || '#/';
  };

  const getCurrentIdx = () => {
    const raw = Number(win?.history?.state?.__websbaIdx);
    return Number.isFinite(raw) ? raw : 0;
  };

  const notifyRouteListeners = (route, state) => {
    if (!route || typeof route !== 'object') return;
    routeListeners.forEach((fn) => {
      try {
        fn(route, state);
      } catch (err) {
        console.error('App history route listener error:', err);
      }
    });
  };

  const onPopState = (event) => {
    if (ignoreNextPopCount > 0) {
      ignoreNextPopCount -= 1;
      return;
    }

    // 1. Always close the topmost open modal/sheet first before stepping back a route
    if (modalStack.length > 0) {
      const topModal = modalStack.pop();
      topModal.poppedByHardware = true;
      try {
        topModal.onBack?.();
      } catch (err) {
        console.error('Modal back handler error:', err);
      }
      return;
    }

    // 2. Restore the route snapshot stored on this history entry
    const st = event?.state ?? win?.history?.state ?? null;
    if (st?.__websba && st.route) {
      notifyRouteListeners(st.route, st);
    }
  };

  const ensureListener = () => {
    if (!win || listenerAttached || typeof win.addEventListener !== 'function') return;
    win.addEventListener('popstate', onPopState);
    listenerAttached = true;
  };

  /**
   * Tags the current browser history entry (without adding a new Back step).
   * Used on initial mount/hydration so Back from step 1 cleanly returns to step 0.
   */
  const replaceRoute = (route, hash) => {
    ensureListener();
    if (!win?.history || typeof win.history.replaceState !== 'function') return 0;
    const curIdx = getCurrentIdx();
    const nextHash = normalizeHash(hash);
    const nextState = {
      ...(win.history.state && typeof win.history.state === 'object' ? win.history.state : {}),
      __websba: true,
      __websbaIdx: curIdx,
      __websbaModalId: null,
      route,
    };
    try {
      win.history.replaceState(nextState, '', nextHash);
    } catch {
      try {
        win.history.replaceState(nextState, '');
      } catch {}
    }
    return curIdx;
  };

  /**
   * Pushes a real, user-activated navigation step synchronously inside a click/tap handler.
   * If a modal/bottom-sheet/overflow-menu is currently open on top (e.g. picking a tab from
   * MobileBottomNav's "More" sheet), cleanly replaces that modal's history slot in-place so
   * closing the sheet never races with the new route!
   */
  const pushRoute = (route, hash) => {
    ensureListener();
    if (!win?.history || typeof win.history.pushState !== 'function') return 0;

    const nextHash = normalizeHash(hash);
    const curState = win.history.state;

    // Avoid pushing duplicate consecutive entries for the exact same route hash
    if (
      modalStack.length === 0 &&
      curState?.__websba &&
      !curState?.__websbaModalId &&
      win?.location?.hash === nextHash
    ) {
      return getCurrentIdx();
    }

    // If navigating directly out of an open modal/sheet, convert that modal's slot into the new route
    if (modalStack.length > 0 && curState?.__websbaModalId) {
      const topModal = modalStack.pop();
      topModal.consumedByNavigation = true;
      const curIdx = getCurrentIdx();
      const nextState = {
        __websba: true,
        __websbaIdx: curIdx,
        __websbaModalId: null,
        route,
      };
      try {
        win.history.replaceState(nextState, '', nextHash);
      } catch {
        try {
          win.history.replaceState(nextState, '');
        } catch {}
      }
      return curIdx;
    }

    const nextIdx = getCurrentIdx() + 1;
    const nextState = {
      __websba: true,
      __websbaIdx: nextIdx,
      __websbaModalId: null,
      route,
    };
    try {
      win.history.pushState(nextState, '', nextHash);
    } catch {
      try {
        win.history.pushState(nextState, '');
      } catch {}
    }
    return nextIdx;
  };

  /**
   * Pushes a modal/sheet overlay onto the unified LIFO back stack with a distinct hash suffix.
   */
  const pushModal = (onBack) => {
    ensureListener();
    const id = `websba_modal_${++seq}`;
    const entry = {
      id,
      onBack,
      poppedByHardware: false,
      consumedByNavigation: false,
    };
    modalStack.push(entry);

    const prevRoute = win?.history?.state?.route || null;
    const nextIdx = getCurrentIdx() + 1;
    const modalHash = `${getBaseHash()}~m${seq}`;
    const nextState = {
      __websba: true,
      __websbaIdx: nextIdx,
      __websbaModalId: id,
      route: prevRoute,
    };

    try {
      if (win?.history && typeof win.history.pushState === 'function') {
        win.history.pushState(nextState, '', modalHash);
      }
    } catch {
      try {
        win?.history?.pushState?.(nextState, '');
      } catch {}
    }

    return () => {
      const idx = modalStack.indexOf(entry);
      if (idx !== -1) {
        modalStack.splice(idx, 1);
      }
      if (!entry.poppedByHardware && !entry.consumedByNavigation) {
        try {
          if (win?.history?.state?.__websbaModalId === id && typeof win.history.back === 'function') {
            ignoreNextPopCount += 1;
            win.history.back();
          }
        } catch {
          // Ignore restricted history APIs
        }
      }
    };
  };

  /**
   * Safely rewinds back to a previously recorded history index (e.g. clicking "← Readiness Tracker"
   * after hopping across multiple tabs inside a class workspace). Returns true if rewound via history.
   */
  const rewindToIdx = (targetIdx) => {
    if (!win?.history || typeof win.history.go !== 'function') return false;
    const curIdx = getCurrentIdx();
    const delta = curIdx - Number(targetIdx);
    if (!Number.isFinite(delta) || delta <= 0 || delta > 50) return false;
    try {
      win.history.go(-delta);
      return true;
    } catch {
      return false;
    }
  };

  const subscribeRoute = (listener) => {
    ensureListener();
    if (typeof listener !== 'function') return () => {};
    routeListeners.add(listener);
    return () => {
      routeListeners.delete(listener);
    };
  };

  const getModalDepth = () => modalStack.length;

  const destroy = () => {
    if (win && listenerAttached && typeof win.removeEventListener === 'function') {
      win.removeEventListener('popstate', onPopState);
    }
    listenerAttached = false;
    modalStack.length = 0;
    routeListeners.clear();
    ignoreNextPopCount = 0;
  };

  return {
    replaceRoute,
    pushRoute,
    pushModal,
    rewindToIdx,
    subscribeRoute,
    getCurrentIdx,
    getModalDepth,
    onPopState,
    destroy,
  };
}

// Backwards-compatible factory alias for existing tests/callers
export function createBackStackManager(win) {
  const mgr = createAppHistoryManager(win);
  return {
    push: mgr.pushModal,
    getDepth: mgr.getModalDepth,
    onPopState: mgr.onPopState,
    destroy: mgr.destroy,
  };
}

export const appHistory = createAppHistoryManager();

/**
 * Registers an Android Back-button / swipe-back handler for modals, bottom sheets, and overlays.
 */
export function useAndroidBackButton(isActive, onBack) {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!isActive || typeof window === 'undefined') return undefined;
    return appHistory.pushModal(() => {
      onBackRef.current?.();
    });
  }, [isActive]);
}

let pullToRefreshLockCount = 0;

/**
 * Disables accidental Chrome/Samsung Android pull-to-refresh on active data-entry screens
 * (Gradebook, KG Progress Book, Roster, Mock Scores) using a ref-counted body/html class.
 */
export function useDisablePullToRefresh(enabled = true) {
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return undefined;
    pullToRefreshLockCount += 1;
    if (pullToRefreshLockCount === 1) {
      document.documentElement.classList.add('websba-no-ptr');
      document.body.classList.add('websba-no-ptr');
    }
    return () => {
      pullToRefreshLockCount = Math.max(0, pullToRefreshLockCount - 1);
      if (pullToRefreshLockCount === 0) {
        document.documentElement.classList.remove('websba-no-ptr');
        document.body.classList.remove('websba-no-ptr');
      }
    };
  }, [enabled]);
}

/**
 * Detects when an Android/iOS soft keyboard shrinks the visual viewport so fixed bottom navigation
 * bars can step out of the way and never float above typing inputs.
 */
export function useMobileKeyboardOpen() {
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const vv = window.visualViewport;
    let baseHeight = window.innerHeight || 0;

    const evaluate = () => {
      const currentH = vv ? vv.height : window.innerHeight;
      if (currentH > baseHeight) {
        baseHeight = currentH;
      }
      const activeTag = String(document.activeElement?.tagName || '').toUpperCase();
      const isInputFocused = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
      const shrunkSignificantly = baseHeight > 0 && currentH < baseHeight * 0.78;
      setKeyboardOpen(Boolean(isInputFocused && shrunkSignificantly));
    };

    const handleOrientation = () => {
      baseHeight = window.innerHeight || 0;
      setKeyboardOpen(false);
    };

    if (vv) {
      vv.addEventListener('resize', evaluate);
    }
    window.addEventListener('resize', evaluate);
    window.addEventListener('focusin', evaluate);
    window.addEventListener('focusout', evaluate);
    window.addEventListener('orientationchange', handleOrientation);

    return () => {
      if (vv) {
        vv.removeEventListener('resize', evaluate);
      }
      window.removeEventListener('resize', evaluate);
      window.removeEventListener('focusin', evaluate);
      window.removeEventListener('focusout', evaluate);
      window.removeEventListener('orientationchange', handleOrientation);
    };
  }, []);

  return keyboardOpen;
}
