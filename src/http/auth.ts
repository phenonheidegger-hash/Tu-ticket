import type { Pool } from 'pg';
import { consumeLinkCode, type LinkResult } from '../auth/linkCodes.js';
import { cookieValue } from '../auth/currentUser.js';
import {
  buildAuthorizeUrl,
  exchangeCode,
  pkcePair,
  randomToken,
  verifyIdToken,
  type LoginConfig,
} from '../auth/lineLogin.js';
import {
  OAUTH_COOKIE,
  OAUTH_MINUTES,
  readToken,
  SESSION_COOKIE,
  SESSION_HOURS,
  signSession,
  signToken,
} from '../auth/session.js';
import { htmlPage } from './html.js';

export interface AuthOptions {
  getDb: () => Pool;
  sessionSecret: string;
  baseUrl: string;
  login: LoginConfig;
  fetchFn?: typeof fetch;
  now?: () => Date;
}

const cookie = (name: string, value: string, maxAge: number) =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

const LINK_PAGES: Record<LinkResult, { status: number; title: string; message: string }> = {
  LINKED: {
    status: 200,
    title: 'ผูกบัญชีเรียบร้อยแล้ว',
    message: 'บัญชี LINE ของคุณผูกกับระบบแล้ว ถ้ายังไม่ได้เพิ่มเพื่อน LINE OA ของคณะ กรุณาเพิ่มเพื่อนเพื่อรับงาน',
  },
  USED: { status: 400, title: 'ลิงก์นี้ถูกใช้แล้ว', message: 'กรุณาขอลิงก์ใหม่จากผู้ดูแลระบบ' },
  EXPIRED: { status: 400, title: 'ลิงก์หมดอายุแล้ว', message: 'ลิงก์ผูกบัญชีใช้ได้ 7 วัน กรุณาขอลิงก์ใหม่จากผู้ดูแลระบบ' },
  UNKNOWN: { status: 400, title: 'ลิงก์ไม่ถูกต้อง', message: 'กรุณาตรวจลิงก์อีกครั้ง หรือขอลิงก์ใหม่จากผู้ดูแลระบบ' },
  LINE_ID_TAKEN: {
    status: 400,
    title: 'บัญชี LINE นี้ผูกกับผู้ใช้คนอื่นแล้ว',
    message: 'ถ้าเป็นความผิดพลาด กรุณาติดต่อผู้ดูแลระบบ',
  },
  // A presenter gets no admin session: they report from the LINE OA menu.
  PRESENTER_LINKED: {
    status: 200,
    title: 'ผูกบัญชีวิทยากรเรียบร้อยแล้ว',
    message: 'แจ้งปัญหาห้องได้จากเมนู "แจ้งปัญหาห้อง" ใน LINE OA ของคณะ ในวันที่มีคาบของคุณ',
  },
};

// LINE Login (web, authorization code + PKCE), account linking, and logout.
export function createAuthHandlers(opts: AuthOptions) {
  const fetchFn = opts.fetchFn ?? fetch;
  const clock = () => (opts.now ? opts.now() : new Date());
  const origin = new URL(opts.baseUrl).origin;

  async function start(linkCode?: string): Promise<Response> {
    const state = randomToken();
    const nonce = randomToken();
    const { verifier, challenge } = pkcePair();
    const oauth = await signToken(
      { state, nonce, verifier, ...(linkCode ? { linkCode } : {}) },
      opts.sessionSecret,
      clock(),
      OAUTH_MINUTES * 60,
    );
    const headers = new Headers({ location: buildAuthorizeUrl(opts.login, state, nonce, challenge) });
    headers.append('set-cookie', cookie(OAUTH_COOKIE, oauth, OAUTH_MINUTES * 60));
    return new Response(null, { status: 302, headers });
  }

  async function callback(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const clearOauth = new Headers();
    clearOauth.append('set-cookie', cookie(OAUTH_COOKIE, '', 0));

    if (url.searchParams.get('error')) {
      return htmlPage('ยกเลิกการเข้าสู่ระบบ', 'คุณยกเลิกหรือไม่อนุญาตการเข้าสู่ระบบด้วย LINE', 400, clearOauth);
    }
    const raw = cookieValue(req, OAUTH_COOKIE);
    const oauth = raw ? await readToken(raw, opts.sessionSecret, clock()) : null;
    const state = url.searchParams.get('state');
    const code = url.searchParams.get('code');
    if (!oauth || !code || typeof oauth.state !== 'string' || oauth.state !== state) {
      return htmlPage('เข้าสู่ระบบไม่สำเร็จ', 'การเข้าสู่ระบบหมดเวลาหรือไม่ถูกต้อง กรุณาลองใหม่', 400, clearOauth);
    }

    let lineUserId: string;
    try {
      const { idToken } = await exchangeCode(opts.login, code, String(oauth.verifier), fetchFn);
      ({ lineUserId } = await verifyIdToken(opts.login, idToken, String(oauth.nonce), fetchFn));
    } catch {
      return htmlPage('เข้าสู่ระบบไม่สำเร็จ', 'ติดต่อ LINE ไม่สำเร็จ กรุณาลองใหม่', 502, clearOauth);
    }

    const db = opts.getDb();
    if (typeof oauth.linkCode === 'string') {
      const result = await consumeLinkCode(db, oauth.linkCode, lineUserId, clock());
      const page = LINK_PAGES[result];
      return htmlPage(page.title, page.message, page.status, clearOauth);
    }

    const staff = (
      await db.query(`select id, role from staff where line_user_id = $1 and status = 'ACTIVE'`, [lineUserId])
    ).rows[0];
    if (!staff) {
      return htmlPage(
        'บัญชีนี้ยังไม่ได้ผูกกับระบบ',
        'กรุณาขอลิงก์ผูกบัญชีจากผู้ดูแลระบบ แล้วเปิดลิงก์นั้นก่อนเข้าสู่ระบบ',
        403,
        clearOauth,
      );
    }

    const session = await signSession(String(staff.id), opts.sessionSecret, clock());
    const headers = new Headers({ location: `${opts.baseUrl}${staff.role === 'staff' ? '/admin/me' : '/admin'}` });
    headers.append('set-cookie', cookie(SESSION_COOKIE, session, SESSION_HOURS * 3600));
    headers.append('set-cookie', cookie(OAUTH_COOKIE, '', 0));
    return new Response(null, { status: 302, headers });
  }

  async function logout(req: Request): Promise<Response> {
    if (req.headers.get('origin') !== origin) return new Response('bad origin', { status: 403 });
    const headers = new Headers({ location: `${opts.baseUrl}/` });
    headers.append('set-cookie', cookie(SESSION_COOKIE, '', 0));
    return new Response(null, { status: 303, headers });
  }

  return {
    login: (_req: Request) => start(),
    link: (_req: Request, code: string) => start(code),
    callback,
    logout,
  };
}
