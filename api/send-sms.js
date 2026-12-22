import dns from 'node:dns';
import { createRequire } from 'node:module';
import { createVerify } from 'node:crypto';
import {
  calculateSmsUnits,
  evaluateMnotifyResponse,
  getSchoolSmsPackageSummary,
  normalizeSmsSenderId,
} from '../src/utils/mnotifyHelpers.js';
import {
  createRestAdminServices,
  parseServiceAccountFromEnv,
} from './manage-auth-user.js';

try {
  dns.setDefaultResultOrder?.('ipv4first');
} catch {
  // Ignore on runtimes where dns order is locked.
}

const require = createRequire(import.meta.url);
const { timingSafeEqual } = require('node:crypto');

const MNOTIFY_CONCURRENCY = 5;
const SENIOR_SUPER_USER_EMAIL = 'system@flawlex.com';
const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const FIREBASE_PROJECT_ID =
  String(
    process.env.FIREBASE_PROJECT_ID ||
      process.env.VITE_FIREBASE_PROJECT_ID ||
      'sba-portal-flawlex-2026'
  ).trim() || 'sba-portal-flawlex-2026';

let publicCertCache = { certs: null, expiresAtMs: 0 };
let cachedAdminServices = null;

function getOptionalAdminServices() {
  if (cachedAdminServices) return cachedAdminServices;
  const sa = parseServiceAccountFromEnv(process.env);
  if (!sa) return null;
  cachedAdminServices = createRestAdminServices(sa);
  return cachedAdminServices;
}

function decodeJwtPart(b64UrlStr) {
  return JSON.parse(Buffer.from(String(b64UrlStr), 'base64url').toString('utf8'));
}

async function getGooglePublicCerts(forceRefresh = false) {
  const nowMs = Date.now();
  if (!forceRefresh && publicCertCache.certs && nowMs < publicCertCache.expiresAtMs) {
    return publicCertCache.certs;
  }
  const res = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
    method: 'GET',
    signal: AbortSignal.timeout(10000),
  });
  const certs = await res.json().catch(() => null);
  if (!res.ok || !certs || typeof certs !== 'object') {
    const err = new Error('Unable to fetch Google public certificates for token verification.');
    err.code = 'auth/internal-error';
    throw err;
  }
  publicCertCache = { certs, expiresAtMs: nowMs + 30 * 60 * 1000 };
  return certs;
}

/**
 * Cryptographically verifies a Firebase Auth ID token using Google's x509 public certs.
 * Uses Admin SDK check-revoked verification when service account is configured,
 * and falls back cleanly to pure-Node RSA-SHA256 verification otherwise.
 */
async function verifyFirebaseBearerToken(req) {
  const authHeader = String(req.headers?.authorization || req.headers?.Authorization || '').trim();
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const idToken = match ? match[1].trim() : '';
  if (!idToken) {
    const err = new Error('Authentication required. Please sign in to WebSBA and try again.');
    err.status = 401;
    throw err;
  }

  const adminServices = getOptionalAdminServices();
  if (adminServices) {
    try {
      const decoded = await adminServices.authAdmin.verifyIdToken(idToken, true);
      return {
        uid: String(decoded.uid || '').trim(),
        email: String(decoded.email || '').trim().toLowerCase(),
        idToken,
        adminServices,
      };
    } catch (verifyErr) {
      const err = new Error(verifyErr?.message || 'Invalid or expired Firebase session.');
      err.status = 401;
      throw err;
    }
  }

  // Pure-Node RSA-SHA256 verification against Google SecureToken x509 certificates
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    const err = new Error('Malformed Firebase authentication token.');
    err.status = 401;
    throw err;
  }

  let header;
  let payload;
  try {
    header = decodeJwtPart(parts[0]);
    payload = decodeJwtPart(parts[1]);
  } catch {
    const err = new Error('Invalid Firebase authentication token encoding.');
    err.status = 401;
    throw err;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (
    header?.alg !== 'RS256' ||
    !header?.kid ||
    payload?.aud !== FIREBASE_PROJECT_ID ||
    payload?.iss !== expectedIss ||
    typeof payload?.sub !== 'string' ||
    !payload.sub.trim() ||
    Number(payload?.exp || 0) <= nowSec - 5
  ) {
    const err = new Error('Firebase authentication token expired or invalid.');
    err.status = 401;
    throw err;
  }

  let certs = await getGooglePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await getGooglePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    const err = new Error('Unknown signing certificate on Firebase authentication token.');
    err.status = 401;
    throw err;
  }

  const sigOk = createVerify('RSA-SHA256')
    .update(`${parts[0]}.${parts[1]}`)
    .end()
    .verify(certPem, Buffer.from(parts[2], 'base64url'));

  if (!sigOk) {
    const err = new Error('Invalid Firebase authentication token signature.');
    err.status = 401;
    throw err;
  }

  return {
    uid: String(payload.sub).trim(),
    email: String(payload.email || '').trim().toLowerCase(),
    idToken,
    adminServices: null,
  };
}

function decodeFirestoreValue(val) {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('mapValue' in val) {
    const out = {};
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map(decodeFirestoreValue);
  }
  return undefined;
}

async function fetchFirestoreDocAuthenticated(colName, docId, callerAuth) {
  const cleanCol = String(colName || '').trim();
  const cleanId = String(docId || '').trim();
  if (!cleanCol || !cleanId) return null;

  if (callerAuth?.adminServices) {
    try {
      const snap = await callerAuth.adminServices.dbAdmin.collection(cleanCol).doc(cleanId).get();
      return snap.exists ? snap.data() || {} : null;
    } catch {
      return null;
    }
  }

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/(default)/documents/${encodeURIComponent(cleanCol)}/${encodeURIComponent(cleanId)}`;
    const headers = callerAuth?.idToken
      ? { Authorization: `Bearer ${callerAuth.idToken}` }
      : {};
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const fields = json?.fields || {};
    const out = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  } catch {
    return null;
  }
}

function getEnvSchoolFallback(institutionId) {
  const cleanId = String(institutionId || '').trim();
  if (!cleanId) return null;
  try {
    const rawJson = String(process.env.MNOTIFY_SCHOOL_KEYS_JSON || '').trim();
    if (!rawJson) return null;
    const parsed = JSON.parse(rawJson);
    const entry = parsed?.[cleanId];
    return entry && typeof entry === 'object' ? entry : null;
  } catch {
    return null;
  }
}

async function fetchInstitutionSmsState(institutionId, callerAuth) {
  const cleanId = String(institutionId || '').trim();
  if (!cleanId) return null;

  let docData = {};
  let docFound = false;

  const loaded = await fetchFirestoreDocAuthenticated('institutions', cleanId, callerAuth);
  if (loaded) {
    docData = loaded;
    docFound = true;
  }

  const envFallback = getEnvSchoolFallback(cleanId);
  if (!docData?.smsConfig?.apiKey && envFallback?.apiKey) {
    docData = {
      ...docData,
      smsConfig: {
        provider: envFallback.provider || docData?.smsConfig?.provider || 'mnotify',
        apiKey: String(envFallback.apiKey || '').trim(),
        senderId: docData?.smsConfig?.senderId || envFallback.senderId || '',
      },
      smsPackage: docData?.smsPackage || envFallback.smsPackage || null,
    };
  }

  if (!docFound && !envFallback) {
    return null;
  }

  return {
    id: cleanId,
    schoolName: String(docData.schoolName || ''),
    adminEmail: String(docData.adminEmail || '').trim().toLowerCase(),
    summary: getSchoolSmsPackageSummary(docData),
  };
}

async function resolveCallerAuthorization(callerAuth, targetInstitutionId, institutionState) {
  const callerEmail = String(callerAuth?.email || '').trim().toLowerCase();
  const teacherDoc = callerAuth?.uid
    ? await fetchFirestoreDocAuthenticated('teachers', callerAuth.uid, callerAuth)
    : null;

  const isSeniorSuperUser =
    callerEmail === SENIOR_SUPER_USER_EMAIL || teacherDoc?.isSeniorSuperUser === true;

  if (isSeniorSuperUser) {
    return {
      authorized: true,
      isSeniorSuperUser: true,
      isSchoolAdmin: true,
      role: 'senior_super_user',
    };
  }

  const cleanInstId = String(targetInstitutionId || '').trim();
  if (!cleanInstId) {
    return {
      authorized: false,
      isSeniorSuperUser: false,
      isSchoolAdmin: false,
      reason: 'A valid institutionId is required for SMS operations.',
    };
  }

  const teacherInstId = String(teacherDoc?.institutionId || '').trim();
  const isDedicatedSubjectTeacher = teacherDoc?.role === 'subject_teacher';
  const isAdminByEmail =
    Boolean(institutionState?.adminEmail) && institutionState.adminEmail === callerEmail;
  const isSchoolAdmin =
    isAdminByEmail || (teacherDoc?.isAdmin === true && teacherInstId === cleanInstId);

  if (isSchoolAdmin) {
    return {
      authorized: true,
      isSeniorSuperUser: false,
      isSchoolAdmin: true,
      role: 'school_admin',
    };
  }

  if (teacherDoc && teacherInstId === cleanInstId && !isDedicatedSubjectTeacher) {
    return {
      authorized: true,
      isSeniorSuperUser: false,
      isSchoolAdmin: false,
      role: teacherDoc.role || 'class_teacher',
    };
  }

  return {
    authorized: false,
    isSeniorSuperUser: false,
    isSchoolAdmin: false,
    reason: isDedicatedSubjectTeacher
      ? 'Dedicated subject teachers are not permitted to dispatch school SMS.'
      : 'You are not authorized to access SMS services for this school.',
  };
}

function normalizeRecipients(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .map((m) => ({
      to: String(m?.to || m?.phone || '').replace(/\D/g, ''),
      text: String(m?.text || m?.message || '').trim(),
    }))
    .filter((m) => m.to.length >= 10 && m.text.length > 0);
}

function constantTimeMatch(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

async function verifyMnotifyCredentials(apiKey, senderId = '') {
  const balRes = await fetch(
    `https://api.mnotify.com/api/balance/sms?key=${encodeURIComponent(apiKey)}`,
    { method: 'GET', signal: AbortSignal.timeout(10000) }
  );
  let balData = {};
  try {
    balData = await balRes.json();
  } catch {
    balData = {};
  }

  if (!balRes.ok || String(balData?.status || '').toLowerCase() !== 'success') {
    return {
      ok: false,
      keyValid: false,
      error: balData?.message || `mNotify rejected API key (HTTP ${balRes.status}).`,
    };
  }

  const cleanSender = normalizeSmsSenderId(senderId);
  let senderStatus = 'unchecked';
  let senderPurpose = '';

  if (cleanSender) {
    try {
      const sndRes = await fetch(
        `https://api.mnotify.com/api/senderid/status/?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sender_name: cleanSender }),
          signal: AbortSignal.timeout(10000),
        }
      );
      let sndData = {};
      try {
        sndData = await sndRes.json();
      } catch {
        sndData = {};
      }
      if (sndRes.ok && sndData?.summary) {
        senderStatus = String(sndData.summary.status || 'approved').toLowerCase();
        senderPurpose = String(sndData.summary.purpose || '');
      } else if (sndRes.status === 404) {
        senderStatus = 'not_found';
      } else {
        senderStatus = String(sndData?.message || 'unknown').toLowerCase();
      }
    } catch {
      senderStatus = 'check_failed';
    }
  }

  return {
    ok: true,
    keyValid: true,
    mnotifyBalance: Number(balData.balance ?? 0),
    bonus: Number(balData.bonus ?? 0),
    wallet: String(balData.wallet ?? '0'),
    senderId: cleanSender,
    senderStatus,
    senderPurpose,
  };
}

async function sendMnotifyBatch(phones, text, sender, apiKey) {
  const recipientUnits = phones.length * Math.max(1, calculateSmsUnits(text));
  try {
    const upstream = await fetch(
      `https://api.mnotify.com/api/sms/quick?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: phones,
          sender,
          message: text,
          is_schedule: false,
          schedule_date: '',
        }),
        signal: AbortSignal.timeout(15000),
      }
    );

    let data = {};
    try {
      data = await upstream.json();
    } catch {
      data = {};
    }

    const evalResult = evaluateMnotifyResponse(upstream.ok, data);
    if (!evalResult.ok) {
      const reason = evalResult.errorMessage || evalResult.reason || `mNotify HTTP ${upstream.status}`;
      return { ok: false, phones, count: phones.length, creditsUsed: 0, mnotifyCreditLeft: null, reason };
    }

    const reportedUsed = Number(data?.summary?.credit_used);
    const creditsUsed =
      Number.isFinite(reportedUsed) && reportedUsed > 0 ? reportedUsed : recipientUnits;
    const rawCreditLeft = data?.summary?.credit_left;
    const mnotifyCreditLeft =
      rawCreditLeft === null || rawCreditLeft === undefined ? null : Number(rawCreditLeft);

    return {
      ok: true,
      phones,
      count: phones.length,
      creditsUsed,
      mnotifyCreditLeft: Number.isFinite(mnotifyCreditLeft) ? mnotifyCreditLeft : null,
      messageId: data?.summary?._id || '',
    };
  } catch (err) {
    const reason = err?.message || 'Network error reaching mNotify';
    return { ok: false, phones, count: phones.length, creditsUsed: 0, mnotifyCreditLeft: null, reason };
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  let callerAuth;
  try {
    callerAuth = await verifyFirebaseBearerToken(req);
  } catch (authErr) {
    return res.status(authErr?.status || 401).json({
      ok: false,
      error: authErr?.message || 'Unauthorized: valid Firebase login required.',
    });
  }

  if (req.method === 'GET') {
    const institutionId = String(req.query?.institutionId || '').trim();
    if (!institutionId) {
      return res.status(200).json({
        ok: true,
        mode: 'mnotify-multi-tenant',
        multiTenant: true,
        configured: false,
      });
    }

    const state = await fetchInstitutionSmsState(institutionId, callerAuth);
    const access = await resolveCallerAuthorization(callerAuth, institutionId, state);
    if (!access.authorized) {
      return res.status(403).json({
        ok: false,
        error: access.reason || 'Forbidden: not authorized for this school.',
      });
    }

    if (!state) {
      return res.status(200).json({
        ok: true,
        mode: 'mnotify-multi-tenant',
        institutionId,
        configured: false,
        hasApiKey: false,
        senderId: '',
        smsPackage: null,
      });
    }

    const { summary } = state;
    return res.status(200).json({
      ok: true,
      mode: 'mnotify-multi-tenant',
      institutionId,
      schoolName: state.schoolName,
      configured: summary.isGatewayReady,
      hasApiKey: summary.hasApiKey,
      maskedApiKey: summary.maskedApiKey,
      provider: summary.provider,
      senderId: summary.senderId,
      smsPackage: {
        hasPackage: summary.hasPackage,
        packageId: summary.packageId,
        packageName: summary.packageName,
        creditsAllocated: summary.creditsAllocated,
        creditsUsed: summary.creditsUsed,
        creditsRemaining: summary.creditsRemaining,
        enforceQuota: summary.enforceQuota,
        isExhausted: summary.isExhausted,
      },
    });
  }

  const {
    action = 'send',
    institutionId = '',
    provider = 'mnotify',
    senderId = '',
    messages = [],
    apiKey = '',
    dispatchSecret = '',
  } = req.body || {};

  const expectedSecret = String(process.env.SMS_DISPATCH_SECRET || '').trim();
  if (expectedSecret && !constantTimeMatch(dispatchSecret, expectedSecret)) {
    return res.status(401).json({
      ok: false,
      error: 'Unauthorized: invalid SMS dispatch secret.',
    });
  }

  const cleanInstId = String(institutionId || '').trim();
  const institutionState = cleanInstId
    ? await fetchInstitutionSmsState(cleanInstId, callerAuth)
    : null;
  const access = await resolveCallerAuthorization(callerAuth, cleanInstId, institutionState);

  if (!access.authorized) {
    return res.status(403).json({
      ok: false,
      error: access.reason || 'Forbidden: not authorized to dispatch SMS for this school.',
    });
  }

  if (action === 'verify') {
    if (!access.isSeniorSuperUser) {
      return res.status(403).json({
        ok: false,
        keyValid: false,
        error: 'Only Senior Super User can verify mNotify gateway credentials.',
      });
    }
    const resolvedKey =
      String(apiKey || '').trim() || institutionState?.summary?.apiKey || '';
    if (!resolvedKey) {
      return res.status(400).json({
        ok: false,
        keyValid: false,
        error: 'Enter an mNotify API key or configure one for this school first.',
      });
    }
    const targetSender = senderId || institutionState?.summary?.senderId || '';
    const verifyResult = await verifyMnotifyCredentials(resolvedKey, targetSender);
    return res.status(verifyResult.ok ? 200 : 400).json(verifyResult);
  }

  if (provider !== 'mnotify') {
    return res.status(400).json({ ok: false, error: `Unsupported SMS provider: ${provider}` });
  }

  // Only Senior Super User may test an unsaved explicit API key or standalone env key
  const explicitKey = access.isSeniorSuperUser ? String(apiKey || '').trim() : '';
  const schoolKey = institutionState?.summary?.apiKey || '';
  const standaloneEnvKey =
    access.isSeniorSuperUser && !cleanInstId ? String(process.env.MNOTIFY_API_KEY || '').trim() : '';
  const resolvedKey = explicitKey || schoolKey || standaloneEnvKey;

  if (!resolvedKey) {
    return res.status(400).json({
      ok: false,
      error: cleanInstId
        ? `No mNotify API key is configured for ${institutionState?.schoolName || 'this school'}. Configure the school's API key and SMS package in Senior Super User or School Admin settings.`
        : 'Missing mNotify API key for SMS dispatch.',
    });
  }

  const cleanSender = normalizeSmsSenderId(senderId || institutionState?.summary?.senderId || '');
  if (!cleanSender) {
    return res.status(400).json({
      ok: false,
      error: `No approved mNotify Sender ID is configured for ${institutionState?.schoolName || 'this school'}. Set an 11-character Sender ID in school SMS settings.`,
    });
  }

  const validMessages = normalizeRecipients(messages);
  if (validMessages.length === 0) {
    return res.status(400).json({
      ok: false,
      error: 'No valid recipient phone numbers or message bodies were provided.',
    });
  }
  if (validMessages.length > 250) {
    return res.status(400).json({
      ok: false,
      error: 'Batch limit exceeded (max 250 recipients per request).',
    });
  }

  const totalUnitsRequired = validMessages.reduce(
    (sum, item) => sum + Math.max(1, calculateSmsUnits(item.text)),
    0
  );

  // Enforce school-level SMS package quota (only SSU testing an unsaved explicit key may bypass)
  if (institutionState?.summary?.enforceQuota && !explicitKey) {
    const pkg = institutionState.summary;
    if (!pkg.hasPackage || pkg.creditsRemaining < totalUnitsRequired) {
      return res.status(402).json({
        ok: false,
        error: !pkg.hasPackage
          ? `No active SMS package is assigned to ${institutionState.schoolName || 'this school'}. Ask Senior Super User to assign an SMS package.`
          : `Insufficient SMS package credits for ${institutionState.schoolName || 'this school'}: ${pkg.creditsRemaining} left, ${totalUnitsRequired} required.`,
        creditsRemaining: pkg.creditsRemaining,
        creditsRequired: totalUnitsRequired,
      });
    }
  }

  const groupedByText = new Map();
  for (const item of validMessages) {
    if (!groupedByText.has(item.text)) groupedByText.set(item.text, []);
    groupedByText.get(item.text).push(item.to);
  }

  const batches = Array.from(groupedByText.entries());
  const failures = [];
  let sentCount = 0;
  let failedCount = 0;
  let creditsConsumed = 0;
  let latestMnotifyCreditLeft = null;

  for (let i = 0; i < batches.length; i += MNOTIFY_CONCURRENCY) {
    const slice = batches.slice(i, i + MNOTIFY_CONCURRENCY);
    const results = await Promise.all(
      slice.map(([text, phones]) => sendMnotifyBatch(phones, text, cleanSender, resolvedKey))
    );
    for (const r of results) {
      if (r.ok) {
        sentCount += r.count;
        creditsConsumed += Number(r.creditsUsed) || 0;
        if (r.mnotifyCreditLeft !== null && r.mnotifyCreditLeft !== undefined) {
          latestMnotifyCreditLeft = r.mnotifyCreditLeft;
        }
      } else {
        failedCount += r.count;
        for (const p of r.phones) {
          failures.push({ to: p, phone: p, reason: r.reason });
        }
      }
    }
  }

  const httpStatus = sentCount > 0 ? 200 : 502;
  return res.status(httpStatus).json({
    ok: sentCount > 0,
    provider: 'mnotify',
    institutionId: cleanInstId || null,
    senderId: cleanSender,
    sentCount,
    deliveredCount: sentCount,
    failedCount,
    creditsConsumed,
    totalUnitsRequired,
    latestMnotifyCreditLeft,
    failures,
  });
}
