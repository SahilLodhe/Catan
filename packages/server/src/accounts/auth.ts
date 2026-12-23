// Cookies and Google sign-in (OpenID Connect authorization-code flow with PKCE).
import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { GoogleConfig } from '../config';

export const SESSION_COOKIE = 'hex_session';
const OAUTH_COOKIE = 'hex_oauth';

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k && !(k in out)) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export interface CookieOpts {
  maxAgeSec?: number;
  secure: boolean;
}

export function setCookie(name: string, value: string, o: CookieOpts): string {
  const attrs = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', o.secure ? 'SameSite=None' : 'SameSite=Lax'];
  if (o.maxAgeSec !== undefined) attrs.push(`Max-Age=${o.maxAgeSec}`);
  if (o.secure) attrs.push('Secure');
  return attrs.join('; ');
}

export const clearCookie = (name: string, secure: boolean): string => setCookie(name, '', { maxAgeSec: 0, secure });

const b64url = (b: Buffer): string => b.toString('base64url');

export interface OAuthStart {
  url: string;
  /** Value for the short-lived `hex_oauth` cookie: `state.nonce.verifier`. */
  cookie: string;
}

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

export const oauthCookieName = OAUTH_COOKIE;

export function startGoogle(g: GoogleConfig, redirectUri: string): OAuthStart {
  const state = b64url(randomBytes(16));
  const nonce = b64url(randomBytes(16));
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({
    client_id: g.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return { url: `${GOOGLE_AUTH}?${q}`, cookie: `${state}.${nonce}.${verifier}` };
}

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string;
  picture: string | null;
}

/**
 * Finishes the flow: checks `state` against the cookie, swaps the code for tokens, and verifies the ID
 * token's signature, issuer, audience, expiry and nonce. Throws with a short reason on any failure.
 */
export async function finishGoogle(
  g: GoogleConfig,
  redirectUri: string,
  query: URLSearchParams,
  cookie: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<GoogleProfile> {
  if (query.get('error')) throw new Error('Google sign-in was cancelled');
  const [state, nonce, verifier] = (cookie ?? '').split('.');
  const code = query.get('code');
  if (!state || !nonce || !verifier || !code || query.get('state') !== state) throw new Error('Sign-in session expired, please try again');

  const res = await fetchImpl(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: g.clientId, client_secret: g.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier }),
  });
  if (!res.ok) throw new Error('Google rejected the sign-in');
  const { id_token: idToken } = (await res.json()) as { id_token?: string };
  if (!idToken) throw new Error('Google did not return an identity');

  const { payload } = await jwtVerify(idToken, GOOGLE_JWKS, { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: g.clientId });
  if (payload.nonce !== nonce) throw new Error('Sign-in could not be verified');
  if (payload.email_verified !== true || typeof payload.email !== 'string' || typeof payload.sub !== 'string') throw new Error('Your Google email is not verified');
  return { sub: payload.sub, email: payload.email, name: typeof payload.name === 'string' ? payload.name : payload.email.split('@')[0], picture: typeof payload.picture === 'string' ? payload.picture : null };
}
