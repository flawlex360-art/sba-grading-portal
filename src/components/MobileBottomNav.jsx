import React, { useState } from 'react';
import { MoreHorizontal, X } from 'lucide-react';
import { useAndroidBackButton, useMobileKeyboardOpen } from '../utils/mobileUxHelpers';

/**
 * Mobile-only (< md / 768px) thumb-friendly bottom navigation bar.
 * Desktop views keep the existing top horizontal tab strip 100% unchanged.
 * Automatically steps out of the way when the Android soft keyboard opens and
 * wires Android's hardware/gesture Back button to close the "More" sheet.
 */
export default function MobileBottomNav({
  primaryTabs = [],
  moreTabs = [],
  activeTab = '',
  onSelectTab,
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const keyboardOpen = useMobileKeyboardOpen();

  useAndroidBackButton(moreOpen, () => setMoreOpen(false));

  const isMoreActive = moreTabs.some((t) => t.id === activeTab);

  const handlePick = (tabId) => {
    // Invoke navigation synchronously BEFORE closing the More sheet so appHistory.pushRoute
    // cleanly converts the open sheet's history entry into the destination tab without race conditions.
    if (typeof onSelectTab === 'function') {
      onSelectTab(tabId);
    }
    setMoreOpen(false);
  };

  if (keyboardOpen) return null;

  return (
    <>
      {/* "More" Bottom Sheet */}
      {moreOpen && moreTabs.length > 0 && (
        <div
          className="md:hidden no-print fixed inset-0 z-50 bg-zinc-950/45 backdrop-blur-[2px] flex items-end justify-center"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="w-full bg-white dark:bg-[#111114] border-t border-zinc-200 dark:border-zinc-800 rounded-t-2xl shadow-2xl p-4 pb-safe modal-max-h overflow-y-auto animate-fade-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 mb-2 border-b border-zinc-100 dark:border-zinc-800">
              <span className="text-xs font-extrabold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                More Sections
              </span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 pb-2">
              {moreTabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handlePick(tab.id)}
                    className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl border text-left text-xs font-bold transition-all active:scale-[0.98] ${
                      isActive
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : 'bg-zinc-50 dark:bg-zinc-900/70 text-zinc-800 dark:text-zinc-200 border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {Icon && <Icon className="w-4 h-4 shrink-0" />}
                    <span className="truncate">{tab.label || tab.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Fixed Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden no-print fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-[#0c0c0f]/95 backdrop-blur-md border-t border-zinc-200 dark:border-zinc-800 shadow-[0_-4px_18px_rgba(0,0,0,0.06)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.4)] pb-safe select-none"
      >
        <div className="flex items-stretch justify-around px-1 pt-1 pb-1">
          {primaryTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handlePick(tab.id)}
                className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-xl transition-colors active:scale-95 ${
                  isActive
                    ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50/90 dark:bg-emerald-950/40'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {Icon && <Icon className={`w-[19px] h-[19px] shrink-0 ${isActive ? 'stroke-[2.4]' : 'stroke-[1.9]'}`} />}
                <span className="text-[10px] font-bold leading-tight truncate max-w-full">
                  {tab.shortLabel || tab.name}
                </span>
              </button>
            );
          })}

          {moreTabs.length > 0 && (
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              className={`relative flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-xl transition-colors active:scale-95 ${
                isMoreActive || moreOpen
                  ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50/90 dark:bg-emerald-950/40'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              <MoreHorizontal className="w-[19px] h-[19px] shrink-0" />
              <span className="text-[10px] font-bold leading-tight">More</span>
              {isMoreActive && (
                <span className="absolute top-1.5 right-1/3 w-1.5 h-1.5 rounded-full bg-emerald-500" />
              )}
            </button>
          )}
        </div>
      </nav>
    </>
  );
}
