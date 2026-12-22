// HTTP routes for sign-in, profiles, friends and the archive. Everything is JSON except the OAuth redirects.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ArchivePage, Dashboard, FriendEntry, Profile, SessionInfo } from '@hex/shared';
import type { ServerConfig } from '../config';
import { SESSION_COOKIE, clearCookie, finishGoogle, oauthCookieName, parseCookies, setCookie, startGoogle } from './auth';
import { type AccountsDb, type UserRow, cleanDisplayName } from './db';

/** Counts of live sockets per signed-in user. */
export class Presence {
  private readonly n = new Map<string, number>();
  add(id: string): void {
    this.n.set(id, (this.n.get(id) ?? 0) + 1);
  }
  remove(id: string): void {
    const c = (this.n.get(id) ?? 0) - 1;
    if (c <= 0) this.n.delete(id);
    else this.n.set(id, c);
  }
  has = (id: string): boolean => this.n.has(id);
}

/** Fixed-window counter per key; enough to blunt guessing and hammering. */
export class RateLimiter {
  private readonly hits = new Map<string, { n: number; reset: number }>();
  constructor(private readonly max: number, private readonly windowMs: number) {}
  allow(key: string, now = Date.now()): boolean {
    const h = this.hits.get(key);
    if (!h || h.reset <= now) {
      this.hits.set(key, { n: 1, reset: now + this.windowMs });
      if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
      return true;
    }
    return ++h.n <= this.max;
  }
}

const allowedOrigins = (c: ServerConfig): string[] => (Array.isArray(c.corsOrigin) ? c.corsOrigin : [c.corsOrigin]);

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface ApiDeps {
  db: AccountsDb;
  config: ServerConfig;
  presence: Presence;
  fetchImpl?: typeof fetch;
}

export function createApi({ db, config, presence, fetchImpl }: ApiDeps): (req: IncomingMessage, res: ServerResponse) => Promise<boolean> {
  const origins = allowedOrigins(config);
  const authLimit = new RateLimiter(30, 60_000);
  const writeLimit = new RateLimiter(60, 60_000);
  const redirectUri = `${config.publicUrl}/auth/google/callback`;

  const json = (res: ServerResponse, status: number, body: unknown, extra: Record<string, string | string[]> = {}): void => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra });
    res.end(JSON.stringify(body));
  };

  async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'Expected JSON');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > 8192) throw new HttpError(413, 'Request too large');
      chunks.push(c as Buffer);
    }
    try {
      const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      if (typeof v === 'object' && v !== null && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      /* fall through */
    }
    throw new HttpError(400, 'Invalid JSON');
  }

  const sessionCookie = (token: string, expiresAt: number): string =>
    setCookie(SESSION_COOKIE, token, { maxAgeSec: Math.floor((expiresAt - Date.now()) / 1000), secure: config.secureCookies });

  const userFor = (req: IncomingMessage): Promise<UserRow | null> => db.userForSession(parseCookies(req.headers.cookie)[SESSION_COOKIE]);

  function pub(u: UserRow) {
    return db.toPublic(u, presence.has(u.id));
  }

  async function summaryOf(userId: string) {
    const [stats, ratingHistory, games] = await Promise.all([db.statsFor(userId), db.ratingHistory(userId), db.gamesFor(userId, { limit: 10 })]);
    return { stats, ratingHistory, recent: games.games };
  }

  return async function handle(req, res): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    if (!path.startsWith('/auth/') && !path.startsWith('/api/')) return false;

    // CORS: credentials are only ever granted to the configured front-end origin(s).
    const origin = req.headers.origin;
    const originOk = origin !== undefined && origins.includes(origin);
    if (originOk) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('access-control-allow-credentials', 'true');
      res.setHeader('vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      if (originOk) res.setHeader('access-control-allow-methods', 'GET, POST, PATCH, DELETE, OPTIONS').setHeader('access-control-allow-headers', 'content-type').setHeader('access-control-max-age', '600');
      res.writeHead(originOk ? 204 : 403).end();
      return true;
    }
    const method = req.method ?? 'GET';
    // State-changing requests from a browser must come from our own front end.
    if (method !== 'GET' && origin !== undefined && !originOk) {
      json(res, 403, { error: 'Forbidden origin' });
      return true;
    }
    const ip = req.socket.remoteAddress ?? 'unknown';

    try {
      // ---------------------------------------------------------- sign-in
      if (path === '/auth/google' && method === 'GET') {
        if (!authLimit.allow(ip)) throw new HttpError(429, 'Too many attempts');
        if (!config.google) throw new HttpError(501, 'Google sign-in is not configured on this server');
        const start = startGoogle(config.google, redirectUri);
        res.writeHead(302, { location: start.url, 'set-cookie': setCookie(oauthCookieName, start.cookie, { maxAgeSec: 600, secure: config.secureCookies }) });
        res.end();
        return true;
      }
      if (path === '/auth/google/callback' && method === 'GET') {
        if (!authLimit.allow(ip)) throw new HttpError(429, 'Too many attempts');
        if (!config.google) throw new HttpError(501, 'Google sign-in is not configured on this server');
        const back = (q: string): void => {
          res.writeHead(302, { location: `${config.clientUrl}/${q}`, 'set-cookie': clearCookie(oauthCookieName, config.secureCookies) });
          res.end();
        };
        try {
          const g = await finishGoogle(config.google, redirectUri, url.searchParams, parseCookies(req.headers.cookie)[oauthCookieName], fetchImpl);
          const user = await db.upsertUser(`google:${g.sub}`, { email: g.email, name: g.name, avatarUrl: g.picture });
          const s = await db.createSession(user.id);
          res.writeHead(302, { location: `${config.clientUrl}/#/dashboard`, 'set-cookie': [sessionCookie(s.token, s.expiresAt), clearCookie(oauthCookieName, config.secureCookies)] });
          res.end();
        } catch (e) {
          back(`?authError=${encodeURIComponent(e instanceof Error ? e.message : 'Sign-in failed')}#/`);
        }
        return true;
      }
      if (path === '/auth/dev' && method === 'POST') {
        if (!config.devLogin) throw new HttpError(404, 'Not found');
        if (!authLimit.allow(ip)) throw new HttpError(429, 'Too many attempts');
        const body = await readJson(req);
        const name = cleanDisplayName(body.name);
        if (!name) throw new HttpError(400, 'Pick a name of 2-24 characters');
        const user = await db.upsertUser(`dev:${name.toLowerCase()}`, { email: `${name.toLowerCase().replace(/\s+/g, '.')}@dev.local`, name });
        const s = await db.createSession(user.id);
        json(res, 200, { user: db.toSelf(user) }, { 'set-cookie': sessionCookie(s.token, s.expiresAt) });
        return true;
      }
      if (path === '/auth/logout' && method === 'POST') {
        const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
        if (token) await db.deleteSession(token);
        json(res, 200, { ok: true }, { 'set-cookie': clearCookie(SESSION_COOKIE, config.secureCookies) });
        return true;
      }

      // -------------------------------------------------------------- API
      if (path === '/api/session' && method === 'GET') {
        const u = await userFor(req);
        const info: SessionInfo = { user: u ? db.toSelf(u) : null, providers: { google: Boolean(config.google), dev: config.devLogin } };
        json(res, 200, info);
        return true;
      }

      const me = await userFor(req);
      if (!me) throw new HttpError(401, 'Sign in required');
      if (method !== 'GET' && !writeLimit.allow(me.id)) throw new HttpError(429, 'Slow down a little');

      if (path === '/api/me/dashboard' && method === 'GET') {
        const [friends, summary] = await Promise.all([db.listFriends(me.id, presence.has), summaryOf(me.id)]);
        const body: Dashboard = {
          user: db.toSelf(me),
          ...summary,
          friends: { friends: friends.filter((f) => f.status === 'friend').length, incoming: friends.filter((f) => f.status === 'incoming').length, onlineNow: friends.filter((f) => f.status === 'friend' && f.user.online).map((f) => f.user) },
        };
        json(res, 200, body);
        return true;
      }
      if (path === '/api/me' && method === 'PATCH') {
        const body = await readJson(req);
        if (!(await db.setDisplayName(me.id, body.displayName as string))) throw new HttpError(400, 'Name must be 2-24 characters');
        json(res, 200, { user: db.toSelf((await db.userById(me.id))!) });
        return true;
      }
      if (path === '/api/me' && method === 'DELETE') {
        await db.deleteUser(me.id);
        json(res, 200, { ok: true }, { 'set-cookie': clearCookie(SESSION_COOKIE, config.secureCookies) });
        return true;
      }
      if (path === '/api/me/games' && method === 'GET') {
        const q = url.searchParams;
        const page: ArchivePage = await db.gamesFor(me.id, { limit: Number(q.get('limit') ?? 20), offset: Number(q.get('offset') ?? 0), mode: q.get('mode') ?? undefined, result: q.get('result') ?? undefined });
        json(res, 200, page);
        return true;
      }
      let m = /^\/api\/games\/([0-9a-f-]{36})$/.exec(path);
      if (m && method === 'GET') {
        const g = await db.archivedGame(m[1], me.id);
        if (!g) throw new HttpError(404, 'Game not found');
        json(res, 200, g);
        return true;
      }

      if (path === '/api/friends' && method === 'GET') {
        const list: FriendEntry[] = await db.listFriends(me.id, presence.has);
        json(res, 200, list);
        return true;
      }
      if (path === '/api/friends' && method === 'POST') {
        const body = await readJson(req);
        const target = typeof body.code === 'string' ? await db.userByFriendCode(body.code) : typeof body.userId === 'string' ? await db.userById(body.userId) : null;
        if (!target) throw new HttpError(404, 'No player has that friend code');
        const r = await db.requestFriend(me.id, target.id);
        if (!r.ok) throw new HttpError(409, r.error);
        json(res, 200, { status: r.status, user: pub(target) });
        return true;
      }
      m = /^\/api\/friends\/([0-9a-f-]{36})\/(accept|decline)$/.exec(path);
      if (m && method === 'POST') {
        if (!(await db.respondToFriend(me.id, m[1], m[2] === 'accept'))) throw new HttpError(404, 'No such request');
        json(res, 200, { ok: true });
        return true;
      }
      m = /^\/api\/friends\/([0-9a-f-]{36})$/.exec(path);
      if (m && method === 'DELETE') {
        if (!(await db.removeFriend(me.id, m[1]))) throw new HttpError(404, 'Not a friend');
        json(res, 200, { ok: true });
        return true;
      }

      m = /^\/api\/users\/([0-9a-f-]{36})$/.exec(path);
      if (m && method === 'GET') {
        const u = await db.userById(m[1]);
        if (!u) throw new HttpError(404, 'No such player');
        const [summary, relation] = await Promise.all([summaryOf(u.id), u.id === me.id ? ('self' as const) : db.friendStatus(me.id, u.id)]);
        const profile: Profile = { user: pub(u), ...summary, relation };
        json(res, 200, profile);
        return true;
      }

      throw new HttpError(404, 'Not found');
    } catch (e) {
      if (e instanceof HttpError) json(res, e.status, { error: e.message });
      else {
        console.error('[api]', e);
        json(res, 500, { error: 'Internal error' });
      }
      return true;
    }
  };
}
