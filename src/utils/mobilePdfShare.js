import React from 'react';
import toast from 'react-hot-toast';
import { Download, Share2, X } from 'lucide-react';

/**
 * Classifies errors thrown by `navigator.share()` so callers can distinguish
 * user cancellation, Android gesture expiration (after slow PDF builds), and unsupported platforms.
 */
export function classifyShareError(err) {
  const name = String(err?.name || '');
  const msg = String(err?.message || '').toLowerCase();
  if (name === 'AbortError') return 'cancelled';
  if (name === 'NotAllowedError' || msg.includes('gesture') || msg.includes('user activation')) {
    return 'gesture_expired';
  }
  return 'unsupported';
}

/**
 * Checks whether the current browser supports sharing PDF File objects via the native OS share sheet
 * (Android Chrome, Edge Android, Samsung Internet, iOS Safari).
 */
export function canSharePdfFiles(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav || typeof nav.share !== 'function' || typeof nav.canShare !== 'function') {
    return false;
  }
  try {
    if (typeof File === 'undefined') return false;
    const probe = new File(['%PDF-1.4'], 'probe.pdf', { type: 'application/pdf' });
    return Boolean(nav.canShare({ files: [probe] }));
  } catch {
    return false;
  }
}

export function triggerBlobDownload(blob, filename = 'document.pdf') {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !blob) return false;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

/**
 * Displays a crisp 1-tap Share / Download banner when a large multi-page PDF took long enough
 * for Android Chrome's user-gesture window to expire before `navigator.share()` ran.
 */
export function presentPdfShareFallbackToast({ blob, file, filename, title, text }) {
  const shareFile = file || new File([blob], filename, { type: 'application/pdf' });
  toast.custom(
    (t) =>
      React.createElement(
        'div',
        {
          className: `${
            t.visible ? 'animate-enter' : 'animate-leave'
          } max-w-sm w-full bg-zinc-900 text-white border border-zinc-700 shadow-2xl rounded-xl p-3.5 pointer-events-auto flex flex-col gap-2.5`,
        },
        React.createElement(
          'div',
          { className: 'flex items-start justify-between gap-2' },
          React.createElement(
            'div',
            { className: 'min-w-0' },
            React.createElement(
              'p',
              { className: 'text-xs font-extrabold text-emerald-400' },
              'PDF Ready to Share'
            ),
            React.createElement(
              'p',
              { className: 'text-[11px] text-zinc-300 truncate mt-0.5', title: filename },
              filename
            )
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: () => toast.dismiss(t.id),
              className: 'p-1 rounded-md text-zinc-400 hover:text-white hover:bg-zinc-800',
              'aria-label': 'Close',
            },
            React.createElement(X, { className: 'w-3.5 h-3.5' })
          )
        ),
        React.createElement(
          'div',
          { className: 'flex items-center gap-2' },
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: async () => {
                toast.dismiss(t.id);
                try {
                  await navigator.share({
                    files: [shareFile],
                    title: title || filename,
                    text: text || '',
                  });
                } catch (err) {
                  if (classifyShareError(err) !== 'cancelled') {
                    triggerBlobDownload(blob, filename);
                    toast.success(`Saved ${filename} to your device.`);
                  }
                }
              },
              className:
                'flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm',
            },
            React.createElement(Share2, { className: 'w-3.5 h-3.5' }),
            'Share (WhatsApp / Apps)'
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: () => {
                toast.dismiss(t.id);
                triggerBlobDownload(blob, filename);
                toast.success(`Saved ${filename} to your device.`);
              },
              className:
                'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700',
            },
            React.createElement(Download, { className: 'w-3.5 h-3.5' }),
            'Save'
          )
        )
      ),
    { duration: 20000, id: `pdf-share-ready-${filename}` }
  );
}

/**
 * Shares a generated jsPDF instance or PDF Blob through Android/iOS native Share Sheet
 * (WhatsApp, Drive, Gmail, etc.), with safe gesture-expiry recovery and download fallback.
 */
export async function shareOrDownloadPdf({
  pdf = null,
  blob = null,
  filename = 'report.pdf',
  title = '',
  text = '',
  nav = typeof navigator !== 'undefined' ? navigator : null,
} = {}) {
  const resolvedBlob = blob || (pdf && typeof pdf.output === 'function' ? pdf.output('blob') : null);
  if (!resolvedBlob) {
    throw new Error('Could not prepare PDF file for sharing.');
  }

  if (canSharePdfFiles(nav)) {
    const file = new File([resolvedBlob], filename, { type: 'application/pdf' });
    try {
      await nav.share({
        files: [file],
        title: title || filename,
        text: text || '',
      });
      return { outcome: 'shared', filename };
    } catch (err) {
      const kind = classifyShareError(err);
      if (kind === 'cancelled') {
        return { outcome: 'cancelled', filename };
      }
      if (kind === 'gesture_expired') {
        presentPdfShareFallbackToast({
          blob: resolvedBlob,
          file,
          filename,
          title,
          text,
        });
        return { outcome: 'gesture_prompt', filename };
      }
      // Unsupported error fallback -> download
    }
  }

  triggerBlobDownload(resolvedBlob, filename);
  return { outcome: 'downloaded', filename };
}
