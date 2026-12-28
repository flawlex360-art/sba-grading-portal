import { useEffect, useRef, useState } from 'react';

/**
 * Pure LIFO Android hardware/gesture Back-button stack manager.
 * Exported as a factory so it can be deterministically unit-tested without a browser DOM.
 */
export function createBackStackManager(win = typeof window !== 'undefined' ? window : null) {
  const stack = [];
  let seq = 0;
  let ignoreNextPopCount = 0;
  let listenerAttached = false;

  const onPopState = () => {
    if (ignoreNextPopCount > 0) {
      ignoreNextPopCount -= 1;
      return;
    }
    const top = stack.pop();
    if (!top) return;
    top.poppedByHardware = true;
    try {
      top.onBack?.();
    } catch (err) {
      console.error('Back handler error:', err);
    }
  };

  const ensureListener = () => {
    if (!win || listenerAttached || typeof win.addEventListener !== 'function') return;
    win.addEventListener('popstate', onPopState);
    listenerAttached = true;
  };

  const push = (onBack) => {
    ensureListener();
    const id = `websba_back_${++seq}`;
    const entry = { id, onBack, poppedByHardware: false };
    stack.push(entry);
    try {
      if (win?.history && typeof win.history.pushState === 'function') {
        win.history.pushState({ ...(win.history.state || {}), __websbaBackId: id }, '');
      }
    } catch {
      // Ignore restricted history APIs (e.g. opaque iframes)
    }

    return () => {
      const idx = stack.indexOf(entry);
      if (idx !== -1) {
        stack.splice(idx, 1);
      }
      if (!entry.poppedByHardware) {
        try {
          if (win?.history?.state?.__websbaBackId === id && typeof win.history.back === 'function') {
            ignoreNextPopCount += 1;
            win.history.back();
          }
        } catch {
          // Ignore history navigation errors
        }
      }
    };
  };

  const getDepth = () => stack.length;

  const destroy = () => {
    if (win && listenerAttached && typeof win.removeEventListener === 'function') {
      win.removeEventListener('popstate', onPopState);
    }
    listenerAttached = false;
    stack.length = 0;
    ignoreNextPopCount = 0;
  };

  return { push, getDepth, onPopState, destroy };
}

const globalBackStack = createBackStackManager();

/**
 * Registers an Android Back-button / swipe-back handler while `isActive` is true.
 * Supports nested layers (e.g. Class Workspace -> open Modal -> Back closes modal -> Back leaves workspace).
 */
export function useAndroidBackButton(isActive, onBack) {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!isActive || typeof window === 'undefined') return undefined;
    return globalBackStack.push(() => {
      onBackRef.current?.();
    });
  }, [isActive]);
}

let pullToRefreshLockCount = 0;

/**
 * Disables accidental Chrome Android pull-to-refresh on active data-entry screens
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
