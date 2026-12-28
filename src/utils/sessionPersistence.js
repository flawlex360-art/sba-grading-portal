/**
 * Session navigation persistence (refresh continuity) and role-based inactivity auto-logout helpers.
 *
 * - Refresh navigation state is stored in sessionStorage, scoped per Firebase UID, so refreshing
 *   a tab returns the user to their exact tab, class, term, workspace, and subject without leaking
 *   across tabs or across accounts on shared devices.
 * - Last-activity timestamps are stored in localStorage, scoped per Firebase UID, so working in one
 *   browser tab keeps all open tabs alive AND closing/reopening the browser still enforces the
 *   role-based inactivity limit (6 hours for Senior Super Admin & Headteachers; 72 hours for Teachers).
 */

export const INACTIVITY_LIMIT_MS = {
  SENIOR_SUPER_USER: 6 * 60 * 60 * 1000, // 6 hours
  ADMIN: 6 * 60 * 60 * 1000,             // 6 hours (Headteachers)
  TEACHER: 72 * 60 * 60 * 1000,          // 72 hours (3 days — Class, Subject & Basic 9 Mock Teachers)
};

export const ACTIVITY_THROTTLE_MS = 30 * 1000;
export const INACTIVITY_CHECK_INTERVAL_MS = 60 * 1000;

export const LAST_ACTIVITY_KEY_PREFIX = 'websba_last_activity_v1:';
export const NAV_STATE_KEY_PREFIX = 'websba_nav_state_v1:';
export const INACTIVITY_NOTICE_KEY = 'websba_inactivity_notice_v1';
export const PENDING_GRADES_STORAGE_KEY = 'websba_pending_grades_v1';

export const VALID_TEACHER_TABS = [
  'dashboard',
  'roster',
  'gradebook',
  'positions',
  'open',
  'reports',
  'trends',
  'parents',
  'droplists',
];

export const VALID_SUBJECT_TEACHER_TABS = ['gradebook', 'reports', 'trends'];

export const VALID_ADMIN_TABS = [
  'accounts',
  'subjects',
  'overview',
  'reports',
  'bece_mocks',
  'archives',
  'parents',
];

export const VALID_WORKSPACE_TABS = [
  'dashboard',
  'roster',
  'gradebook',
  'positions',
  'open',
  'reports',
  'trends',
  'parents',
];

export const VALID_MOCK_TABS = [
  'home',
  'candidates',
  'scores',
  'broadsheet',
  'analytics',
  'reports',
  'parents_sms',
  'trends',
];

function getDefaultLocalStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function getDefaultSessionStorage() {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * Classifies a signed-in user into the inactivity policy tier.
 */
export function resolveSessionRole({ userProfile = null, userEmail = '' } = {}) {
  const email = String(userEmail || userProfile?.email || '').trim().toLowerCase();
  if (email === 'system@flawlex.com' || userProfile?.isSeniorSuperUser === true) {
    return 'senior_super_user';
  }
  if (userProfile?.isAdmin === true) {
    return 'admin';
  }
  return 'teacher';
}

/**
 * Returns the inactivity timeout (in milliseconds) for a signed-in user:
 * - Senior Super Admin: 6 hours
 * - Headteacher (School Admin): 6 hours
 * - Teachers (Class, Subject, Basic 9 Mock): 72 hours
 */
export function getInactivityTimeoutMs({ userProfile = null, userEmail = '' } = {}) {
  const role = resolveSessionRole({ userProfile, userEmail });
  if (role === 'senior_super_user') return INACTIVITY_LIMIT_MS.SENIOR_SUPER_USER;
  if (role === 'admin') return INACTIVITY_LIMIT_MS.ADMIN;
  return INACTIVITY_LIMIT_MS.TEACHER;
}

export function formatInactivityDurationLabel(timeoutMs) {
  const hours = Math.round(Number(timeoutMs || 0) / (60 * 60 * 1000));
  if (hours >= 24 && hours % 24 === 0) {
    const days = hours / 24;
    return `${hours} hours (${days} day${days === 1 ? '' : 's'})`;
  }
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

export function buildInactivityLogoutMessage(timeoutMs) {
  const label = formatInactivityDurationLabel(timeoutMs);
  return `You were signed out after ${label} of inactivity to protect your school's records. Please sign in again.`;
}

/**
 * Evaluates whether a session has exceeded its inactivity limit.
 * Returns false if no valid lastActivity timestamp has been recorded yet (safe first-rollout migration).
 */
export function isSessionInactiveExpired({ lastActivityMs, nowMs = Date.now(), timeoutMs }) {
  const last = Number(lastActivityMs);
  const limit = Number(timeoutMs);
  if (!Number.isFinite(last) || last <= 0) return false;
  if (!Number.isFinite(limit) || limit <= 0) return false;
  return nowMs - last >= limit;
}

export function readLastActivity(uid, storage = getDefaultLocalStorage()) {
  if (!uid || !storage) return null;
  try {
    const raw = storage.getItem(`${LAST_ACTIVITY_KEY_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function touchLastActivity(uid, nowMs = Date.now(), storage = getDefaultLocalStorage()) {
  if (!uid || !storage) return false;
  try {
    storage.setItem(`${LAST_ACTIVITY_KEY_PREFIX}${uid}`, String(Math.floor(nowMs)));
    return true;
  } catch {
    return false;
  }
}

export function clearLastActivity(uid, storage = getDefaultLocalStorage()) {
  if (!uid || !storage) return;
  try {
    storage.removeItem(`${LAST_ACTIVITY_KEY_PREFIX}${uid}`);
  } catch {
    // Ignore storage access errors
  }
}

export function setInactivityNotice(message, storage = getDefaultSessionStorage()) {
  if (!message || !storage) return;
  try {
    storage.setItem(INACTIVITY_NOTICE_KEY, String(message));
  } catch {
    // Ignore storage access errors
  }
}

export function consumeInactivityNotice(storage = getDefaultSessionStorage()) {
  if (!storage) return '';
  try {
    const msg = storage.getItem(INACTIVITY_NOTICE_KEY) || '';
    if (msg) storage.removeItem(INACTIVITY_NOTICE_KEY);
    return msg;
  } catch {
    return '';
  }
}

export function clearInactivityNotice(storage = getDefaultSessionStorage()) {
  if (!storage) return;
  try {
    storage.removeItem(INACTIVITY_NOTICE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Returns true if there are queued offline gradebook/KG edits waiting in localStorage
 * so auto-logout never revokes auth before offline marks finish syncing.
 */
export function hasPendingOfflineGradeSaves(storage = getDefaultLocalStorage()) {
  if (!storage) return false;
  try {
    const raw = storage.getItem(PENDING_GRADES_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return false;
  }
}

export function readNavState(uid, storage = getDefaultSessionStorage()) {
  if (!uid || !storage) return {};
  try {
    const raw = storage.getItem(`${NAV_STATE_KEY_PREFIX}${uid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function patchNavState(uid, partial = {}, storage = getDefaultSessionStorage()) {
  if (!uid || !storage || !partial || typeof partial !== 'object') return {};
  try {
    const current = readNavState(uid, storage);
    const next = { ...current, ...partial };
    storage.setItem(`${NAV_STATE_KEY_PREFIX}${uid}`, JSON.stringify(next));
    return next;
  } catch {
    return {};
  }
}

export function clearNavState(uid, storage = getDefaultSessionStorage()) {
  if (!uid || !storage) return;
  try {
    storage.removeItem(`${NAV_STATE_KEY_PREFIX}${uid}`);
  } catch {
    // Ignore storage access errors
  }
}

export function resolveValidTab(candidate, validTabs = [], fallback = '') {
  if (typeof candidate === 'string' && validTabs.includes(candidate)) {
    return candidate;
  }
  return fallback;
}
