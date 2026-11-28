import { verifyLiffIdToken } from '../auth/lineLogin.js';
import type { LineDeps } from '../line/dispatcher.js';
import { listCategories } from '../reports/categories.js';
import { MAX_SYMPTOM } from '../reports/parseText.js';
import { submitReport } from '../reports/submit.js';
import { isUuid } from './admin/context.js';

export interface LiffOptions {
  getDeps: () => LineDeps;
  // LINE Login channel the LIFF app belongs to (the ID token's audience).
  channelId: string;
  baseUrl: string;
  fetchFn?: typeof fetch;
  // Keeps the first card push running after the answer is sent (Vercel waitUntil).
  defer: (p: Promise<unknown>) => void;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const NOT_LINE = () => json({ error: 'กรุณาเปิดฟอร์มจากเมนูใน LINE' }, 401);
const PENDING_TEXT = 'บัญชีของคุณอยู่ระหว่างรอการอนุมัติจากเจ้าหน้าที่ จึงยังไม่สามารถแจ้งปัญหาได้';
const SUSPENDED_TEXT = 'บัญชีวิทยากรของคุณถูกระงับ กรุณาติดต่อเจ้าหน้าที่';
const NO_CLASS_TODAY = 'แจ้งได้เฉพาะในวันที่มีคาบสอนของคุณ';

// The two endpoints behind the LIFF report form. The caller is identified only by
// the LIFF ID token, verified with LINE on every request.
export function createLiffHandlers(o: LiffOptions) {
  const fetchFn = o.fetchFn ?? fetch;
  const origin = new URL(o.baseUrl).origin;
  const clock = (deps: LineDeps) => (deps.now ? deps.now() : new Date());

  async function caller(req: Request): Promise<string | null> {
    const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('authorization') ?? '');
    if (!m) return null;
    try {
      return (await verifyLiffIdToken(o.channelId, m[1], fetchFn)).lineUserId;
    } catch {
      return null;
    }
  }

  async function context(req: Request): Promise<Response> {
    const userId = await caller(req);
    if (!userId) return NOT_LINE();
    const deps = o.getDeps();
    const categories = (await listCategories(deps.db, { activeOnly: true })).map(({ code, label }) => ({ code, label }));
    const pres = (await deps.db.query(`select id, status from external_presenters where line_user_id = $1`, [userId])).rows[0];

    if (!pres) {
      const rooms = (
        await deps.db.query(`select id, building || '-' || room_no as code from rooms order by building, room_no`)
      ).rows.map((r) => ({ id: String(r.id), code: r.code }));
      return json({ mode: 'internal', rooms, suggestedRoomId: null, categories });
    }
    if (pres.status !== 'APPROVED') {
      return json({ mode: 'blocked', message: pres.status === 'SUSPENDED' ? SUSPENDED_TEXT : PENDING_TEXT });
    }

    // Today's classes of this presenter (Bangkok date), nearest to now first.
    const now = clock(deps);
    const classes = (
      await deps.db.query(
        `select r.id, r.building || '-' || r.room_no as code, s.start_at
           from sessions s join rooms r on r.id = s.room_id
          where s.external_presenter_id = $1
            and (s.start_at at time zone 'Asia/Bangkok')::date = ($2::timestamptz at time zone 'Asia/Bangkok')::date
          order by abs(extract(epoch from s.start_at - $2::timestamptz))`,
        [pres.id, now],
      )
    ).rows;
    if (classes.length === 0) return json({ mode: 'blocked', message: NO_CLASS_TODAY });
    const seen = new Set<string>();
    const rooms = classes
      .filter((c) => !seen.has(String(c.id)) && seen.add(String(c.id)))
      .map((c) => ({ id: String(c.id), code: c.code }))
      .sort((a, b) => a.code.localeCompare(b.code));
    return json({ mode: 'presenter', rooms, suggestedRoomId: classes[0] ? String(classes[0].id) : null, categories });
  }

  async function report(req: Request): Promise<Response> {
    if (req.headers.get('origin') !== origin) return json({ error: 'คำขอไม่ถูกต้อง' }, 403);
    const userId = await caller(req);
    if (!userId) return NOT_LINE();
    let b: { roomId?: unknown; category?: unknown; description?: unknown; urgent?: unknown };
    try {
      b = await req.json();
    } catch {
      return json({ error: 'ข้อมูลไม่ถูกต้อง' }, 400);
    }
    const deps = o.getDeps();
    if (!isUuid(b.roomId)) return json({ error: 'กรุณาเลือกห้อง' }, 400);
    const room = (await deps.db.query(`select building || '-' || room_no as code from rooms where id = $1`, [b.roomId])).rows[0];
    if (!room) return json({ error: 'ไม่พบห้องที่เลือก' }, 400);
    const categories = await listCategories(deps.db, { activeOnly: true });
    if (typeof b.category !== 'string' || !categories.some((c) => c.code === b.category)) {
      return json({ error: 'กรุณาเลือกหมวดปัญหา' }, 400);
    }
    const description = typeof b.description === 'string' ? b.description.trim() : '';
    if (!description) return json({ error: 'กรุณาพิมพ์อาการ' }, 400);
    if (description.length > MAX_SYMPTOM) return json({ error: `อาการยาวเกิน ${MAX_SYMPTOM} ตัวอักษร` }, 400);

    const outcome = await submitReport(
      deps,
      {
        reporterLineId: userId,
        roomId: b.roomId,
        category: b.category,
        description,
        urgency: b.urgent === true ? 'urgent' : 'normal',
      },
      room.code,
    );
    o.defer(outcome.followUp());
    return json({ kind: outcome.kind, message: outcome.message });
  }

  return { context, report };
}
