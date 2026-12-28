import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Measures the bottom edge of any sticky top app header (`<header>` with `position: sticky`)
 * so the floating table header docks flush right underneath it without overlapping or gapping.
 */
function measureStickyTopOffset() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return 0;
  const headers = document.querySelectorAll('header');
  let maxBottom = 0;
  headers.forEach((el) => {
    const style = window.getComputedStyle(el);
    if (style.position === 'sticky' || style.position === 'fixed') {
      const rect = el.getBoundingClientRect();
      if (rect.height > 0 && rect.top <= 4 && rect.bottom > maxBottom) {
        maxBottom = Math.round(rect.bottom);
      }
    }
  });
  return maxBottom;
}

/**
 * Synchronizes a portal-rendered floating table header with a whole-page-scrolling,
 * horizontally scrollable table (`overflow-x: auto`).
 *
 * Why: CSS `position: sticky; top: ...` on `<thead>` stops working for whole-page vertical
 * scroll whenever an ancestor has `overflow-x: auto`. This hook keeps whole-page vertical
 * scrolling smooth while locking column titles to the top edge and syncing horizontal
 * scroll + subpixel column widths at 60fps.
 */
export function useStickyTableHeader({
  containerRef,
  tableRef,
  theadRef,
  enabled = true,
  deps = [],
}) {
  const floatingScrollRef = useRef(null);
  const syncingRef = useRef(false);
  const [state, setState] = useState({
    visible: false,
    top: 0,
    left: 0,
    width: 0,
    tableWidth: 0,
    colWidths: [],
  });

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      setState((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return undefined;
    }

    let rafId = null;

    const measureAndSync = () => {
      rafId = null;
      const container = containerRef.current;
      const table = tableRef.current;
      const thead = theadRef.current;
      if (!container || !table || !thead) return;

      const firstBodyRow = table.tBodies?.[0]?.rows?.[0];
      if (!firstBodyRow || firstBodyRow.cells.length < 2) {
        setState((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }

      const topOffset = measureStickyTopOffset();
      const theadRect = thead.getBoundingClientRect();
      const tableRect = table.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();

      // Show floating header once real <thead> scrolls above topOffset, and hide before the
      // bottom of the table scrolls completely past the floating header height.
      const shouldShow =
        theadRect.top < topOffset - 1 &&
        tableRect.bottom > topOffset + theadRect.height + 24;

      if (!shouldShow) {
        setState((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }

      // Measure only currently rendered (non-display:none) leaf cells so <colgroup> matches 1-to-1
      // across both mobile (where S/N may be hidden) and desktop breakpoints.
      const colWidths = [];
      for (let i = 0; i < firstBodyRow.cells.length; i += 1) {
        const cell = firstBodyRow.cells[i];
        if (window.getComputedStyle(cell).display === 'none') continue;
        colWidths.push(Number(cell.getBoundingClientRect().width.toFixed(2)));
      }

      const nextLeft = Math.round(containerRect.left);
      const nextWidth = Math.round(containerRect.width);
      const nextTableWidth = Number(tableRect.width.toFixed(2));

      setState((prev) => {
        const sameCols =
          prev.colWidths.length === colWidths.length &&
          prev.colWidths.every((w, idx) => Math.abs(w - colWidths[idx]) < 0.5);
        if (
          prev.visible === true &&
          prev.top === topOffset &&
          prev.left === nextLeft &&
          prev.width === nextWidth &&
          Math.abs(prev.tableWidth - nextTableWidth) < 0.5 &&
          sameCols
        ) {
          return prev;
        }
        return {
          visible: true,
          top: topOffset,
          left: nextLeft,
          width: nextWidth,
          tableWidth: nextTableWidth,
          colWidths,
        };
      });

      // Immediately match horizontal scroll position so there is zero frame lag
      if (floatingScrollRef.current && floatingScrollRef.current.scrollLeft !== container.scrollLeft) {
        syncingRef.current = true;
        floatingScrollRef.current.scrollLeft = container.scrollLeft;
        syncingRef.current = false;
      }
    };

    const scheduleMeasure = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(measureAndSync);
    };

    const handleContainerScroll = () => {
      if (syncingRef.current) return;
      const container = containerRef.current;
      const floatEl = floatingScrollRef.current;
      if (container && floatEl) {
        syncingRef.current = true;
        floatEl.scrollLeft = container.scrollLeft;
        syncingRef.current = false;
      }
    };

    measureAndSync();

    const container = containerRef.current;
    window.addEventListener('scroll', scheduleMeasure, { passive: true });
    window.addEventListener('resize', scheduleMeasure, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', scheduleMeasure);
    }
    if (container) {
      container.addEventListener('scroll', handleContainerScroll, { passive: true });
    }

    let resizeObserver = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleMeasure);
      if (container) resizeObserver.observe(container);
      if (tableRef.current) resizeObserver.observe(tableRef.current);
    }

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', scheduleMeasure);
      window.removeEventListener('resize', scheduleMeasure);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', scheduleMeasure);
      }
      if (container) {
        container.removeEventListener('scroll', handleContainerScroll);
      }
      if (resizeObserver) resizeObserver.disconnect();
    };
  }, [enabled, ...deps]);

  // Keep newly mounted floating header scrolled to the current table horizontal offset BEFORE paint
  useLayoutEffect(() => {
    if (!state.visible) return;
    const container = containerRef.current;
    const floatEl = floatingScrollRef.current;
    if (container && floatEl && floatEl.scrollLeft !== container.scrollLeft) {
      syncingRef.current = true;
      floatEl.scrollLeft = container.scrollLeft;
      syncingRef.current = false;
    }
  }, [state.visible]);

  const handleFloatingScroll = () => {
    if (syncingRef.current) return;
    const container = containerRef.current;
    const floatEl = floatingScrollRef.current;
    if (container && floatEl) {
      syncingRef.current = true;
      container.scrollLeft = floatEl.scrollLeft;
      syncingRef.current = false;
    }
  };

  return {
    ...state,
    floatingScrollRef,
    handleFloatingScroll,
  };
}
