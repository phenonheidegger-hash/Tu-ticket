# รอบ 1: Vercel + Cloudflare cron + LINE Login + เว็บแอดมิน Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ย้ายระบบ ticket ห้องเรียนจาก Fastify + pg-boss ไปเป็น Next.js บน Vercel ที่มี Cloudflare cron เป็นนาฬิกา พร้อม LINE Login, การผูกบัญชี, เว็บแอดมินที่มีปฏิทิน และสรุปเช้า

**Architecture:** ตรรกะใน `src/` ที่ไม่ผูกกับ HTTP ใช้ต่อเป็นไลบรารี ชั้น HTTP ใหม่อยู่ใน `src/http/` เป็นฟังก์ชันแบบ `(req: Request) => Promise<Response>` ที่รับ deps จากภายนอกเพื่อให้เทสต์ได้โดยไม่ต้องรัน Next ไฟล์ใน `app/` เป็นเพียงตัวเชื่อม timer ทั้งหมดคำนวณจากเวลาใน Neon และถูกขับด้วย `POST /api/cron/tick` ที่ Cloudflare Worker เรียกทุกนาที

**Tech Stack:** Next.js (App Router, Node runtime), TypeScript, PostgreSQL (Neon) ผ่าน `pg`, `jose` (session JWT), `@vercel/functions` (`waitUntil`), FullCalendar (`@fullcalendar/react`, `daygrid`, `timegrid`, `interaction` — ส่วน MIT), Cloudflare Workers (`wrangler`), Vitest + embedded-postgres

**Spec:** [docs/superpowers/specs/2026-11-28-vercel-line-login-admin-design.md](../specs/2026-11-28-vercel-line-login-admin-design.md) (อนุมัติแล้ว) — ต่อจาก [สเปคหลัก ฉบับ 2](../specs/2026-11-28-classroom-incident-design.md)

## Global Constraints

- timeout ไม่ตอบรับ = 5 นาที (`timeoutMinutes()` ใน `src/settings.ts`); ทำงานจริงที่ 5–6 นาทีเพราะ cron ทุก 1 นาที
- cron ทำงานเฉพาะ 07:00–21:00 น. เวลาไทย: ใน Worker คือ `* 0-13 * * *` (UTC)
- สรุปเช้า: ส่งตั้งแต่ tick แรกที่เวลาไทย ≥ 07:00, คนละ 1 ข้อความต่อวัน เฉพาะคนที่มีเวรและมีคาบในโซนระหว่างเวร, กันซ้ำด้วย `daily_summaries_sent`
- ข้อความที่ตอบสิ่งที่ผู้ใช้เพิ่งทำ ใช้ **reply** (replyToken); push ใช้เฉพาะ การ์ดงาน, แจ้งผู้ประสานงาน, สรุปเช้า
- เข้าเว็บแอดมินได้เฉพาะ `status = 'ACTIVE'` และ role `admin` | `shift_supervisor` | `coordinator`; role `staff` เข้าได้เฉพาะ `/admin/me` (KPI ของฉัน) และปฏิทินที่เห็นเฉพาะเวรของตน
- session: cookie `tl_session`, JWT HS256 ลงนามด้วย `SESSION_SECRET`, `httpOnly`, `Secure`, `SameSite=Lax`, อายุ 8 ชั่วโมง, ตรวจ role จากฐานข้อมูลทุกคำขอ
- POST/DELETE ทุกเส้นทางของแอดมินตรวจ header `Origin` ต้องเท่ากับ `APP_BASE_URL`
- ลิงก์ผูกบัญชี: ใช้ได้ครั้งเดียว หมดอายุ 7 วัน
- `/api/cron/tick` เทียบ header `x-cron-secret` กับ `CRON_SECRET` แบบ constant-time; ไม่ตรง → 404
- ไม่บันทึก `id_token` หรือ access token ของ LINE ลงฐานข้อมูล
- ทุกการแก้ไขจากหน้าแอดมินเขียน `admin_audit` (append-only)
- env: `DATABASE_URL` (Neon pooled), `LINE_CHANNEL_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN`, `LINE_LOGIN_CHANNEL_ID`, `LINE_LOGIN_CHANNEL_SECRET`, `SESSION_SECRET`, `CRON_SECRET`, `FEED_SECRET`, `APP_BASE_URL`
- ข้อความบนหน้าเว็บเป็นภาษาไทยทั้งหมด และใช้ skill `tu-law-brand-guideline` ตอนทำหน้าตา
- เทสต์เดิมที่ยังเกี่ยวข้องต้องผ่านต่อ; พฤติกรรมสถานะ การส่งต่อ และ KPI ห้ามเปลี่ยน
- ข้อกำหนดจากเอกสาร LINE อยู่ในสเปคข้อ 17: กัน event ซ้ำด้วย `webhookEventId`, push ทุกครั้งมี `X-Line-Retry-Key`, ไม่ push ถ้าไม่มี `line_user_id` หรือถูกบล็อก, รับมือ webhook ที่ไม่มี `userId`, เก็บ `line_api_log` 90 วัน, LINE Login ใช้ PKCE + `bot_prompt=aggressive` + `ui_locales=th`

## Review Focus

1. **cron ยิงซ้อนกันในนาทีเดียว** (Cloudflare ส่งซ้ำหรือ tick ก่อนหน้ายังไม่จบ): ไม่มีการ push ซ้ำ, timeout ซ้ำ หรือสรุปเช้าซ้ำ (Task 3)
2. **LINE Login ด้วยบัญชีที่ยังไม่ผูก, role `staff`, หรือถูกระงับระหว่างที่ session ยังไม่หมดอายุ**: เข้าหน้าแอดมินไม่ได้ และคำขอถัดไปถูกปฏิเสธทันที (Task 6)
3. **ลิงก์ผูกบัญชีถูกใช้ซ้ำ หมดอายุ หรือ LINE นั้นผูกกับเจ้าหน้าที่อีกคนแล้ว**: ปฏิเสธ และไม่เขียนทับข้อมูลเดิม (Task 1, Task 6)
4. **event หนึ่งใน webhook ล้มเหลวหลังตอบ 200 แล้ว หรือ LINE ส่ง event เดิมซ้ำ (redelivery)**: event อื่นในชุดเดียวกันยังถูกประมวลผล, ความผิดพลาดถูก log, และ event ที่ `webhookEventId` ซ้ำไม่สร้าง ticket หรือกดรับซ้ำ (Task 4)
5. **สรุปเช้าเมื่อ push ล้มเหลว หรือเจ้าหน้าที่มีเวรแต่ไม่มีคาบ**: ล้มเหลวแล้วลองใหม่ใน tick ถัดไป; ไม่มีคาบแล้วไม่ส่ง; tick ก่อน 07:00 ไม่ส่ง (Task 3)

---

### Task 1: ตารางใหม่, audit log และรหัสผูกบัญชี

**Files:**
- Create: `db/migrations/0002_round1.sql`
- Create: `src/admin/audit.ts`, `src/auth/linkCodes.ts`
- Test: `tests/db/round1Schema.test.ts`, `tests/auth/linkCodes.test.ts`

**Interfaces:**
- Consumes: `Queryable`, `withTx` (มีอยู่)
- Produces:
  - `writeAudit(db: Queryable, a: { actor: string; action: string; target: string; payload?: object }): Promise<void>`
  - `createLinkCode(db: Queryable, staffId: string, now: Date): Promise<string>` — รหัสสุ่ม 24 ไบต์ base64url, หมดอายุ `now + 7 วัน`
  - `consumeLinkCode(db: Pool, code: string, lineUserId: string, now: Date): Promise<'LINKED' | 'UNKNOWN' | 'EXPIRED' | 'USED' | 'LINE_ID_TAKEN'>`
- migration `0002_round1.sql` ยังเพิ่มสิ่งที่สเปคข้อ 17 ต้องใช้: ตาราง `line_webhook_events (webhook_event_id text primary key, received_at timestamptz)`, ตาราง `line_api_log (id, at, direction 'out'|'in', method, endpoint, status, request_id)`, คอลัมน์ `staff.line_blocked_at timestamptz null`, `assignments.push_retry_key uuid null`; และ `selectCandidates` ตัดคนที่ `line_blocked_at is not null` หรือ `line_user_id is null` ออก (เพิ่มเทสต์ใน `tests/assign/engine.test.ts`)

- [ ] **Step 1: เทสต์ schema** — `admin_audit`, `staff_link_codes`, `daily_summaries_sent` มีอยู่; `update`/`delete` บน `admin_audit` ถูกปฏิเสธด้วยข้อความ `/append-only/`; `daily_summaries_sent` มี primary key `(staff_id, summary_date)`

- [ ] **Step 2: เทสต์รหัสผูกบัญชี (Review Focus 3)**

```ts
const code = await createLinkCode(pool, staffA, t0);
expect(await consumeLinkCode(pool, code, 'U_new', t0)).toBe('LINKED');
expect((await pool.query('select line_user_id from staff where id=$1', [staffA])).rows[0].line_user_id).toBe('U_new');
expect(await consumeLinkCode(pool, code, 'U_new', t0)).toBe('USED');
expect(await consumeLinkCode(pool, await createLinkCode(pool, staffB, t0), 'U_new', t0)).toBe('LINE_ID_TAKEN'); // staffB ไม่ถูกเขียนทับ
expect(await consumeLinkCode(pool, await createLinkCode(pool, staffB, t0), 'U_b', new Date(t0.getTime() + 8 * 86400_000))).toBe('EXPIRED');
expect(await consumeLinkCode(pool, 'nope', 'U_x', t0)).toBe('UNKNOWN');
```

- [ ] **Step 3: รันให้ fail** — `npx vitest run tests/db/round1Schema.test.ts tests/auth/linkCodes.test.ts` — Expected: FAIL

- [ ] **Step 4: เขียน migration และสองโมดูล** — `admin_audit` ใช้ trigger แบบเดียวกับ `events` (ข้อความ `admin_audit is append-only`); `consumeLinkCode` ทำในทรานแซกชันเดียว ล็อกแถวรหัส (`for update`) ตรวจลำดับ UNKNOWN → USED → EXPIRED → LINE_ID_TAKEN แล้วจึงเขียน `staff.line_user_id` และ `used_at`

- [ ] **Step 5: รันให้ผ่าน** แล้ว `npm test` ทั้งชุด — Expected: PASS ทั้งหมด

- [ ] **Step 6: Commit** — `git commit -m "feat: add audit log, link codes and summary tables"`

---

### Task 2: reply แทน push และเลิกใช้คิว

**Files:**
- Modify: `src/line/notifier.ts`, `src/line/lineNotifier.ts`, `src/line/dispatcher.ts`, `src/jobs/worker.ts`
- Delete: `src/jobs/queue.ts`, `src/jobs/reminder.ts`, `tests/jobs/reminder.test.ts`, `tests/jobs/sweep.test.ts` (ทั้งหมดผูกกับคิว; สรุปเช้าใน Task 3 มาแทน)
- Modify tests: `tests/e2e/flow.test.ts`, `tests/e2e/responses.test.ts`, `tests/line/lineNotifier.test.ts`, `tests/jobs/sweepStuck.test.ts`
- Test: `tests/line/replies.test.ts`

**Interfaces:**
- Produces:
  - `interface Notifier { push(to: string, messages: object[]): Promise<PushResult>; reply(replyToken: string, messages: object[]): Promise<PushResult> }`
  - `PushClient` เพิ่ม `replyMessage(req: { replyToken: string; messages: object[] }): Promise<unknown>`
  - `interface LineDeps { db: Pool; notifier: Notifier; now?: () => Date }` (ไม่มี `queue`)
  - `pushAssignment(deps: LineDeps, assignmentId: string): Promise<void>` — แทน `notifyAndSchedule`; ส่งการ์ด, ถ้ายกระดับเรียก `notifyEscalation`; ไม่ตั้ง timer
  - `processTimeout(deps: LineDeps, job: { ticketId: string; assignmentId: string })` — คงชื่อเดิม เรียก `pushAssignment` แทน
  - `Notifier.push` รับ option `{ retryKey?: string }`; `lineNotifier` ส่งเป็น header `X-Line-Retry-Key`; `409` → `{ ok: true }`; ลองซ้ำเองสูงสุด 2 ครั้งเฉพาะ `500`/timeout ด้วย key เดิม; ทุกคำขอเขียน `line_api_log` (direction `out`, `x-line-request-id`, status)
  - `notifyAssignment` สร้าง `push_retry_key` ให้ assignment ครั้งแรกแล้วใช้ key เดิมทุกครั้งที่ส่งการ์ดใบนั้น; ถ้าเจ้าหน้าที่ไม่มี `line_user_id` หรือ `line_blocked_at` ไม่ว่าง → ไม่เรียก LINE และถือเป็น `PUSH_FAILED_NOT_FRIEND`
  - `createLineHandler` รับ event `follow` (ล้าง `line_blocked_at`), `unfollow` (ตั้ง `line_blocked_at = now`), `unsend` (บันทึกเท่านั้น); event ที่ไม่มี `source.userId` → reply ข้อความขอให้กดยินยอมการเข้าถึงโปรไฟล์ และไม่ทำอย่างอื่น
- กติกา: ทุกข้อความใน `handlePostback` และ `handleText` ที่ตอบผู้กด/ผู้พิมพ์ ส่งผ่าน `reply(event.replyToken, [...])` ครั้งเดียวต่อ event (LINE ใช้ replyToken ได้ครั้งเดียว, สูงสุด 5 ข้อความ) เช่น หลัง ACCEPT ตอบ `[ข้อความ, buildProgressCard(aid)]` ในการเรียกครั้งเดียว; ถ้า event ไม่มี `replyToken` ให้ใช้ `push` แทน

- [ ] **Step 1: เทสต์ reply**

```ts
// หลังรับงาน: ข้อความตอบและการ์ดถึงห้อง/เสร็จ ไปในการ reply เดียว ไม่มี push ถึงผู้กด
await handle(post('UA', `action=ACCEPT&aid=${aid}`, 'RT1'));
expect(replies).toHaveLength(1);
expect(replies[0].token).toBe('RT1');
expect(JSON.stringify(replies[0].messages)).toContain(`action=DONE&aid=${aid}`);
expect(pushed.filter((p) => p.to === 'UA' && p.after === 'accept')).toHaveLength(0);
// ผู้แจ้งได้ reply เมื่อพิมพ์ผิดรูปแบบ
await handle(text('U_student', 'สวัสดี', 'RT2'));
expect(replies.at(-1)!.token).toBe('RT2');
```

- [ ] **Step 1b: เทสต์ข้อกำหนด LINE** — push การ์ดใบเดิมสองครั้ง (ครั้งแรกจำลอง timeout) ใช้ `retryKey` เดียวกัน; `409` ถือว่าสำเร็จ; เจ้าหน้าที่ที่ `line_blocked_at` ไม่ว่าง → ไม่มีการเรียก LINE และ assignment เป็น `DECLINED` พร้อม `PUSH_FAILED_NOT_FRIEND`; event `unfollow` ตั้ง `line_blocked_at`, `follow` ล้างค่า; event ที่ไม่มี `userId` → reply หนึ่งครั้งและไม่สร้าง ticket; คำขอที่ส่งไป LINE ทุกครั้งมีแถวใน `line_api_log`

- [ ] **Step 2: แก้เทสต์เดิม** — ลบ `queue` ออกจาก deps ทุกไฟล์; `flow.test.ts` ไม่ตรวจ `jobs` อีก แต่ตรวจลำดับ events เหมือนเดิม; `responses.test.ts` ตรวจข้อความตอบจาก `replies` แทน `pushed`; `lineNotifier.test.ts` เพิ่มเทสต์ `reply` ผ่าน `replyMessage` (429 → QUOTA)

- [ ] **Step 3: รันให้ fail** — `npx vitest run tests/line tests/e2e` — Expected: FAIL

- [ ] **Step 4: implement** ตามกติกาใน Interfaces และลบ `scheduleTimeout`, `TIMEOUT_JOB`, `startWorker`, `processReminder`, `sweepReminders` และ pg-boss

- [ ] **Step 5: รันให้ผ่าน** แล้ว `npm test` — Expected: PASS ทั้งหมด

- [ ] **Step 6: Commit** — `git commit -m "refactor: reply to user actions and drop the job queue"`

---

### Task 3: tick, timeout ตามความเร่งด่วน และสรุปเช้า

**Files:**
- Create: `src/jobs/tick.ts`, `src/jobs/morningSummary.ts`
- Modify: `src/jobs/worker.ts` (`sweepStuck`)
- Test: `tests/jobs/tick.test.ts`, `tests/jobs/morningSummary.test.ts`

**Interfaces:**
- Consumes: `LineDeps`, `pushAssignment`, `processTimeout` (Task 2)
- Produces:
  - `sweepStuck(deps, now)` — เกณฑ์ "หมดเวลา" เปลี่ยนจาก 6 นาทีตายตัว เป็น `timeoutMinutes(ticket.urgency)` นาทีหลัง event `PUSHED` ล่าสุด
  - `sendMorningSummaries(deps: LineDeps, now: Date): Promise<number>` — คืนจำนวนที่ส่งสำเร็จ
  - `runTick(deps: LineDeps, now: Date): Promise<{ stuck: number; summaries: number }>` — เรียก `sweepStuck` แล้ว `sendMorningSummaries`
  - `MORNING_SUMMARY_HOUR = 7`
- กติกาสรุปเช้า: วันที่และ 07:00 คิดตาม `Asia/Bangkok`; เลือกเจ้าหน้าที่ `ACTIVE` ที่มี `line_user_id` และมีเวรที่ทับวันนี้ และมีคาบในห้องที่ `rooms.zone = shifts.zone` ทับช่วงเวรนั้น; `insert into daily_summaries_sent ... on conflict do nothing returning` ก่อน push; ถ้า push ล้มเหลวให้ลบแถวนั้นเพื่อให้ tick ถัดไปลองใหม่; ข้อความ: บรรทัดแรก `สรุปวันนี้ (<วันที่ไทย>)`, ต่อด้วย `HH:MM–HH:MM <อาคาร> <ห้อง>` ต่อคาบ เรียงตามเวลา, `CHECKLIST = 'ตรวจก่อนเข้าเรียน: ไฟ คอม ไมค์ แอร์'` (export จาก `morningSummary.ts`), และ `<APP_BASE_URL>/admin/calendar`

- [ ] **Step 1: เทสต์สรุปเช้า (Review Focus 5)**

```ts
expect(await sendMorningSummaries(deps, at('06:59'))).toBe(0);                  // ก่อน 07:00
expect(await sendMorningSummaries(deps, at('07:01'))).toBe(1);                  // A มีเวรและมีคาบ
expect(pushedTo('UA')[0]).toContain('LAW 211');
expect(pushedTo('UB')).toHaveLength(0);                                         // B มีเวรแต่ไม่มีคาบในโซน
expect(await sendMorningSummaries(deps, at('07:02'))).toBe(0);                  // ไม่ส่งซ้ำ
failNextPush('UC'); expect(await sendMorningSummaries(deps2, at('07:01'))).toBe(0);
expect(await sendMorningSummaries(deps2, at('07:02'))).toBe(1);                 // ลองใหม่สำเร็จ
```

- [ ] **Step 2: เทสต์ tick ซ้อน (Review Focus 1)** — เรียก `runTick` สองครั้งพร้อมกันด้วย `Promise.all` บนข้อมูลที่มี (ก) assignment ที่ยังไม่ push (ข) assignment ที่หมดเวลา (ค) เจ้าหน้าที่ที่ต้องได้สรุปเช้า → push การ์ดครั้งเดียว, `TIMED_OUT` เกิดครั้งเดียว, สรุปเช้าครั้งเดียว; และเทสต์ว่า ticket `urgent` ใช้ `timeoutMinutes('urgent')`

- [ ] **Step 3: รันให้ fail** — Expected: FAIL

- [ ] **Step 4: implement** — กันการ push การ์ดซ้ำใน `sweepStuck` ด้วย `select ... for update skip locked` บน assignment ภายในทรานแซกชันสั้นที่ตรวจว่ายังไม่มี event `PUSHED`

- [ ] **Step 5: รันให้ผ่าน** แล้ว `npm test` — Expected: PASS ทั้งหมด

- [ ] **Step 6: Commit** — `git commit -m "feat: add cron tick with urgency timeouts and morning summary"`

---

### Task 4: Next.js, webhook และ endpoint ของ cron

**Files:**
- Create: `next.config.ts`, `app/layout.tsx`, `app/page.tsx` (redirect ไป `/admin`)
- Create: `src/http/deps.ts`, `src/http/webhook.ts`, `src/http/cronTick.ts`, `src/http/secrets.ts`
- Create: `app/api/line/webhook/route.ts`, `app/api/cron/tick/route.ts`
- Modify: `package.json` (scripts `dev`, `build`, `start` ของ Next; dependency `next`, `react`, `react-dom`, `@vercel/functions`), `tsconfig.json`
- Test: `tests/http/webhook.test.ts`, `tests/http/cronTick.test.ts`

**Interfaces:**
- Consumes: `verifySignature`, `createLineHandler`, `runTick`
- Produces:
  - `getDeps(): LineDeps & { db: Pool }` — singleton ต่อ instance; `Pool` จาก `DATABASE_URL` ด้วย `max: 3`
  - `safeEqual(a: string, b: string): boolean` ใน `src/http/secrets.ts`
  - `createWebhookHandler(opts: { getDeps: () => LineDeps; channelSecret: string; defer: (p: Promise<unknown>) => void; log?: (e: unknown) => void }): (req: Request) => Promise<Response>`
  - `createCronHandler(opts: { getDeps: () => LineDeps; cronSecret: string; now?: () => Date }): (req: Request) => Promise<Response>` — ตอบ JSON ผลของ `runTick`
- route files: `export const runtime = 'nodejs'`; webhook ส่ง `defer = waitUntil` จาก `@vercel/functions`
- กติกา webhook: อ่าน raw body ด้วย `await req.arrayBuffer()` ก่อนแปลง JSON; ลายเซ็นผิด → 401 ไม่เรียก deps; ถูก → ตอบ 200 ทันที แล้ว `defer` งานที่ประมวลผลทีละ event โดยแต่ละ event อยู่ใน try/catch ของตัวเอง; ก่อนประมวลผลแต่ละ event ให้ `insert into line_webhook_events ... on conflict do nothing returning` ถ้าไม่ได้แถวกลับมาแปลว่าซ้ำ → ข้าม; ทุกคำขอที่รับเขียน `line_api_log` (direction `in`, path, status ที่ตอบ)
- `runTick` (Task 3) ลบแถว `line_api_log` และ `line_webhook_events` ที่เก่ากว่า 90 วันวันละครั้ง (tick แรกหลัง 07:00 เหมือนสรุปเช้า)
- `next.config.ts` ต้องให้ import แบบ `.js` ใน `src/` resolve ไปที่ `.ts` (webpack `resolve.extensionAlias`); ถ้า bundler ที่ใช้ไม่รองรับ ให้ตัดสินใจทางที่เล็กที่สุดและบันทึก ruling

- [ ] **Step 1: เทสต์ webhook (Review Focus 4)**

```ts
const res = await handler(signedRequest(body2Events));
expect(res.status).toBe(200);
await deferred;                                   // งานที่ defer เสร็จแล้ว
expect(handled).toEqual(['first', 'second']);     // event แรก throw แต่ event ที่สองยังถูกประมวลผล
expect(logged).toHaveLength(1);
await handler(signedRequest(sameEventIdAgain)); await deferred;   // redelivery ของ event เดิม
expect(await countTickets()).toBe(1);                              // ไม่สร้าง ticket ซ้ำ
expect((await handler(new Request(url, { method: 'POST', body, headers: { 'x-line-signature': 'bad' } }))).status).toBe(401);
```

- [ ] **Step 2: เทสต์ cron** — ไม่มี header → 404; header ผิด → 404; ถูก → 200 และ body `{ stuck, summaries }` จาก `runTick`

- [ ] **Step 3: รันให้ fail** — Expected: FAIL

- [ ] **Step 4: implement** และไฟล์ route

- [ ] **Step 5: รันให้ผ่าน** แล้ว `npm test` และ `npx next build` — Expected: PASS และ build สำเร็จ

- [ ] **Step 6: Commit** — `git commit -m "feat: add Next.js webhook and cron tick routes"`

---

### Task 5: Cloudflare Worker สำหรับ cron

**Files:**
- Create: `cron-worker/wrangler.toml`, `cron-worker/src/index.ts`
- Test: `tests/cron-worker/index.test.ts`

**Interfaces:**
- Produces: `export default { scheduled(event, env: { TICK_URL: string; CRON_SECRET: string }, ctx) }` ที่เรียก `fetch(env.TICK_URL, { method: 'POST', headers: { 'x-cron-secret': env.CRON_SECRET } })`; ถ้าได้สถานะที่ไม่ใช่ 2xx ให้ `throw` เพื่อให้ Cloudflare บันทึกว่าล้มเหลว
- `wrangler.toml`: `[triggers] crons = ["* 0-13 * * *"]`; `TICK_URL` เป็น var, `CRON_SECRET` เป็น secret (ไม่อยู่ในไฟล์)

- [ ] **Step 1: เทสต์** — เรียก `scheduled` ด้วย `fetch` จำลอง: ส่ง POST ไป `TICK_URL` พร้อม header ถูกต้อง; ตอบ 500 → promise reject
- [ ] **Step 2: รันให้ fail** — Expected: FAIL
- [ ] **Step 3: implement**
- [ ] **Step 4: รันให้ผ่าน** — Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "feat: add Cloudflare cron worker"`

---

### Task 6: LINE Login, session และการผูกบัญชี

**Files:**
- Create: `src/auth/session.ts`, `src/auth/lineLogin.ts`, `src/auth/currentUser.ts`, `src/http/auth.ts`
- Create: `app/auth/line/login/route.ts`, `app/auth/line/callback/route.ts`, `app/auth/logout/route.ts`, `app/link/[code]/route.ts`
- Create: `scripts/seed-admin.ts`; script `seed:admin` ใน `package.json`
- Modify: `src/admin/auth.ts` (ใช้ `AdminRole`, `AdminUser` เดิม)
- Test: `tests/auth/session.test.ts`, `tests/auth/lineLogin.test.ts`, `tests/http/auth.test.ts`

**Interfaces:**
- Consumes: `consumeLinkCode` (Task 1)
- Produces:
  - `signSession(staffId: string, secret: string, now: Date): Promise<string>`; `readSession(token: string, secret: string, now: Date): Promise<{ staffId: string } | null>` (exp 8 ชั่วโมง)
  - `buildAuthorizeUrl(cfg: LoginConfig, state: string, nonce: string, codeChallenge: string): string` — `https://access.line.me/oauth2/v2.1/authorize`, `response_type=code`, `scope=openid profile`, `code_challenge_method=S256`, `bot_prompt=aggressive`, `ui_locales=th`
  - `exchangeCode` ส่ง `code_verifier` ที่เก็บใน cookie `tl_oauth` ด้วย (PKCE)
  - `exchangeCode(cfg: LoginConfig, code: string, fetchFn: typeof fetch): Promise<{ idToken: string }>` — `POST https://api.line.me/oauth2/v2.1/token`
  - `verifyIdToken(cfg: LoginConfig, idToken: string, nonce: string, fetchFn: typeof fetch): Promise<{ lineUserId: string }>` — `POST https://api.line.me/oauth2/v2.1/verify` ตรวจ `nonce` ด้วย
  - `type LoginConfig = { channelId: string; channelSecret: string; redirectUri: string }`
  - `getCurrentUser(db: Queryable, req: Request, secret: string, now: Date): Promise<AdminUser | null>` — อ่าน cookie, ตรวจ JWT, โหลด staff ใหม่จาก DB, คืน null ถ้าไม่ `ACTIVE`
  - `requireUser(req, roles: AdminRole[]): Promise<AdminUser | Response>` — คืน `Response` 401/403 หรือ redirect ไป `/auth/line/login` สำหรับหน้าเว็บ; ตรวจ `Origin` สำหรับ POST/DELETE
  - `createAuthHandlers(opts)` คืน `{ login, callback, logout, link }` ทุกตัวเป็น `(req: Request) => Promise<Response>`
- ขั้นตอน: `login` สร้าง `state` + `nonce` เก็บใน cookie `tl_oauth` (ลงนาม, อายุ 10 นาที) → `callback` ตรวจ `state` → `exchangeCode` → `verifyIdToken` → ถ้า cookie มี `linkCode` ให้ `consumeLinkCode` แล้วแสดงผลเป็นภาษาไทยพร้อมปุ่มเพิ่มเพื่อน OA; ไม่งั้นหา staff จาก `line_user_id` → ไม่พบ: หน้า "บัญชีนี้ยังไม่ได้ผูกกับระบบ" (403) ; พบ: ตั้ง `tl_session` แล้ว redirect `/admin` (role `staff` → `/admin/me`)
- `link` เก็บ `linkCode` ลง `tl_oauth` แล้วเริ่ม login
- `seed-admin.ts`: รับ `--name`, สร้าง staff role `admin` และพิมพ์ `<APP_BASE_URL>/link/<code>`

- [ ] **Step 1: เทสต์ session** — token ที่ลงนามถูกอ่านได้; หมดอายุหลัง 8 ชม. → null; secret ผิด → null
- [ ] **Step 2: เทสต์ lineLogin** — ด้วย `fetch` จำลอง: `exchangeCode` ส่ง form ถูกต้องและคืน id_token; `verifyIdToken` ปฏิเสธเมื่อ `nonce` ไม่ตรง
- [ ] **Step 3: เทสต์ handler (Review Focus 2, 3)**

```ts
expect((await callback(reqWithState('wrong'))).status).toBe(400);
expect((await callback(okFor('U_unlinked'))).status).toBe(403);
const r = await callback(okFor('U_admin')); expect(r.headers.get('set-cookie')).toContain('tl_session=');
expect(r.headers.get('location')).toBe(`${base}/admin`);
expect((await callback(okFor('U_staffrole'))).headers.get('location')).toBe(`${base}/admin/me`);
await pool.query(`update staff set status='SUSPENDED' where line_user_id='U_admin'`);
expect(await getCurrentUser(pool, reqWithCookie(cookieOf(r)), secret, now)).toBeNull();
expect((await postWithOrigin('https://evil.example')).status).toBe(403);
// link: ลิงก์ที่ใช้แล้ว → ข้อความ "ลิงก์นี้ถูกใช้แล้ว" และไม่เปลี่ยน line_user_id
```

- [ ] **Step 4: รันให้ fail** — Expected: FAIL
- [ ] **Step 5: implement** (ใช้ `jose` สำหรับ JWT; `crypto.randomBytes` สำหรับ state/nonce)
- [ ] **Step 6: รันให้ผ่าน** แล้ว `npm test` — Expected: PASS
- [ ] **Step 7: Commit** — `git commit -m "feat: add LINE Login, sessions and account linking"`

---

### Task 7: API แอดมินบน Next และลบ Fastify

**Files:**
- Create: `src/http/admin/rooms.ts`, `staff.ts`, `shifts.ts`, `presenters.ts`, `phone.ts`, `tickets.ts`, `importSchedule.ts`, `me.ts`
- Create: `app/api/admin/**/route.ts` ตามรายการด้านล่าง
- Delete: `src/server.ts`, `src/main.ts`, `src/admin/app.ts`, `src/admin/api/*`, `src/admin/pages.ts`, `src/routes/calendar.ts`; ลบ `fastify`, `pg-boss` จาก `package.json`
- Modify tests: ย้าย `tests/admin/api.test.ts`, `tests/admin/phone.test.ts`, `tests/server.test.ts` มาเรียก handler ใหม่
- Test: `tests/http/admin.test.ts`, `tests/http/me.test.ts`

**Interfaces:**
- Consumes: `requireUser` (Task 6), `writeAudit` (Task 1), `overrideAssign`, `importSchedule`, `staffKpi`, `createLinkCode`, `pushAssignment`
- Produces (ทุกตัวเป็น handler `(req: Request, ctx?) => Promise<Response>` ที่สร้างจาก `create…Handlers({ getDeps, sessionSecret, baseUrl })`):

| เส้นทาง | role | หมายเหตุ |
|---|---|---|
| `GET/POST /api/admin/rooms`, `PATCH /api/admin/rooms/[id]` | อ่าน: 3 role; เขียน: admin | |
| `GET/POST /api/admin/staff`, `PATCH /api/admin/staff/[id]` | admin | รายการไม่มีเบอร์ |
| `POST /api/admin/staff/[id]/link-code` | admin | คืน URL ลิงก์ผูกบัญชี |
| `GET /api/admin/staff/[id]/phone` | 3 role | บันทึก `phone_views` ในทรานแซกชันเดียว |
| `POST /api/admin/shifts`, `DELETE /api/admin/shifts/[id]` | admin, shift_supervisor | |
| `GET /api/admin/presenters`, `POST /api/admin/presenters/[id]/approve` | admin | |
| `POST /api/admin/tickets/[id]/override` | 3 role | หลัง commit เรียก `pushAssignment`; staffId ไม่มีอยู่ → 409 พร้อมข้อความไทย ไม่ส่งข้อความ error จาก DB |
| `POST /api/admin/import` | admin | `multipart/form-data` ฟิลด์ `file`, `batchName` |
| `GET /api/admin/me/kpi?month=YYYY-MM` | ทุก role | ค่าเริ่มต้นเดือนปัจจุบันตามเวลาไทย |

- ทุกการเขียนเรียก `writeAudit` ด้วย `actor = staff.id` ของผู้ใช้, `action` เช่น `room.create`, `shift.delete`, `phone.view`, `ticket.override`

- [ ] **Step 1: ย้ายเทสต์เดิม** ให้เรียก handler ใหม่ด้วย cookie จาก `signSession` แทน header `x-test-role`
- [ ] **Step 2: เทสต์ใหม่** — ทุกการเขียนสร้างแถว `admin_audit` หนึ่งแถว; override กับ staffId ที่ไม่มี → 409 และ body ไม่มีคำว่า `violates`; `me/kpi` ของ role `staff` คืน KPI ของตัวเองเท่านั้น และ `month` ที่ผิดรูป → 400; ลบเวรโดย role `coordinator` → 403
- [ ] **Step 3: รันให้ fail** — Expected: FAIL
- [ ] **Step 4: implement** และลบไฟล์ Fastify
- [ ] **Step 5: รันให้ผ่าน** แล้ว `npm test`, `npx tsc --noEmit`, `npx next build` — Expected: PASS ทั้งหมด
- [ ] **Step 6: Commit** — `git commit -m "feat: move admin API to Next.js with audit log"`

---

### Task 8: ข้อมูลปฏิทินและลิงก์ ICS

**Files:**
- Create: `src/calendar/calendarData.ts`, `src/http/admin/calendar.ts`, `app/api/admin/calendar/route.ts`, `app/calendar/[file]/route.ts`
- Test: `tests/calendar/calendarData.test.ts`, `tests/http/ics.test.ts` (ย้ายจาก `tests/calendar/ics.test.ts` ส่วนเส้นทาง)

**Interfaces:**
- Produces:
  - `type CalendarFilter = { from: Date; to: Date; building?: string; zone?: string; roomId?: string; programCode?: string; onlyStaffId?: string }`
  - `type CalendarData = { sessions: { id; roomId; roomLabel; zone; start; end; programCode: string | null; instructor: string | null; ticketCount: number }[]; shifts: { id; staffId; staffName; zone; start; end }[]; gaps: { sessionId: string; zone: string }[] }`
  - `calendarData(db: Queryable, f: CalendarFilter): Promise<CalendarData>` — `gap` = คาบที่ไม่มีเวรในโซนเดียวกันทับช่วงเวลาใดเลย; `ticketCount` = ticket ของห้องนั้นที่สร้างในช่วงคาบ
  - `GET /api/admin/calendar?from&to&building&zone&roomId&program` — role `staff` บังคับ `onlyStaffId = ตัวเอง` และไม่ส่ง `sessions`
  - `GET /calendar/[staffId].ics?token=` — พฤติกรรมเดิม (404 เมื่อ token ผิด)

- [ ] **Step 1: เทสต์** — คาบที่ไม่มีเวรในโซน → อยู่ใน `gaps`; ตัวกรอง `programCode='LLB'` คืนเฉพาะคาบ LLB; `onlyStaffId` คืนเฉพาะเวรของคนนั้น; ticket ที่สร้างระหว่างคาบนับใน `ticketCount`; ICS เดิมยังผ่าน
- [ ] **Step 2: รันให้ fail** — Expected: FAIL
- [ ] **Step 3: implement**
- [ ] **Step 4: รันให้ผ่าน** — Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "feat: add calendar data API and move ICS feed"`

---

### Task 9: หน้าเว็บแอดมิน

**Files:**
- Create: `app/admin/layout.tsx` (แถบเมนูตามรูปในสเปคข้อ 8, ชื่อผู้ใช้และ role, ปุ่มออก), `app/admin/page.tsx` (งานที่เปิดอยู่ + ปุ่มมอบหมาย), `app/admin/on-duty/page.tsx`, `app/admin/rooms/page.tsx`, `app/admin/staff/page.tsx`, `app/admin/shifts/page.tsx`, `app/admin/presenters/page.tsx`, `app/admin/import/page.tsx`, `app/admin/calendar/page.tsx`, `app/admin/me/page.tsx`
- Create: `app/admin/calendar/CalendarView.tsx` (client component ใช้ FullCalendar), `app/admin/styles.css`
- Test: `tests/http/pages.test.ts`

**Interfaces:**
- Consumes: `getCurrentUser` (Task 6), handler/โมดูลข้อมูลจาก Task 7–8 (หน้า server component อ่านข้อมูลผ่านฟังก์ชันโดยตรง ไม่เรียก API ตัวเอง)
- กติกา: ทุกหน้าเรียก `getCurrentUser` ที่ด้านบน; ไม่มี → redirect `/auth/line/login`; role ไม่พอ → แสดง "ไม่มีสิทธิ์เข้าหน้านี้"; เมนูซ่อนรายการที่ role เข้าไม่ได้; ปฏิทินค่าเริ่มต้นมุมมองสัปดาห์, locale `th`, timezone `Asia/Bangkok`, ชั้นข้อมูลคาบ/เวรเปิดปิดได้, คาบใน `gaps` ใช้สีเตือน, คลิกช่องว่างเพื่อเพิ่มเวรและคลิกเวรเพื่อลบ (เฉพาะ admin/หัวหน้าเวร, ถามยืนยันก่อนลบ); ปุ่ม "เปิดดูเบอร์" เรียก API phone แล้วแสดงเบอร์ใน dialog
- ใช้ skill `tu-law-brand-guideline` ก่อนกำหนดสีและตัวอักษร

- [ ] **Step 1: เทสต์** — render หน้าที่ต้องล็อกอินโดยไม่มี cookie → redirect; role `staff` เปิด `/admin` → ถูกส่งไป `/admin/me`; เมนูของ coordinator ไม่มี "เจ้าหน้าที่"
- [ ] **Step 2: รันให้ fail** — Expected: FAIL
- [ ] **Step 3: implement**
- [ ] **Step 4: รันให้ผ่าน** แล้ว `npx next build` — Expected: PASS และ build สำเร็จ
- [ ] **Step 5: ตรวจด้วยตา** — `npm run dev` กับฐานข้อมูลทดสอบที่มี seed, เปิดทุกหน้าใน Browser pane ด้วย cookie ของแต่ละ role, ตรวจปฏิทินมุมมองวัน/สัปดาห์/เดือน, จับภาพหน้าจอ
- [ ] **Step 6: Commit** — `git commit -m "feat: add admin web pages with calendar"`

---

### Task 10: CI, migration และ runbook

**Files:**
- Create: `.github/workflows/ci.yml`, `scripts/migrate.ts` (script `migrate`), `docs/runbook.md` (เขียนใหม่)
- Delete: `Dockerfile`, `.env.example` เดิม → เขียนใหม่ตามรายการ env ใน Global Constraints
- Modify: `tests/e2e/flow.test.ts` — เดิน flow ผ่าน `createWebhookHandler` และ `createCronHandler` แทนการเรียกฟังก์ชันภายใน

**Interfaces:**
- `ci.yml`: ทุก push/PR → `npm ci`, `npx tsc --noEmit`, `npm test`; push ไป `main` → job `migrate` รัน `npm run migrate` ด้วย secret `DATABASE_URL` หลังเทสต์ผ่าน
- runbook ครอบคลุม: สร้าง Neon (pooled URL), Vercel project + env, ค่าในคอนโซล LINE ทั้ง 7 ข้อตามสเปคข้อ 17 (provider เดียว, webhook + Verify + redelivery, ปิดตอบกลับอัตโนมัติ, callback `<APP_BASE_URL>/auth/line/callback`, ผูก OA กับช่อง LINE Login), `wrangler deploy` + `wrangler secret put CRON_SECRET`, `npm run seed:admin -- --name "..."`, ทดสอบหลัง deploy

- [ ] **Step 1: แก้ e2e** ให้ใช้ handler จริง: webhook ที่ลงนาม → การ์ดถึง A; เลื่อนเวลา 5 นาทีแล้วเรียก cron handler → การ์ดถึง B; B กดรับผ่าน webhook → ticket `ACCEPTED`
- [ ] **Step 2: รันให้ fail แล้วแก้จนผ่าน** — Expected: PASS
- [ ] **Step 3: รันทั้งชุด** — `npx tsc --noEmit`, `npm test`, `npx next build` — Expected: ทั้งหมดผ่าน ไม่มี skipped
- [ ] **Step 4: Commit** — `git commit -m "chore: add CI, migrate script and Vercel runbook"`

---

## Self-Review

- **ครอบคลุมสเปค:** ข้อ 5 (เส้นทาง) → Task 4, 6, 7, 8; ข้อ 6 (timer, สรุปเช้า) → Task 3; ข้อ 7 (LINE Login, ผูกบัญชี, แอดมินคนแรก) → Task 1, 6; ข้อ 8 และ 8.1 (หน้าแอดมิน, ปฏิทิน) → Task 7, 8, 9; ข้อ 9 และ 9.1 (ข้อความ, reply/push, ช่วงเวลา cron) → Task 2, 5; ข้อ 10 (ตาราง) → Task 1; ข้อ 11 (ความลับ, Origin, phone) → Global Constraints, Task 4, 6, 7; ข้อ 12 (การทดสอบ) → ทุก Task; ข้อ 13 (ลำดับ) → ลำดับ Task
- **ชื่อสอดคล้อง:** `pushAssignment` แทน `notifyAndSchedule` ตั้งแต่ Task 2 และถูกใช้ใน Task 3, 7; `LineDeps` ไม่มี `queue` ตั้งแต่ Task 2; `getCurrentUser` / `requireUser` ใช้ใน Task 7, 9
- **Review Focus:** ทั้ง 5 ข้อมีเทสต์ใน Task 1, 3, 4, 6
- **ข้อที่เปิดไว้:** ทดสอบกับ LINE / Vercel / Cloudflare จริง ทำได้หลังผู้ใช้สร้างบัญชีและใส่ความลับ (runbook)
- **minor ที่เลื่อนไว้จากรอบก่อน** ที่ถูกแก้ระหว่างทาง: ข้อ 14 (webhook ไม่แยก event) แก้บางส่วนใน Task 4; ข้อ 15 (ข้อความ error ของ DB รั่ว) แก้ใน Task 7
