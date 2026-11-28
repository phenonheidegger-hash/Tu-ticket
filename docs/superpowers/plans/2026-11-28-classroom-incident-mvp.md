# ระบบแจ้งและมอบหมายปัญหาห้องเรียน MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** สร้างระบบรับแจ้งปัญหาห้องผ่าน LINE OA มอบหมายเจ้าหน้าที่เวรทีละคนแบบไล่ส่งต่ออัตโนมัติ บันทึก log ทุกการเปลี่ยนสถานะ และคำนวณ KPI เจ้าหน้าที่

**Architecture:** Node.js service เดียวประกอบด้วย webhook LINE, API และเว็บแอดมิน, worker สำหรับ timer ที่อาศัย PostgreSQL เป็นคิว ตรรกะสถานะและการมอบหมายแยกเป็นฟังก์ชันบริสุทธิ์และ adapter ของ LINE ถูกฉีดเข้ามา เพื่อให้เทสต์ได้โดยไม่เรียก LINE จริง

**Tech Stack:** Node.js 20+, TypeScript, Fastify, PostgreSQL 15+, pg (node-postgres), pg-boss (คิวบน Postgres), @line/bot-sdk, Vitest, React + Vite (เว็บแอดมิน)

**Spec:** [docs/superpowers/specs/2026-11-28-classroom-incident-design.md](../specs/2026-11-28-classroom-incident-design.md) (ฉบับ 2 อนุมัติแล้ว)

## Global Constraints

- timeout ไม่ตอบรับ = 5 นาที (ปรับได้ตามความเร่งด่วนในเว็บแอดมิน)
- การมอบหมายไล่ส่งต่ออัตโนมัติ; ผู้ประสานงานหรือหัวหน้าเวร override ได้ทุกเมื่อ และบันทึกผู้ทำ
- ตาราง `events` เป็น append-only: UPDATE และ DELETE ต้องถูกปฏิเสธด้วย trigger ในฐานข้อมูล
- เบอร์โทรเห็นได้เฉพาะบทบาท `coordinator`, `shift_supervisor`, `admin` และทุกครั้งที่เปิดดูถูกบันทึกใน `phone_views`
- วิทยากรภายนอกแจ้งได้เฉพาะ session ที่ผูกชื่อตน และเฉพาะวันที่มีคาบสอนนั้น
- ไม่ใช้ LINE Notify; push ได้เฉพาะผู้ที่เพิ่มเพื่อน OA แล้ว
- ไม่มีการติดตาม GPS; สถานะ ON_SITE มาจากการกดปุ่มของเจ้าหน้าที่เท่านั้น
- โฟลเดอร์นี้ยังไม่เป็น git repository ต้อง `git init` ก่อน Task 1

## Review Focus

1. ปุ่ม “รับงาน” ถูกกดซ้ำ หรือกดหลังงานถูกส่งต่อไปแล้ว: เฉพาะผู้รับที่ถูกมอบหมายรับได้ ไม่สร้างงานซ้ำ ไม่ย้อนสถานะ (Task 8)
2. ผู้รับตอบหลัง timeout ไม่นาน: ถ้ายังไม่มีคนอื่นรับให้รับได้ ถ้าส่งต่อไปแล้วแจ้งว่างานถูกส่งต่อ และ timer ที่ค้างต้องไม่ส่งต่อซ้ำ (Task 5, Task 8)
3. push ไม่สำเร็จ (ยังไม่ได้เพิ่มเพื่อน หรือโควต้าเต็ม): ส่งต่อทันที ไม่รอให้ครบ 5 นาที (Task 6)
4. ตารางเรียนนำเข้าซ้ำ หรือเวลาซ้อนกันในห้องเดียวกัน: แสดงเป็น conflict ให้แอดมินเห็น ไม่บันทึกเงียบ (Task 9)
5. วิทยากรภายนอกที่ยังไม่อนุมัติ หรือแจ้งห้องนอกคาบของตน: ไม่สร้าง ticket และตอบกลับผู้แจ้งด้วยเหตุผล (Task 7)

---

### Task 1: โครงโปรเจกต์และสคีมาฐานข้อมูล

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore`
- Create: `db/migrations/0001_init.sql`
- Create: `src/db/pool.ts`, `src/db/migrate.ts`
- Test: `tests/db/schema.test.ts`

**Interfaces:**
- Produces: `createPool(url: string): Pool` (จาก `src/db/pool.ts`) และ `runMigrations(pool: Pool): Promise<void>`

- [ ] **Step 1: เริ่ม git และติดตั้ง dependency**

Run: `git init` แล้ว `npm i fastify pg pg-boss @line/bot-sdk && npm i -D typescript vitest @types/node @types/pg`
Expected: ติดตั้งสำเร็จและ `package.json` มี dependency ครบ

- [ ] **Step 2: เขียนเทสต์ว่าตารางครบและ events แก้ไม่ได้**

```ts
test('creates all spec tables', async () => {
  const names = (await pool.query(`select table_name from information_schema.tables where table_schema='public'`)).rows.map(r => r.table_name);
  for (const t of ['rooms','programs','sessions','staff','external_presenters','shifts','tickets','assignments','events','phone_views','import_batches','room_visits']) {
    expect(names).toContain(t);
  }
});
test('events rejects UPDATE and DELETE', async () => {
  const id = await insertEventFixture(pool);
  await expect(pool.query(`update events set action='X' where id=$1`, [id])).rejects.toThrow(/append-only/);
  await expect(pool.query(`delete from events where id=$1`, [id])).rejects.toThrow(/append-only/);
});
```

- [ ] **Step 3: รันเทสต์ให้ fail**

Run: `npx vitest run tests/db/schema.test.ts`
Expected: FAIL เพราะยังไม่มี migration

- [ ] **Step 4: เขียน `db/migrations/0001_init.sql`**

สร้างตามข้อ 6 ของเอกสารสเปค ทุกตารางและคอลัมน์ที่ระบุ รวม `sessions.external_presenter_id` (nullable), `sessions.import_batch_id`, และ `staff.phone` ตั้ง trigger `events_append_only` ที่ raise exception ด้วยข้อความ `events is append-only` เมื่อเกิด UPDATE หรือ DELETE สถานะ ticket และ assignment ใช้ `text` พร้อม check constraint ตามค่าในข้อ 4 ของ Task 2

- [ ] **Step 5: รันเทสต์ให้ผ่าน**

Run: `npx vitest run tests/db/schema.test.ts`
Expected: PASS ทั้ง 2 เทสต์

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "feat: add database schema with append-only events"
```

---

### Task 2: กติกาการเปลี่ยนสถานะ (ฟังก์ชันบริสุทธิ์)

**Files:**
- Create: `src/domain/status.ts`
- Test: `tests/domain/status.test.ts`

**Interfaces:**
- Produces:
  - `type TicketStatus = 'NEW'|'NOTIFIED'|'ACCEPTED'|'EN_ROUTE'|'ON_SITE'|'RESOLVED'|'CLOSED'|'ESCALATED'|'CANCELLED'`
  - `type AssignmentStatus = 'SENT'|'ACCEPTED'|'DECLINED'|'TIMED_OUT'|'ARRIVED'|'DONE'|'REPLACED'`
  - `canTransitionTicket(from: TicketStatus, to: TicketStatus): boolean`
  - `canTransitionAssignment(from: AssignmentStatus, to: AssignmentStatus): boolean`

- [ ] **Step 1: เขียนเทสต์กติกาหลัก**

```ts
expect(canTransitionTicket('NEW', 'NOTIFIED')).toBe(true);
expect(canTransitionTicket('NOTIFIED', 'ACCEPTED')).toBe(true);
expect(canTransitionTicket('ACCEPTED', 'ON_SITE')).toBe(true);   // ข้าม EN_ROUTE ได้
expect(canTransitionTicket('ACCEPTED', 'NOTIFIED')).toBe(false);
expect(canTransitionTicket('ESCALATED', 'ACCEPTED')).toBe(true); // หัวหน้าเวรมอบหมายเอง
expect(canTransitionTicket('CLOSED', 'NEW')).toBe(false);        // terminal
expect(canTransitionAssignment('DECLINED', 'ACCEPTED')).toBe(false);
```

- [ ] **Step 2: รันให้ fail** — Run: `npx vitest run tests/domain/status.test.ts` — Expected: FAIL (module not found)

- [ ] **Step 3: เขียน `src/domain/status.ts`** ด้วยตารางการเปลี่ยนสถานะเป็น `Record<Status, Status[]>` สำหรับแต่ละชนิด ใช้ค่าที่ไม่อยู่ในตารางเป็น false

- [ ] **Step 4: รันให้ผ่าน** — Run: `npx vitest run tests/domain/status.test.ts` — Expected: PASS

- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat: add ticket and assignment status rules"`

---

### Task 3: เขียน event log

**Files:**
- Create: `src/events/writeEvent.ts`
- Test: `tests/events/writeEvent.test.ts`

**Interfaces:**
- Consumes: `Pool` จาก Task 1
- Produces: `writeEvent(db: Queryable, e: { ticketId: string; assignmentId?: string; actor: string; action: string; payload?: object }): Promise<{ id: string; at: Date }>` เวลาใช้ `now()` ของฐานข้อมูล

- [ ] **Step 1: เทสต์** — เขียน event แล้วอ่านกลับได้ `action`, `actor` ตรงกัน และ `at` ถูกตั้งโดยฐานข้อมูล

- [ ] **Step 2: รันให้ fail**

- [ ] **Step 3: implement** — `INSERT ... RETURNING id, at` ไม่มี path อื่นที่เขียนตาราง events

- [ ] **Step 4: รันให้ผ่าน**

- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat: add append-only event writer"`

---

### Task 4: เลือกผู้รับและไล่ส่งต่อ

**Files:**
- Create: `src/assign/candidates.ts`, `src/assign/engine.ts`
- Test: `tests/assign/engine.test.ts`

**Interfaces:**
- Consumes: `canTransitionTicket`/`canTransitionAssignment` (Task 2), `writeEvent` (Task 3)
- Produces:
  - `selectCandidates(db, roomId: string, at: Date): Promise<StaffRow[]>` — อยู่เวร (`shifts`) + zone ตรงกับห้อง + ไม่มี assignment ที่ `ARRIVED` ในห้องอื่นที่ยังไม่ `DONE`; เรียงตามจำนวนงานที่ได้รับในวันนั้นน้อยสุดก่อน (ค่าเริ่มต้นของผู้พัฒนาเพื่อกระจายงาน)
  - `dispatchNext(db, ticketId: string, now: Date): Promise<Assignment | null>` — เลือกคนที่ยังไม่เคยถูกส่งงานนี้; ไม่มีคนเหลือ → ticket เป็น `ESCALATED` และคืน null; คนแทนมี `parent_assignment_id` ชี้คนก่อนหน้า
  - `overrideAssign(db, ticketId: string, staffId: string, actor: string): Promise<Assignment>`

- [ ] **Step 1: เทสต์หลัก**

```ts
// มีเจ้าหน้าที่ 2 คนในโซนเดียวกัน
const a1 = await dispatchNext(db, ticketId, t0);
expect(a1.staffId).toBe(staffA);
await declineAssignment(db, a1.id);            // เรียกใช้ Task 8 หรือ update ตรง ๆ ในเทสต์
const a2 = await dispatchNext(db, ticketId, t0);
expect(a2.staffId).toBe(staffB);
expect(a2.parentAssignmentId).toBe(a1.id);
expect(await dispatchNext(db, ticketId, t0)).toBeNull();
expect((await getTicket(db, ticketId)).status).toBe('ESCALATED');
```

- [ ] **Step 2: รันให้ fail**

- [ ] **Step 3: implement** `selectCandidates` เป็น SQL เดียว และ `dispatchNext` ทำในทรานแซกชันเดียว (`SELECT ... FOR UPDATE` บน ticket) ทุกการเปลี่ยนแปลงเขียน event ผ่าน `writeEvent`

- [ ] **Step 4: รันให้ผ่าน**

- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat: add candidate selection and fallback dispatch"`

---

### Task 5: timer และการส่งต่อเมื่อหมดเวลา

**Files:**
- Create: `src/jobs/queue.ts`, `src/jobs/timeoutHandler.ts`, `src/settings.ts`
- Test: `tests/jobs/timeoutHandler.test.ts`

**Interfaces:**
- Consumes: `dispatchNext` (Task 4)
- Produces:
  - `timeoutMinutes(urgency: 'normal'|'urgent'): number` — ค่าเริ่มต้น 5 สำหรับทั้งสองระดับ ตั้งค่าได้จากตาราง settings
  - `scheduleTimeout(queue, ticketId: string, assignmentId: string, minutes: number): Promise<void>`
  - `handleTimeout(db, assignmentId: string, now: Date): Promise<'REASSIGNED'|'ESCALATED'|'NOOP'>`

- [ ] **Step 1: เทสต์สองกรณี**

```ts
// กรณี 1: รับแล้วก่อนหมดเวลา → NOOP ไม่ส่งต่อ
await acceptAssignment(db, a1.id);
expect(await handleTimeout(db, a1.id, t0 + 5*60_000)).toBe('NOOP');
// กรณี 2: ยังไม่รับ → TIMED_OUT แล้วส่งต่อ
expect(await handleTimeout(db, a2.id, t0 + 5*60_000)).toBe('REASSIGNED');
expect((await getAssignment(db, a2.id)).status).toBe('TIMED_OUT');
```

- [ ] **Step 2: รันให้ fail**

- [ ] **Step 3: implement** `handleTimeout` ตรวจสถานะภายในทรานแซกชันพร้อมล็อกแถว ถ้าไม่ใช่ `SENT`/`NOTIFIED` ให้คืน `NOOP` ทันที (กันการส่งต่อซ้ำเมื่อ timer เก่ายิงหลังรับแล้ว)

- [ ] **Step 4: รันให้ผ่าน**

- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat: add timeout escalation handler"`

---

### Task 6: LINE webhook, ตรวจลายเซ็น, และ notifier

**Files:**
- Create: `src/line/signature.ts`, `src/line/notifier.ts`, `src/line/flex.ts`, `src/line/webhook.ts`
- Test: `tests/line/signature.test.ts`, `tests/line/notifier.test.ts`

**Interfaces:**
- Produces:
  - `verifySignature(rawBody: Buffer, signatureHeader: string, channelSecret: string): boolean` (HMAC-SHA256 base64 เทียบแบบ constant-time)
  - `interface Notifier { push(lineUserId: string, messages: Message[]): Promise<PushResult> }` และ `type PushResult = { ok: true } | { ok: false; reason: 'NOT_FRIEND' | 'QUOTA' | 'OTHER' }`
  - `buildTicketCard(ticket: TicketView, assignmentId: string): FlexMessage` — ปุ่ม postback `action=ACCEPT&aid=...`, `action=DECLINE&aid=...`
  - `handleWebhook(deps, rawBody, signature): Promise<{ status: 200 | 401 }>`

- [ ] **Step 1: เทสต์ลายเซ็น** — ลายเซ็นผิดคืน `false` และ `handleWebhook` ตอบ 401 โดยไม่เรียก deps ใด ๆ

- [ ] **Step 2: เทสต์ push ล้มเหลว (Review Focus 3)**

```ts
notifier.push = vi.fn().mockResolvedValue({ ok: false, reason: 'NOT_FRIEND' });
await notifyAssignment(deps, a1.id);
expect(dispatchNext).toHaveBeenCalledWith(expect.anything(), ticketId, expect.any(Date)); // ส่งต่อทันที
```

- [ ] **Step 3: รันให้ fail**

- [ ] **Step 4: implement** ใช้ `@line/bot-sdk` เฉพาะใน `notifier.ts` ส่วนอื่นรับ `Notifier` เป็น interface การ push ที่ล้มเหลวเรียก `dispatchNext` ทันที

- [ ] **Step 5: รันให้ผ่าน** และ **Step 6: Commit** — `git add -A && git commit -m "feat: add LINE webhook verification and notifier"`

---

### Task 7: รับแจ้งจากผู้แจ้งและการผูกวิทยากรภายนอก

**Files:**
- Create: `src/line/reportFlow.ts`, `src/presenters/access.ts`
- Test: `tests/presenters/access.test.ts`, `tests/line/reportFlow.test.ts`

**Interfaces:**
- Produces:
  - `canReport(presenter: PresenterRow | null, room: RoomRow, session: SessionRow | null, today: Date): { ok: true } | { ok: false; reason: 'NOT_APPROVED' | 'NOT_YOUR_SESSION' | 'WRONG_DATE' }`
  - `createTicketFromReport(db, input: { reporterLineId: string; roomId: string; sessionId?: string; category: string; urgency: 'normal'|'urgent'; reporterType: 'internal'|'external' }): Promise<{ ticketId: string }>`
- กติกา: ผู้แจ้งภายในไม่จำกัดห้อง; ผู้แจ้งภายนอกต้องอนุมัติแล้วและ session ต้องผูกชื่อตน และวันที่ `today` ตรงกับวันของ session

- [ ] **Step 1: เทสต์กติกาวิทยากร**

```ts
expect(canReport(null, room, null, today)).toEqual({ ok: false, reason: 'NOT_APPROVED' });
expect(canReport(approved, room, sessionOfOther, today)).toEqual({ ok: false, reason: 'NOT_YOUR_SESSION' });
expect(canReport(approved, room, ownSessionTomorrow, today)).toEqual({ ok: false, reason: 'WRONG_DATE' });
expect(canReport(approved, room, ownSessionToday, today)).toEqual({ ok: true });
```

- [ ] **Step 2: รันให้ fail**

- [ ] **Step 3: implement** ตอบกลับผู้แจ้งด้วยเหตุผลภาษาไทย (Review Focus 5) และไม่สร้าง ticket เมื่อไม่ผ่าน ผู้ที่ยังไม่อนุมัติถูกเก็บลงรายการรอตรวจ (ตาราง `external_presenters` สถานะ `รออนุมัติ`)

- [ ] **Step 4: รันให้ผ่าน** และ **Step 5: Commit** — `git add -A && git commit -m "feat: add report flow and external presenter access rules"`

---

### Task 8: ปุ่มของเจ้าหน้าที่ (รับ / ไม่ว่าง / ถึงห้อง / เสร็จ)

**Files:**
- Create: `src/line/staffActions.ts`
- Test: `tests/line/staffActions.test.ts`

**Interfaces:**
- Consumes: `canTransitionTicket`, `canTransitionAssignment` (Task 2), `dispatchNext` (Task 4), `writeEvent` (Task 3)
- Produces: `handleStaffAction(db, deps, input: { lineUserId: string; assignmentId: string; action: 'ACCEPT'|'DECLINE'|'ARRIVED'|'DONE'; reason?: 'UNAVAILABLE_OTHER_ROOM'|'UNAVAILABLE_OTHER'; at: Date }): Promise<{ result: 'OK'|'ALREADY'|'FORBIDDEN'|'REASSIGNED'|'TICKET_CLOSED' }>`

- [ ] **Step 1: เทสต์ความมั่นคง (Review Focus 1, 2)**

```ts
// กดรับสองครั้ง → event เกิดครั้งเดียว
await handleStaffAction(db, deps, accept);
expect((await handleStaffAction(db, deps, accept)).result).toBe('ALREADY');
// คนอื่นกดรับงานที่ไม่ใช่ของตน → FORBIDDEN
expect((await handleStaffAction(db, deps, { ...accept, lineUserId: otherStaff })).result).toBe('FORBIDDEN');
// รับหลังถูกส่งต่อแล้ว → REASSIGNED และไม่เปลี่ยนสถานะงาน
expect((await handleStaffAction(db, deps, lateAccept)).result).toBe('REASSIGNED');
```

- [ ] **Step 2: รันให้ fail**

- [ ] **Step 3: implement** ทุกการกระทำทำในทรานแซกชันเดียวกับการเขียน event และ `DECLINE` เรียก `dispatchNext` ต่อในทรานแซกชันเดียวกัน

- [ ] **Step 4: รันให้ผ่าน** และ **Step 5: Commit** — `git add -A && git commit -m "feat: add staff action handling with idempotency"`

---

### Task 9: นำเข้าตารางเรียนและข้อมูลหลักในเว็บแอดมิน

**Files:**
- Create: `src/admin/importSchedule.ts`, `src/admin/api/rooms.ts`, `src/admin/api/staff.ts`, `src/admin/api/shifts.ts`, `src/admin/api/presenters.ts`
- Test: `tests/admin/importSchedule.test.ts`

**Interfaces:**
- Produces: `importSchedule(db, file: Buffer, batchName: string, actor: string): Promise<{ batchId: string; created: number; skipped: number; conflicts: { row: number; roomId: string; overlapsSessionId: string }[] }>`
- คอลัมน์ไฟล์ export: `room_code, start_at, end_at, program_code, instructor_name` (ตามไฟล์ที่มี; ผู้พัฒนาตรวจรูปแบบจริงก่อนเริ่ม Task 9)
- แถวซ้ำ (ห้อง+เวลาเริ่ม+เวลาจบเหมือนกัน) → `skipped`; แถวซ้อนเวลาในห้องเดียวกัน → `conflicts` และไม่บันทึกแถวนั้น

- [ ] **Step 1: เทสต์ (Review Focus 4)**

```ts
const r = await importSchedule(db, csvWithDuplicateAndOverlap, 'ภาคต้น', 'admin1');
expect(r.skipped).toBe(1);
expect(r.conflicts).toHaveLength(1);
expect(await countSessions(db)).toBe(r.created);
```

- [ ] **Step 2: รันให้ fail**

- [ ] **Step 3: implement** แสดง CRUD ของห้อง หลักสูตร เจ้าหน้าที่ (รวม `phone`) เวร และวิทยากรรออนุมัติ ผ่าน API ที่ตรวจบทบาทจาก session

- [ ] **Step 4: รันให้ผ่าน** และ **Step 5: Commit** — `git add -A && git commit -m "feat: add schedule import and admin data APIs"`

---

### Task 10: หน้าเว็บแอดมินตรวจสอบงานสด และการเปิดดูเบอร์โทร

**Files:**
- Create: `src/admin/api/phone.ts`, `src/admin/api/tickets.ts`, `web/src/pages/LiveBoard.tsx`, `web/src/pages/StaffOnDuty.tsx`
- Test: `tests/admin/phone.test.ts`

**Interfaces:**
- Produces: `GET /api/staff/:id/phone` (ตรวจบทบาทและเขียน `phone_views` ก่อนส่งค่า) และ `POST /api/tickets/:id/override` รับ `{ staffId }`
- หน้า LiveBoard แสดง ticket ที่ยังไม่ `CLOSED` พร้อมผู้รับปัจจุบัน; หน้า StaffOnDuty แสดงเวรวันนี้พร้อมปุ่มเปิดดูเบอร์ (เรียก API ข้างบน)

- [ ] **Step 1: เทสต์การเข้าถึงเบอร์**

```ts
expect((await getPhone(asRole('reporter'), staffId)).status).toBe(403);
const ok = await getPhone(asRole('coordinator'), staffId);
expect(ok.status).toBe(200);
expect(await countPhoneViews(db, staffId)).toBe(1);
```

- [ ] **Step 2: รันให้ fail**

- [ ] **Step 3: implement** ให้ `phone_views` และการส่งค่าเบอร์อยู่ในทรานแซกชันเดียวกัน (ถ้าบันทึกไม่ได้ต้องไม่ส่งเบอร์)

- [ ] **Step 4: รันให้ผ่าน** และ **Step 5: Commit** — `git add -A && git commit -m "feat: add live board and logged phone access"`

---

### Task 11: คำนวณ KPI เจ้าหน้าที่

**Files:**
- Create: `src/kpi/metrics.ts`
- Test: `tests/kpi/metrics.test.ts`

**Interfaces:**
- Produces: `staffKpi(db, staffId: string, from: Date, to: Date): Promise<StaffKpi>` โดย
  `type StaffKpi = { accepted: number; done: number; medianResponseSec: number | null; medianTravelSec: number | null; onSiteSecByRoom: Record<string, number>; declinedOtherRoom: number; declinedOther: number; timedOut: number; timesReplaced: number; repliedForOthers: number; unclosedCount: number }`
- กติกา: `DECLINE` ด้วยเหตุผล `UNAVAILABLE_OTHER_ROOM` ไม่นับเป็น `declinedOther`; `ARRIVED` ที่ไม่มี `DONE` ภายใน 24 ชั่วโมงนับเป็น `unclosedCount` และไม่นับเวลาดูแล

- [ ] **Step 1: เทสต์จาก fixture ของ events**

```ts
const k = await staffKpi(db, staffA, from, to);
expect(k.medianResponseSec).toBe(60);
expect(k.onSiteSecByRoom['201']).toBe(900);
expect(k.declinedOtherRoom).toBe(1);
expect(k.declinedOther).toBe(0);
expect(k.unclosedCount).toBe(1);
```

- [ ] **Step 2: รันให้ fail**

- [ ] **Step 3: implement** ทั้งหมดเป็น SQL บน `events` และ `assignments` ไม่มีการเก็บค่าสรุปซ้ำ

- [ ] **Step 4: รันให้ผ่าน** และ **Step 5: Commit** — `git add -A && git commit -m "feat: compute staff KPI from event log"`

---

### Task 12: ตารางเรียนในปฏิทินและการเตือนก่อนเรียน

**Files:**
- Create: `src/calendar/ics.ts`, `src/calendar/token.ts`, `src/jobs/reminder.ts`, `src/routes/calendar.ts`
- Test: `tests/calendar/ics.test.ts`, `tests/jobs/reminder.test.ts`

**Interfaces:**
- Produces:
  - `feedTokenFor(staffId: string, secret: string): string` (HMAC) และ `verifyFeedToken(staffId, token, secret): boolean`
  - `buildIcs(events: { uid: string; start: Date; end: Date; summary: string; location: string }[]): string`
  - `scheduleReminder(queue, sessionId: string, staffId: string, runAt: Date): Promise<void>` ตั้งเวลาก่อนเรียน 30 นาที
- เส้นทาง `GET /calendar/:staffId.ics?token=...` ตอบ 404 เมื่อ token ผิด

- [ ] **Step 1: เทสต์ token และ ICS**

```ts
expect(verifyFeedToken(staffA, 'wrong', secret)).toBe(false);
const ics = buildIcs([{ uid: 's1', start, end, summary: 'ห้อง 201 ป.โท', location: 'ห้อง 201' }]);
expect(ics).toContain('BEGIN:VEVENT');
expect(ics).toContain('SUMMARY:ห้อง 201 ป.โท');
```

- [ ] **Step 2: รันให้ fail**

- [ ] **Step 3: implement** ข้อความแจ้งเตือนมีรายการตรวจ (ไฟ คอม ไมค์ แอร์) และส่งผ่าน `Notifier` จาก Task 6

- [ ] **Step 4: รันให้ผ่าน** และ **Step 5: Commit** — `git add -A && git commit -m "feat: add ICS feed and pre-class reminders"`

---

### Task 13: การ deploy และการตรวจรับ

**Files:**
- Create: `Dockerfile`, `.env.example`, `docs/runbook.md`
- Create: `src/server.ts` (ประกอบทุก route และ worker เข้าด้วยกัน)

**Interfaces:**
- Consumes: ทุก Task ก่อนหน้า
- Produces: `buildServer(config): Promise<FastifyInstance>` และ `startWorker(config): Promise<void>`

- [ ] **Step 1: รันเทสต์ทั้งชุด**

Run: `npx vitest run`
Expected: ทุกไฟล์ PASS ไม่มี skipped

- [ ] **Step 2: ทดสอบ end-to-end กับ LINE OA ทดสอบ**

ตั้ง webhook ไปยัง URL ทดสอบ ส่งข้อความจากบัญชีผู้แจ้ง ตรวจว่าเจ้าหน้าที่คนแรกได้การ์ด กดรับ และ log มี `ACCEPTED` ปรากฏใน `events` ทดสอบ timeout โดยรอ 5 นาทีโดยไม่กดรับ และตรวจว่าคนถัดไปได้การ์ดพร้อม `parent_assignment_id` ถูกต้อง

Run: `psql $DATABASE_URL -c "select action, actor, at from events order by id desc limit 10"`
Expected: เห็นลำดับ `NOTIFIED` → `TIMED_OUT` → `NOTIFIED` ตามลำดับ

- [ ] **Step 3: Commit** — `git add -A && git commit -m "chore: add deployment config and runbook"`

---

## Self-Review

- ครอบคลุมข้อ 5–10 และ 13 ของสเปค: ส่วนประกอบ, data model, สถานะ, การมอบหมาย, วิทยากรภายนอก, KPI, ปฏิทิน และ PDPA (Task 10 เรื่องเบอร์, Task 1 trigger, Task 12 token)
- ชื่อฟังก์ชันและสถานะสอดคล้องกันข้าม Task (`dispatchNext`, `handleTimeout`, `canTransitionTicket`, `staffKpi`)
- ทุก Review Focus มีเทสต์ใน Task ที่เป็นเจ้าของ
- ข้อที่เปิดไว้และต้องยืนยันก่อนเริ่ม Task 9: รูปแบบไฟล์ export ตารางเรียนจริง
- ข้อที่เปิดไว้ ไม่ขวางการเริ่ม: เกณฑ์ KPI (ข้อ 12 ของสเปค) ยังต้องประกาศก่อนใช้งานจริง ไม่ใช่ก่อนสร้างโค้ด
