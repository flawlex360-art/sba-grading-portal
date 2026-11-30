import dns from 'node:dns';
import { createSign, createVerify } from 'node:crypto';

try {
  dns.setDefaultResultOrder?.('ipv4first');
} catch {
  // Ignore on runtimes where DNS result order is locked.
}

const SENIOR_SUPER_USER_EMAIL = 'system@flawlex.com';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const ADMIN_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/identitytoolkit',
  'https://www.googleapis.com/auth/datastore',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

/**
 * Parses Firebase Admin service account credentials from environment variables.
 * Supports either `FIREBASE_SERVICE_ACCOUNT_JSON` (raw or base64 JSON) or split
 * `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` + `FIREBASE_PROJECT_ID`.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ projectId: string, clientEmail: string, privateKey: string }|null}
 */
export function parseServiceAccountFromEnv(env = process.env) {
  const rawJson = String(
    env.FIREBASE_SERVICE_ACCOUNT_JSON || env.GOOGLE_APPLICATION_CREDENTIALS_JSON || ''
  ).trim();

  if (rawJson) {
    const candidates = [rawJson];
    if (!rawJson.startsWith('{')) {
      try {
        candidates.push(Buffer.from(rawJson, 'base64').toString('utf8').trim());
      } catch {
        // Ignore invalid base64
      }
    }

    for (const candidate of candidates) {
      if (!candidate.startsWith('{')) continue;
      try {
        const parsed = JSON.parse(candidate);
        const projectId = String(parsed.project_id || parsed.projectId || '').trim();
        const clientEmail = String(parsed.client_email || parsed.clientEmail || '').trim();
        const privateKey = String(parsed.private_key || parsed.privateKey || '')
          .replace(/\\n/g, '\n')
          .trim();
        if (projectId && clientEmail && privateKey) {
          return { projectId, clientEmail, privateKey };
        }
      } catch {
        // Try next candidate
      }
    }
  }

  const projectId = String(
    env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID || ''
  ).trim();
  const clientEmail = String(env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = String(env.FIREBASE_PRIVATE_KEY || '')
    .replace(/\\n/g, '\n')
    .trim();

  if (projectId && clientEmail && privateKey) {
    return { projectId, clientEmail, privateKey };
  }

  return null;
}

function toBase64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64url');
}

function decodeJwtPart(b64UrlStr) {
  const jsonStr = Buffer.from(String(b64UrlStr), 'base64url').toString('utf8');
  return JSON.parse(jsonStr);
}

export function decodeFirestoreRestValue(val) {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('mapValue' in val) {
    return decodeFirestoreRestFields(val.mapValue?.fields || {});
  }
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map(decodeFirestoreRestValue);
  }
  return undefined;
}

export function decodeFirestoreRestFields(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) {
    out[k] = decodeFirestoreRestValue(v);
  }
  return out;
}

function encodeFirestoreRestScalar(val) {
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number' && Number.isInteger(val)) return { integerValue: String(val) };
  if (typeof val === 'number') return { doubleValue: val };
  if (val === null) return { nullValue: null };
  return { stringValue: String(val ?? '') };
}

export function mapIdentityToolkitError(rawMessage, fallbackStatus = 400) {
  const msg = String(rawMessage || '').trim();
  const upper = msg.toUpperCase();

  let code = 'auth/internal-error';
  let friendly = msg || 'Authentication service error.';

  if (upper.includes('EMAIL_EXISTS')) {
    code = 'auth/email-already-exists';
    friendly = 'This email address is already in use by another account.';
  } else if (upper.includes('USER_NOT_FOUND')) {
    code = 'auth/user-not-found';
    friendly = 'No user record corresponds to the provided identifier.';
  } else if (upper.includes('WEAK_PASSWORD')) {
    code = 'auth/weak-password';
    friendly = 'Password must be at least 6 characters long.';
  } else if (upper.includes('INVALID_PASSWORD')) {
    code = 'auth/invalid-password';
    friendly = 'Password must be a valid string of at least 6 characters.';
  } else if (upper.includes('INVALID_EMAIL')) {
    code = 'auth/invalid-email';
    friendly = 'Please provide a valid email address.';
  } else if (upper.includes('INVALID_ID_TOKEN') || upper.includes('TOKEN_EXPIRED')) {
    code = 'auth/invalid-id-token';
    friendly = 'Your administrator session expired. Please sign in again.';
  }

  const err = new Error(friendly);
  err.code = code;
  err.statusCode = fallbackStatus;
  return err;
}

/**
 * Zero-dependency REST implementation of Firebase Admin Auth + Firestore using built-in
 * `node:crypto` + `fetch()`. Avoids bundling `@google-cloud/firestore` / `@grpc/grpc-js`,
 * which fails at cold-start on Vercel ESM serverless functions (`FUNCTION_INVOCATION_FAILED`).
 */
export function createRestAdminServices(serviceAccount, { fetchImpl = fetch } = {}) {
  const { projectId, clientEmail, privateKey } = serviceAccount;
  let tokenCache = { accessToken: '', expiresAtMs: 0 };
  let certCache = { certs: null, expiresAtMs: 0 };

  async function getAccessToken() {
    const nowMs = Date.now();
    if (tokenCache.accessToken && nowMs < tokenCache.expiresAtMs) {
      return tokenCache.accessToken;
    }

    const nowSec = Math.floor(nowMs / 1000);
    const headerB64 = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claimsB64 = toBase64Url(
      JSON.stringify({
        iss: clientEmail,
        scope: ADMIN_OAUTH_SCOPES,
        aud: GOOGLE_TOKEN_URL,
        iat: nowSec,
        exp: nowSec + 3600,
      })
    );
    const unsignedJwt = `${headerB64}.${claimsB64}`;
    const signatureB64 = createSign('RSA-SHA256')
      .update(unsignedJwt)
      .end()
      .sign(privateKey, 'base64url');
    const assertion = `${unsignedJwt}.${signatureB64}`;

    const res = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=${encodeURIComponent(
        'urn:ietf:params:oauth:grant-type:jwt-bearer'
      )}&assertion=${encodeURIComponent(assertion)}`,
      signal: AbortSignal.timeout(12000),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.access_token) {
      const err = new Error(
        json?.error_description || json?.error || `OAuth2 token exchange failed (${res.status}).`
      );
      err.code = 'ADMIN_OAUTH_FAILED';
      throw err;
    }

    const ttlSec = Math.max(60, Number(json.expires_in) || 3600);
    tokenCache = {
      accessToken: json.access_token,
      expiresAtMs: nowMs + (ttlSec - 60) * 1000,
    };
    return tokenCache.accessToken;
  }

  async function getGooglePublicCerts(forceRefresh = false) {
    const nowMs = Date.now();
    if (!forceRefresh && certCache.certs && nowMs < certCache.expiresAtMs) {
      return certCache.certs;
    }
    const res = await fetchImpl(GOOGLE_SECURETOKEN_CERTS_URL, {
      method: 'GET',
      signal: AbortSignal.timeout(10000),
    });
    const certs = await res.json().catch(() => null);
    if (!res.ok || !certs || typeof certs !== 'object') {
      const err = new Error('Unable to fetch Google public certificates for token verification.');
      err.code = 'auth/internal-error';
      throw err;
    }
    certCache = {
      certs,
      expiresAtMs: nowMs + 30 * 60 * 1000,
    };
    return certs;
  }

  async function callIdentityToolkit(endpointPath, body) {
    const accessToken = await getAccessToken();
    const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}${endpointPath}`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const rawMsg = json?.error?.message || `HTTP_${res.status}`;
      throw mapIdentityToolkitError(rawMsg, res.status);
    }
    return json;
  }

  const authAdmin = {
    async verifyIdToken(idToken, checkRevoked = true) {
      const parts = String(idToken || '').split('.');
      if (parts.length !== 3) {
        const err = new Error('Malformed Firebase ID token.');
        err.code = 'auth/invalid-id-token';
        throw err;
      }

      let header;
      let payload;
      try {
        header = decodeJwtPart(parts[0]);
        payload = decodeJwtPart(parts[1]);
      } catch {
        const err = new Error('Invalid Firebase ID token encoding.');
        err.code = 'auth/invalid-id-token';
        throw err;
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const expectedIss = `https://securetoken.google.com/${projectId}`;
      if (
        header?.alg !== 'RS256' ||
        !header?.kid ||
        payload?.aud !== projectId ||
        payload?.iss !== expectedIss ||
        typeof payload?.sub !== 'string' ||
        !payload.sub.trim() ||
        Number(payload?.exp || 0) <= nowSec - 5
      ) {
        const err = new Error('Firebase ID token failed claims validation.');
        err.code = 'auth/invalid-id-token';
        throw err;
      }

      let certs = await getGooglePublicCerts(false);
      let certPem = certs[header.kid];
      if (!certPem) {
        certs = await getGooglePublicCerts(true);
        certPem = certs[header.kid];
      }
      if (!certPem) {
        const err = new Error('Unknown signing key on Firebase ID token.');
        err.code = 'auth/invalid-id-token';
        throw err;
      }

      const signatureValid = createVerify('RSA-SHA256')
        .update(`${parts[0]}.${parts[1]}`)
        .end()
        .verify(certPem, Buffer.from(parts[2], 'base64url'));

      if (!signatureValid) {
        const err = new Error('Invalid Firebase ID token signature.');
        err.code = 'auth/invalid-id-token';
        throw err;
      }

      if (!checkRevoked) {
        return {
          uid: payload.sub,
          email: payload.email || '',
        };
      }

      const lookup = await callIdentityToolkit('/accounts:lookup', {
        localId: [payload.sub],
      });
      const userRecord = lookup?.users?.[0];
      if (!userRecord || userRecord.disabled) {
        const err = new Error('Administrator account is disabled or no longer exists.');
        err.code = 'auth/user-disabled';
        throw err;
      }

      const validSinceSec = Number(userRecord.validSince || 0);
      const issuedAtSec = Number(payload.auth_time || payload.iat || 0);
      if (validSinceSec > 0 && issuedAtSec > 0 && issuedAtSec + 5 < validSinceSec) {
        const err = new Error('Firebase ID token has been revoked.');
        err.code = 'auth/id-token-revoked';
        throw err;
      }

      return {
        uid: userRecord.localId || payload.sub,
        email: userRecord.email || payload.email || '',
      };
    },

    async createUser({ email, password, displayName }) {
      const json = await callIdentityToolkit('/accounts', {
        email,
        password,
        ...(displayName ? { displayName } : {}),
      });
      return {
        uid: json.localId,
        email: json.email || email,
      };
    },

    async getUserByEmail(email) {
      const json = await callIdentityToolkit('/accounts:lookup', {
        email: [email],
      });
      const user = json?.users?.[0];
      if (!user?.localId) {
        const err = new Error('No user record corresponds to the provided email.');
        err.code = 'auth/user-not-found';
        throw err;
      }
      return {
        uid: user.localId,
        email: user.email || email,
      };
    },

    async deleteUser(uid) {
      await callIdentityToolkit('/accounts:delete', {
        localId: uid,
      });
    },

    async updateUser(uid, patch = {}) {
      await callIdentityToolkit('/accounts:update', {
        localId: uid,
        ...(patch.password ? { password: patch.password } : {}),
        ...(patch.displayName ? { displayName: patch.displayName } : {}),
      });
    },
  };

  const firestoreBaseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/(default)/documents`;

  const dbAdmin = {
    collection(colName) {
      return {
        doc(docId) {
          return {
            async get() {
              const accessToken = await getAccessToken();
              const url = `${firestoreBaseUrl}/${encodeURIComponent(colName)}/${encodeURIComponent(
                docId
              )}`;
              const res = await fetchImpl(url, {
                method: 'GET',
                headers: { Authorization: `Bearer ${accessToken}` },
                signal: AbortSignal.timeout(12000),
              });
              if (res.status === 404) {
                return { exists: false, id: docId, data: () => undefined };
              }
              const json = await res.json().catch(() => ({}));
              if (!res.ok) {
                const err = new Error(
                  json?.error?.message || `Firestore GET ${colName}/${docId} failed (${res.status}).`
                );
                err.code = 'FIRESTORE_ERROR';
                throw err;
              }
              const decoded = decodeFirestoreRestFields(json.fields || {});
              return { exists: true, id: docId, data: () => decoded };
            },
          };
        },

        where(field, _op, val) {
          return {
            limit(limitCount = 10) {
              return {
                async get() {
                  const accessToken = await getAccessToken();
                  const res = await fetchImpl(`${firestoreBaseUrl}:runQuery`, {
                    method: 'POST',
                    headers: {
                      Authorization: `Bearer ${accessToken}`,
                      'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                      structuredQuery: {
                        from: [{ collectionId: colName }],
                        where: {
                          fieldFilter: {
                            field: { fieldPath: field },
                            op: 'EQUAL',
                            value: encodeFirestoreRestScalar(val),
                          },
                        },
                        limit: limitCount,
                      },
                    }),
                    signal: AbortSignal.timeout(12000),
                  });
                  const rows = await res.json().catch(() => []);
                  if (!res.ok || !Array.isArray(rows)) {
                    const errMsg =
                      rows?.error?.message || `Firestore query on ${colName} failed (${res.status}).`;
                    const err = new Error(errMsg);
                    err.code = 'FIRESTORE_ERROR';
                    throw err;
                  }
                  const docs = rows
                    .filter((r) => r && r.document)
                    .map((r) => {
                      const docName = String(r.document.name || '');
                      const docId = docName.split('/').pop() || '';
                      const decoded = decodeFirestoreRestFields(r.document.fields || {});
                      return {
                        id: docId,
                        data: () => decoded,
                      };
                    });
                  return {
                    empty: docs.length === 0,
                    docs,
                  };
                },
              };
            },
          };
        },
      };
    },
  };

  return { authAdmin, dbAdmin };
}

let cachedServices = null;
let cachedServiceKey = '';

function defaultGetAdminServices() {
  const serviceAccount = parseServiceAccountFromEnv(process.env);
  if (!serviceAccount) {
    return null;
  }

  const key = `${serviceAccount.projectId}:${serviceAccount.clientEmail}`;
  if (cachedServices && cachedServiceKey === key) {
    return cachedServices;
  }

  cachedServices = createRestAdminServices(serviceAccount);
  cachedServiceKey = key;
  return cachedServices;
}

function getBearerToken(req) {
  const authHeader =
    req?.headers?.authorization || req?.headers?.Authorization || '';
  const match = String(authHeader).match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

function isValidEmailFormat(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function resolveCallerAuthority({ idToken, authAdmin, dbAdmin }) {
  const decoded = await authAdmin.verifyIdToken(idToken, true);
  const callerUid = String(decoded.uid || '').trim();
  const callerEmail = normalizeEmail(decoded.email);

  if (callerEmail === SENIOR_SUPER_USER_EMAIL) {
    return {
      role: 'senior_super_user',
      uid: callerUid,
      email: callerEmail,
      institutionId: null,
    };
  }

  const callerTeacherSnap = callerUid
    ? await dbAdmin.collection('teachers').doc(callerUid).get()
    : null;
  const callerTeacherData = callerTeacherSnap?.exists ? callerTeacherSnap.data() : null;

  if (callerTeacherData?.isSeniorSuperUser === true) {
    return {
      role: 'senior_super_user',
      uid: callerUid,
      email: callerEmail,
      institutionId: null,
    };
  }

  if (callerTeacherData?.isAdmin === true && callerTeacherData?.institutionId) {
    return {
      role: 'super_admin',
      uid: callerUid,
      email: callerEmail,
      institutionId: String(callerTeacherData.institutionId).trim(),
    };
  }

  if (callerEmail) {
    const instSnap = await dbAdmin
      .collection('institutions')
      .where('adminEmail', '==', callerEmail)
      .limit(1)
      .get();
    if (!instSnap.empty) {
      return {
        role: 'super_admin',
        uid: callerUid,
        email: callerEmail,
        institutionId: instSnap.docs[0].id,
      };
    }
  }

  const err = new Error('Forbidden: Administrator privileges are required.');
  err.statusCode = 403;
  err.code = 'FORBIDDEN';
  throw err;
}

async function isEmailOrphanedInFirestore({ dbAdmin, email, existingUid }) {
  const cleanEmail = normalizeEmail(email);
  const [teachersByEmail, instByEmail, teacherByUidSnap] = await Promise.all([
    dbAdmin.collection('teachers').where('email', '==', cleanEmail).limit(1).get(),
    dbAdmin.collection('institutions').where('adminEmail', '==', cleanEmail).limit(1).get(),
    existingUid ? dbAdmin.collection('teachers').doc(existingUid).get() : Promise.resolve(null),
  ]);

  if (!teachersByEmail.empty || !instByEmail.empty) {
    return false;
  }
  if (teacherByUidSnap?.exists) {
    return false;
  }
  return true;
}

/**
 * Factory creating the `/api/manage-auth-user` handler (injectable for tests).
 */
export function createManageAuthUserHandler({ getServices = defaultGetAdminServices } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'OPTIONS') {
      return res.status(204).json({ ok: true });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ ok: false, error: 'Method Not Allowed. Use POST.' });
    }

    const services = getServices();
    if (!services?.authAdmin || !services?.dbAdmin) {
      return res.status(503).json({
        ok: false,
        code: 'SERVICE_NOT_CONFIGURED',
        error:
          'Firebase Admin SDK is not configured on the server yet. Add FIREBASE_SERVICE_ACCOUNT_JSON in Vercel environment variables.',
      });
    }

    const idToken = getBearerToken(req);
    if (!idToken) {
      return res
        .status(401)
        .json({ ok: false, code: 'UNAUTHORIZED', error: 'Missing Authorization Bearer token.' });
    }

    let caller;
    try {
      caller = await resolveCallerAuthority({
        idToken,
        authAdmin: services.authAdmin,
        dbAdmin: services.dbAdmin,
      });
    } catch (authErr) {
      const code = authErr?.statusCode || (authErr?.code?.startsWith('auth/') ? 401 : 403);
      return res.status(code).json({
        ok: false,
        code: authErr?.code || 'UNAUTHORIZED',
        error: authErr?.message || 'Unauthorized request.',
      });
    }

    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }
    body = body && typeof body === 'object' ? body : {};
    const action = String(body.action || '').trim().toLowerCase();

    try {
      if (action === 'create') {
        const cleanEmail = normalizeEmail(body.email);
        const password = String(body.password || '');
        const displayName = String(body.displayName || '').trim();
        const requestedInstId = String(body.institutionId || '').trim();

        if (!isValidEmailFormat(cleanEmail)) {
          return res.status(400).json({ ok: false, error: 'Please provide a valid email address.' });
        }
        if (cleanEmail === SENIOR_SUPER_USER_EMAIL) {
          return res
            .status(403)
            .json({ ok: false, error: 'Cannot create or overwrite system super account.' });
        }
        if (password.length < 6) {
          return res.status(400).json({
            ok: false,
            code: 'auth/weak-password',
            error: 'Password must be at least 6 characters long.',
          });
        }
        if (
          caller.role === 'super_admin' &&
          requestedInstId &&
          requestedInstId !== caller.institutionId
        ) {
          return res.status(403).json({
            ok: false,
            code: 'FORBIDDEN',
            error: 'Cannot manage users outside your institution.',
          });
        }

        try {
          const created = await services.authAdmin.createUser({
            email: cleanEmail,
            password,
            ...(displayName ? { displayName } : {}),
          });
          return res.status(200).json({
            ok: true,
            uid: created.uid,
            email: cleanEmail,
            reclaimedOrphan: false,
          });
        } catch (createErr) {
          if (createErr?.code !== 'auth/email-already-exists') {
            throw createErr;
          }

          const existingAuth = await services.authAdmin.getUserByEmail(cleanEmail);
          const orphaned = await isEmailOrphanedInFirestore({
            dbAdmin: services.dbAdmin,
            email: cleanEmail,
            existingUid: existingAuth.uid,
          });

          if (!orphaned) {
            return res.status(409).json({
              ok: false,
              code: 'auth/email-already-in-use',
              error: 'This email address is already registered to an active account.',
            });
          }

          // Orphaned Auth user (no active profile in Firestore) — purge cleanly and recreate with the new password
          await services.authAdmin.deleteUser(existingAuth.uid);
          const recreated = await services.authAdmin.createUser({
            email: cleanEmail,
            password,
            ...(displayName ? { displayName } : {}),
          });
          return res.status(200).json({
            ok: true,
            uid: recreated.uid,
            email: cleanEmail,
            reclaimedOrphan: true,
            purgedOrphanUid: existingAuth.uid,
          });
        }
      }

      if (action === 'delete') {
        const targetUid = String(body.targetUid || body.uid || '').trim();
        const targetEmail = normalizeEmail(body.email);

        if (!targetUid && !targetEmail) {
          return res.status(400).json({ ok: false, error: 'targetUid or email is required.' });
        }
        if (targetUid && targetUid === caller.uid) {
          return res
            .status(400)
            .json({ ok: false, error: 'You cannot delete your own active login account.' });
        }
        if (targetEmail === SENIOR_SUPER_USER_EMAIL) {
          return res
            .status(403)
            .json({ ok: false, error: 'Cannot delete the Senior Super User account.' });
        }

        let resolvedTargetEmail = targetEmail;
        if (targetUid) {
          const targetSnap = await services.dbAdmin.collection('teachers').doc(targetUid).get();
          const targetData = targetSnap.exists ? targetSnap.data() : null;

          if (
            targetData?.isSeniorSuperUser === true ||
            normalizeEmail(targetData?.email) === SENIOR_SUPER_USER_EMAIL
          ) {
            return res
              .status(403)
              .json({ ok: false, error: 'Cannot delete a Senior Super User account.' });
          }

          if (caller.role === 'super_admin') {
            if (!targetSnap.exists) {
              return res.status(404).json({
                ok: false,
                code: 'TARGET_NOT_FOUND',
                error: 'Teacher record not found in your institution.',
              });
            }
            if (String(targetData?.institutionId || '').trim() !== caller.institutionId) {
              return res.status(403).json({
                ok: false,
                code: 'FORBIDDEN',
                error: 'Cannot delete users belonging to another institution.',
              });
            }
            if (targetData?.isAdmin === true) {
              return res.status(403).json({
                ok: false,
                code: 'FORBIDDEN',
                error: 'School Administrators cannot delete administrator accounts.',
              });
            }
          }

          if (!resolvedTargetEmail && targetData?.email) {
            resolvedTargetEmail = normalizeEmail(targetData.email);
          }
        } else if (caller.role === 'super_admin') {
          return res.status(400).json({
            ok: false,
            error: 'targetUid is required when deleting a teacher account.',
          });
        }

        let deletedFromAuth = false;
        let resolvedDeletedUid = targetUid || null;

        if (targetUid) {
          try {
            await services.authAdmin.deleteUser(targetUid);
            deletedFromAuth = true;
          } catch (delErr) {
            if (delErr?.code !== 'auth/user-not-found') {
              throw delErr;
            }
          }
        }

        // Also ensure no Auth account remains under that email (handles UID drift edge cases)
        if (!deletedFromAuth && resolvedTargetEmail) {
          try {
            const byEmail = await services.authAdmin.getUserByEmail(resolvedTargetEmail);
            if (
              byEmail.uid !== caller.uid &&
              normalizeEmail(byEmail.email) !== SENIOR_SUPER_USER_EMAIL
            ) {
              await services.authAdmin.deleteUser(byEmail.uid);
              deletedFromAuth = true;
              resolvedDeletedUid = byEmail.uid;
            }
          } catch (lookupErr) {
            if (lookupErr?.code !== 'auth/user-not-found') {
              throw lookupErr;
            }
          }
        }

        return res.status(200).json({
          ok: true,
          deletedFromAuth,
          alreadyAbsent: !deletedFromAuth,
          uid: resolvedDeletedUid,
        });
      }

      if (action === 'reset-password') {
        const targetUid = String(body.targetUid || body.uid || '').trim();
        const newPassword = String(body.newPassword || body.password || '');

        if (!targetUid) {
          return res.status(400).json({ ok: false, error: 'targetUid is required.' });
        }
        if (newPassword.length < 6) {
          return res.status(400).json({
            ok: false,
            code: 'auth/weak-password',
            error: 'New password must be at least 6 characters long.',
          });
        }

        const targetSnap = await services.dbAdmin.collection('teachers').doc(targetUid).get();
        if (!targetSnap.exists) {
          return res.status(404).json({ ok: false, error: 'Teacher account not found.' });
        }
        const targetData = targetSnap.data();
        if (
          targetData?.isSeniorSuperUser === true ||
          normalizeEmail(targetData?.email) === SENIOR_SUPER_USER_EMAIL
        ) {
          return res.status(403).json({
            ok: false,
            error: 'Cannot reset Senior Super User password via this endpoint.',
          });
        }
        if (caller.role === 'super_admin') {
          if (String(targetData?.institutionId || '').trim() !== caller.institutionId) {
            return res
              .status(403)
              .json({ ok: false, error: 'Cannot reset passwords for another institution.' });
          }
          if (targetData?.isAdmin === true) {
            return res
              .status(403)
              .json({ ok: false, error: 'Cannot reset administrator passwords here.' });
          }
        }

        await services.authAdmin.updateUser(targetUid, { password: newPassword });
        return res.status(200).json({ ok: true, uid: targetUid });
      }

      return res.status(400).json({
        ok: false,
        error: 'Unsupported action. Expected one of: create, delete, reset-password.',
      });
    } catch (err) {
      console.error('[manage-auth-user] Error:', err);
      const status =
        err?.code === 'auth/email-already-exists' || err?.code === 'auth/email-already-in-use'
          ? 409
          : err?.code === 'auth/invalid-password' || err?.code === 'auth/weak-password'
            ? 400
            : 500;
      return res.status(status).json({
        ok: false,
        code: err?.code || 'INTERNAL_ERROR',
        error: err?.message || 'Unexpected error managing authentication user.',
      });
    }
  };
}

export default createManageAuthUserHandler();
