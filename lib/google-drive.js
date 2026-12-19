// lib/google-drive.js
// Minimal Google Drive client for the ControlAI weekly export
// (functions/api/partners/export-controlai.js). Authenticates as a Google
// Cloud service account (GOOGLE_SERVICE_ACCOUNT_JSON) via a self-signed JWT,
// exchanged for a short-lived OAuth access token — no npm googleapis package,
// since Cloudflare Pages Functions run on the Workers runtime (Web Crypto only).
//
// The service account must be shared on the target Drive folder as an Editor
// (done once, by hand, when the folder is set up) — this file only ever acts
// within folders it has explicitly been given access to.
//
// Google service accounts have no storage quota of their own outside a
// Workspace "Shared Drive" (not available on a personal Gmail account), so a
// service account can't CREATE new files in a normal folder — attempting to
// returns "403 storageQuotaExceeded". The workaround (and what this file
// does) is to update the CONTENT of one pre-existing file — created once by
// the real Drive owner and shared with the service account — since updating
// an existing file's content doesn't allocate new storage against the
// updater. See GOOGLE_DRIVE_CONTROLAI_FILE_ID in .dev.vars.example.

function base64url(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// The JSON key's private_key field is PEM (PKCS8); Web Crypto needs the raw DER.
function pemToDer(pem) {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function signJwtRS256(claims, privateKeyPem) {
  const signingInput = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(JSON.stringify(claims))}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64url(signature)}`;
}

export function driveConfigured(env) {
  return !!(env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();
}

// Exchanges the service account key for a ~1hr Drive-scoped access token.
// Returns null (and logs) on any failure — callers treat that as "not sent".
async function getDriveAccessToken(env) {
  const raw = (env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;

  let creds;
  try {
    creds = JSON.parse(raw);
  } catch (e) {
    console.error('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON:', e.message);
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  let jwt;
  try {
    jwt = await signJwtRS256({
      iss:   creds.client_email,
      scope: 'https://www.googleapis.com/auth/drive',
      aud:   'https://oauth2.googleapis.com/token',
      iat:   now,
      exp:   now + 3600,
    }, creds.private_key);
  } catch (e) {
    console.error('Drive JWT signing failed (check GOOGLE_SERVICE_ACCOUNT_JSON.private_key):', e?.message || e);
    return null;
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  if (!res.ok) {
    console.error('Drive token exchange failed:', res.status, await res.text());
    return null;
  }
  const data = await res.json();
  return data.access_token || null;
}

// Simple (non-multipart) media upload — overwrites the given file's content
// in place. No metadata/rename involved, so no multipart body needed.
async function updateFileContent(accessToken, fileId, csvContent) {
  const res = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'text/csv; charset=UTF-8',
    },
    body: csvContent,
  });
  if (!res.ok) {
    console.error('Drive file update failed:', res.status, await res.text());
    return null;
  }
  return res.json();
}

// Overwrites the pre-existing target file's content with a fresh CSV — see
// the storage-quota note above for why this updates rather than creates.
export async function writeCsvToDriveFile(env, fileId, csvContent) {
  // Any unexpected throw here (a bad key, a network error, a malformed
  // response) must still come back as a normal error result — an uncaught
  // exception in a Pages Function surfaces to the caller as a bare 502 with
  // no body, which is useless for diagnosing a misconfigured credential.
  try {
    const accessToken = await getDriveAccessToken(env);
    if (!accessToken) return { ok: false, error: 'Drive not configured or authentication failed — see Function logs' };

    const updated = await updateFileContent(accessToken, fileId, csvContent);
    if (!updated) return { ok: false, error: 'Drive file update failed' };
    return { ok: true, fileId: updated.id };
  } catch (e) {
    console.error('Drive export threw:', e?.message || e);
    return { ok: false, error: `Drive export threw: ${e?.message || e}` };
  }
}
