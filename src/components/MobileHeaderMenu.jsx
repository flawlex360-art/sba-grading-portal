import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical, X } from 'lucide-react';
import { useAndroidBackButton } from '../utils/mobileUxHelpers';

/**
 * Mobile-only (< md) compact "⋮" overflow menu for Teacher and Headteacher headers.
 * Rendered via document.body portal so the full-screen blurred backdrop escapes
 * the sticky header's backdrop-filter containing block and dismisses on any outside tap.
 */
export default function MobileHeaderMenu({
  title = '',
  subtitle = '',
  items = [],
  renderFooter = null,
}) {
  const [open, setOpen] = useState(false);
  const [menuTop, setMenuTop] = useState(56);
  const triggerRef = useRef(null);

  useAndroidBackButton(open, () => setOpen(false));

  const visibleItems = items.filter((item) => item && !item.hidden);

  const handleToggle = () => {
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      setMenuTop(Math.max(52, Math.round(rect.bottom + 8)));
    }
    setOpen((v) => !v);
  };

  return (
    <div className="md:hidden relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        aria-label="Open menu"
        aria-expanded={open}
        className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-95 transition-all"
      >
        <MoreVertical className="w-4 h-4" />
      </button>

      {open && typeof document !== 'undefined' && createPortal(
        <div
          className="md:hidden no-print fixed inset-0 z-[60] bg-zinc-950/45 backdrop-blur-[2px]"
          onClick={() => setOpen(false)}
        >
          <div
            role="menu"
            style={{ top: `${menuTop}px` }}
            onClick={(e) => e.stopPropagation()}
            className="fixed right-3 z-[61] w-64 max-w-[calc(100vw-24px)] bg-white dark:bg-[#111114] border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl overflow-hidden animate-fade-in"
          >
            {(title || subtitle) && (
              <div className="px-4 py-3 bg-zinc-50 dark:bg-zinc-900/70 border-b border-zinc-200/80 dark:border-zinc-800 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  {title && (
                    <p className="text-xs font-extrabold text-zinc-900 dark:text-white truncate">
                      {title}
                    </p>
                  )}
                  {subtitle && (
                    <p className="text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                      {subtitle}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close menu"
                  className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="p-1.5 space-y-0.5">
              {visibleItems.map((item) => {
                const Icon = item.icon;
                const toneClass =
                  item.tone === 'danger'
                    ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                    : item.tone === 'indigo'
                      ? 'text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/30 hover:bg-indigo-100/80'
                      : item.tone === 'emerald'
                        ? 'text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                        : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800';

                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      // Call item action synchronously first so route-changing actions cleanly replace
                      // the open menu's history slot rather than racing with an async history.back().
                      item.onClick?.();
                      setOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-colors text-left ${toneClass}`}
                  >
                    {Icon && <Icon className="w-4 h-4 shrink-0" />}
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {typeof renderFooter === 'function' && (
              <div className="px-3 py-2.5 border-t border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40 empty:hidden">
                {renderFooter(() => setOpen(false))}
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
