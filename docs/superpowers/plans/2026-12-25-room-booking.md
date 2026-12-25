# ระบบจองห้อง — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** อาจารย์และพนักงานจองห้องเองผ่านหน้า LIFF ใน LINE ห้องที่ไม่ต้องอนุมัติยืนยันทันที ห้องที่ต้องอนุมัติรอ booker ของวิทยาเขตนั้นกดอนุมัติใน LINE หรือในเว็บ ทุกการจองแสดงในปฏิทินแอดมิน

**Architecture:** การจองเก็บในตารางใหม่ `room_bookings` แยกจาก `sessions` (ตารางเรียน) เพื่อไม่ให้ query เดิมของตารางเรียน ระบบแจ้งปัญหา และวิทยากรต้องแก้ การห้ามจองซ้อนทำใน transaction ที่ล็อกแถวห้อง (`select … from rooms … for update`) แล้วตรวจทั้ง `sessions` และการจองที่ยัง active ผู้จองเป็นแถวใน `staff` บทบาทใหม่ `requester` ที่สมัครเองผ่าน LIFF ด้วยสถานะ `PENDING` แอดมินอนุมัติจากหน้าเจ้าหน้าที่

**Tech Stack:** Next.js 16 (App Router), TypeScript, pg, Neon Postgres, LINE Messaging API + LIFF, Vitest + embedded-postgres

**Spec:** `docs/superpowers/specs/2026-12-25-room-booking-design.md`

## Global Constraints

- วิทยาเขตมีสองค่าเท่านั้น: `'รังสิต'`, `'ลำปาง'`
- ประเภทห้อง: `'classroom'` (ห้องเรียน), `'meeting'` (ห้องประชุม) ห้องประชุมใหม่ตั้ง `requires_approval = true` เป็นค่าเริ่มต้นในฟอร์มแอดมิน
- การต้องอนุมัติขึ้นกับห้อง (`rooms.requires_approval`) ไม่ขึ้นกับวัตถุประสงค์
- กติกา (เวลา Asia/Bangkok): จองล่วงหน้าได้ไม่เกิน **60 วัน**, ช่วง **07:00–21:00**, ลงที่นาที **:00 หรือ :30**, เริ่มและจบในวันเดียวกัน, เวลาเริ่มต้องอยู่ในอนาคต
- ช่วงเวลาเป็นแบบครึ่งเปิด `[start, end)`: การจอง 09:00–10:00 กับ 10:00–11:00 ไม่ชนกัน
- การจองที่กันห้องไว้: สถานะ `PENDING` และ `CONFIRMED` เท่านั้น
- เตือนผู้อนุมัติซ้ำหลัง **24 ชั่วโมง** (ครั้งเดียว) คำขอที่ยัง `PENDING` เมื่อถึงเวลาเริ่ม → `EXPIRED` และแจ้งผู้จอง
- ผู้อนุมัติ: staff บทบาท `booker` สถานะ `ACTIVE` ที่ `campus` เป็น null (ทุกวิทยาเขต) หรือตรงกับวิทยาเขตของห้อง แอดมินอนุมัติได้ทุกห้องผ่านเว็บ แต่ไม่ได้รับการ์ดใน LINE
- ผู้จองยกเลิกของตัวเองได้ก่อนเวลาเริ่ม booker/แอดมินยกเลิกการจองใดก็ได้ **ต้องใส่เหตุผล**
- นำเข้า Excel ที่ชนกับการจอง: เก็บแถวตารางเรียนตามเดิม และรายงานรายการที่ชนกับการจอง ไม่ลบการจอง
- ทุกการเขียนในฝั่งแอดมินบันทึก `admin_audit` ด้วย `writeAudit` เหมือนโค้ดเดิม
- ข้อความถึงผู้ใช้เป็นภาษาไทย ไม่มีข้อความลับหรือ token ใน log
- คำสั่ง commit: `git -c user.name=Claude -c user.email=noreply@anthropic.com commit` และท้ายข้อความมี `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

## Review Focus

1. สองคนกดจองห้องเดียวกันช่วงเวลาซ้อนกันพร้อมกัน → สำเร็จหนึ่งคน อีกคนได้ข้อความ "ห้องนี้ไม่ว่างแล้ว" (Task 2: `createBooking` concurrent test)
2. เซิร์ฟเวอร์รันเป็น UTC: จอง 07:00 เวลาไทย (= 00:00Z) ต้องผ่าน และ 06:30 เวลาไทยต้องไม่ผ่าน (Task 2: `checkSlot` tests)
3. ผู้อนุมัติสองคนกดอนุมัติกับปฏิเสธพร้อมกัน → คนแรกชนะ คนที่สองได้ `ALREADY` และผู้จองได้ข้อความเดียว (Task 3: `decideBooking` concurrent test)
4. ผู้จองที่ยังรออนุมัติบัญชี หรือถูกระงับ → จองไม่ได้ (Task 5: handler test)
5. booker ลำปางกดปุ่มบนการ์ดของห้องรังสิตที่ถูกส่งต่อมา → `FORBIDDEN` สถานะไม่เปลี่ยน (Task 3: test)

---

### Task 1: ฐานข้อมูล

**Files:**
- Create: `db/migrations/0006_room_booking.sql`
- Modify: `src/admin/auth.ts`, `src/admin/pageAccess.ts` (ROLE_LABEL), `src/http/admin/staff.ts` (role type)
- Test: `tests/db/roomBookingSchema.test.ts`

**Interfaces:**
- Produces: ตาราง `room_bookings(id uuid pk, room_id uuid fk rooms, requester_id uuid fk staff, start_at timestamptz, end_at timestamptz, purpose text not null, attendees int not null check (attendees > 0), status text check in ('PENDING','CONFIRMED','REJECTED','CANCELLED','EXPIRED'), decided_by uuid fk staff null, decided_at timestamptz null, reason text null, reminded_at timestamptz null, created_at timestamptz default now(), check (end_at > start_at))` + index `(room_id, start_at)`
- Produces: `rooms.campus text not null default 'รังสิต'` (check สองค่า), `rooms.kind text not null default 'classroom'` (check สองค่า), `rooms.requires_approval boolean not null default false`, `rooms.bookable boolean not null default true`
- Produces: `staff.role` check เพิ่ม `'requester'`, `staff.status` check เพิ่ม `'PENDING'`, `staff.department text`, `staff.campus text` (null = ทุกวิทยาเขต; check สองค่าหรือ null)
- Produces: `AdminRole` เพิ่ม `'requester'`; `ROLE_LABEL.requester = 'ผู้จอง'`; `ALL` ใน pageAccess และ `ALL_ROLES` ใน context **ไม่รวม** requester (เข้าเว็บแอดมินไม่ได้)

- [ ] **Step 1: เขียน test ที่ล้มเหลว** — ใช้ `startTestDb()`:
  - `insert into room_bookings` ที่ `end_at = start_at` → error check
  - `insert into staff (name, role, status) values ('ก', 'requester', 'PENDING')` → สำเร็จ
  - `insert into rooms (building, room_no, zone, campus) values ('', 'X1', 'z', 'กรุงเทพ')` → error check
  - ห้องใหม่ที่ไม่ระบุค่า: `campus = 'รังสิต'`, `kind = 'classroom'`, `requires_approval = false`, `bookable = true`
  - `pageAccess({id:'1',name:'a',role:'requester'}, '/admin/calendar')` → `'FORBIDDEN'`
- [ ] **Step 2:** `npx vitest run tests/db/roomBookingSchema.test.ts` → FAIL (column/table not found)
- [ ] **Step 3:** เขียน migration และแก้ type ตาม Interfaces (drop/add constraint แบบเดียวกับ `0005_staff_position_booker.sql`; ชื่อ constraint ของ status ให้ตรวจจากฐานจริงด้วย `\d staff` ก่อน — ค่าเริ่มต้นคือ `staff_status_check`)
- [ ] **Step 4:** `npx vitest run tests/db && npm run typecheck` → PASS ทั้งหมด (รวม schema test เดิม)
- [ ] **Step 5:** commit `feat: room booking tables, requester role and room campus`

---

### Task 2: กติกาเวลาและการจอง

**Files:**
- Create: `src/booking/rules.ts`, `src/booking/bookings.ts`
- Test: `tests/booking/rules.test.ts`, `tests/booking/bookings.test.ts`

**Interfaces:**
- Consumes: Task 1 schema; `withTx` จาก `src/assign/engine.ts`
- Produces:
  - `CAMPUSES = ['รังสิต', 'ลำปาง'] as const`; `type Campus`
  - `checkSlot(start: Date, end: Date, now: Date): string | null` — คืนข้อความไทยเมื่อผิดกติกา, null เมื่อผ่าน
  - `freeRooms(db: Queryable, q: { campus: Campus; start: Date; end: Date; attendees: number }): Promise<FreeRoom[]>` โดย `FreeRoom = { id: string; code: string; kind: 'classroom' | 'meeting'; capacity: number | null; requiresApproval: boolean }` เรียงตาม code; เฉพาะ `bookable`, `capacity is null or capacity >= attendees`, ไม่ซ้อน session และไม่ซ้อนการจอง PENDING/CONFIRMED
  - `createBooking(db: Pool, input: { requesterId: string; roomId: string; start: Date; end: Date; purpose: string; attendees: number }, now: Date): Promise<{ ok: true; bookingId: string; status: 'PENDING' | 'CONFIRMED' } | { ok: false; error: string }>`
  - `cancelBooking(db: Pool, input: { bookingId: string; actorId: string; reason?: string }, now: Date): Promise<'OK' | 'ALREADY' | 'FORBIDDEN' | 'TOO_LATE' | 'REASON_REQUIRED'>`
  - `bookingView(db: Queryable, id: string): Promise<BookingView | null>` โดย `BookingView = { id; roomCode; campus; start: Date; end: Date; purpose; attendees; status; requesterName; requesterLineId: string | null; reason: string | null }`
  - `formatSlot(start: Date, end: Date): string` — รูปแบบ `"พ. 7 ม.ค. 2570 09:00–12:00"` (Intl `th-TH`, `Asia/Bangkok`)

- [ ] **Step 1: test `checkSlot`** (now = `2027-01-04T02:00:00Z` = 09:00 ไทย):
  - `2027-01-05T00:00Z`–`01:00Z` (07:00–08:00 ไทย) → `null`
  - `2027-01-04T23:30Z`–`2027-01-05T00:30Z` (06:30 ไทย) → `'จองได้ช่วง 07:00–21:00'`
  - ปลาย 21:30 ไทย → `'จองได้ช่วง 07:00–21:00'`
  - เริ่ม 09:15 ไทย → `'เลือกเวลาทีละ 30 นาที'`
  - เริ่มก่อน now → `'เวลาเริ่มผ่านไปแล้ว'`
  - เริ่มอีก 61 วัน → `'จองล่วงหน้าได้ไม่เกิน 60 วัน'`
  - end <= start → `'เวลาเลิกต้องหลังเวลาเริ่ม'`
- [ ] **Step 2: test การจอง** (ห้อง A ไม่ต้องอนุมัติ capacity 30, ห้อง M `requires_approval` capacity 10, session ใน A 09:00–12:00):
  - `freeRooms` 10:00–11:00 คน 5 → มีแค่ M; คน 20 → ว่าง (M จุไม่พอ, A ไม่ว่าง)
  - `freeRooms` 12:00–13:00 คน 5 → A และ M (ติดกันไม่ชน)
  - `createBooking` A 13:00–14:00 → `{ ok: true, status: 'CONFIRMED' }`; M → `status: 'PENDING'`
  - จองซ้อน M ที่ PENDING อยู่ → `{ ok: false, error: 'ห้องนี้ไม่ว่างแล้ว' }`
  - **พร้อมกัน:** `Promise.all` สอง `createBooking` ห้องเดียวกันเวลาเดียวกัน → สำเร็จหนึ่งรายการพอดี
  - ผู้จองสถานะ PENDING หรือ SUSPENDED → `{ ok: false, error: 'บัญชีของคุณยังใช้จองไม่ได้' }`
  - ห้อง `bookable = false` → `{ ok: false, error: 'ห้องนี้ไม่เปิดให้จอง' }`
  - `cancelBooking` โดยเจ้าของก่อนเวลาเริ่ม → `'OK'` และ `freeRooms` เห็นห้องว่างอีก; ซ้ำ → `'ALREADY'`; หลังเริ่ม → `'TOO_LATE'`; คนอื่นที่เป็น requester → `'FORBIDDEN'`; booker ไม่ใส่เหตุผล → `'REASON_REQUIRED'`, ใส่ → `'OK'` และ `reason` ถูกบันทึก
- [ ] **Step 3:** run → FAIL (module not found)
- [ ] **Step 4:** implement — `createBooking` ทำใน `withTx`: ล็อกห้อง `for update`, ตรวจ requester ACTIVE, `checkSlot`, ตรวจซ้อน sessions และ bookings แล้วจึง insert; สถานะเริ่มจาก `requires_approval`
- [ ] **Step 5:** `npx vitest run tests/booking` → PASS
- [ ] **Step 6:** commit `feat: room booking rules and booking store`

---

### Task 3: อนุมัติผ่าน LINE และข้อความแจ้งผล

**Files:**
- Create: `src/booking/decide.ts`, `src/booking/notify.ts`
- Modify: `src/line/dispatcher.ts` (`handlePostback`)
- Test: `tests/booking/decide.test.ts`, `tests/booking/notify.test.ts`, `tests/line/replies.test.ts` (เพิ่มกรณี)

**Interfaces:**
- Consumes: `bookingView`, `formatSlot` (Task 2); `Notifier`, `LineDeps`
- Produces:
  - `decideBooking(db: Pool, input: { bookingId: string; approverId: string; decision: 'APPROVE' | 'REJECT'; reason?: string }, now: Date): Promise<'OK' | 'ALREADY' | 'FORBIDDEN' | 'GONE'>` — ล็อกแถวการจอง, เฉพาะ `PENDING`; approver ต้องเป็น `booker` ACTIVE ที่ campus ตรงหรือ null หรือ `admin` ACTIVE; `GONE` เมื่อไม่พบหรือเลยเวลาเริ่มแล้ว
  - `approvalCard(view: BookingView): object` — flex ที่มีห้อง วิทยาเขต เวลา (`formatSlot`) หัวข้อ จำนวนคน ผู้จอง และปุ่ม postback `action=BOOK_APPROVE&bid=<id>` (อนุมัติ, primary) และ `action=BOOK_REJECT&bid=<id>` (ปฏิเสธ)
  - `notifyApprovers(deps: LineDeps, bookingId: string): Promise<number>` — push การ์ดถึงผู้อนุมัติของวิทยาเขต (มี line_user_id, ไม่ block) คืนจำนวนที่ส่งสำเร็จ
  - `notifyRequester(deps: LineDeps, bookingId: string): Promise<void>` — ข้อความตามสถานะปัจจุบัน:
    - CONFIRMED: `จองห้อง {room} ({campus}) {slot} เรียบร้อยแล้ว`
    - PENDING: `ส่งคำขอใช้ห้อง {room} {slot} แล้ว รอผู้อนุมัติ`
    - REJECTED: `คำขอใช้ห้อง {room} {slot} ไม่ได้รับอนุมัติ` + ` เหตุผล: {reason}` เมื่อมี
    - CANCELLED: `การจองห้อง {room} {slot} ถูกยกเลิก` + ` เหตุผล: {reason}` เมื่อมี
    - EXPIRED: `คำขอใช้ห้อง {room} {slot} ไม่ได้รับการอนุมัติทันเวลา ระบบยกเลิกแล้ว`

- [ ] **Step 1: test** — `decideBooking`:
  - booker รังสิตอนุมัติห้องรังสิต → `'OK'`, สถานะ CONFIRMED, `decided_by` ตั้งแล้ว
  - booker ลำปางกับห้องรังสิต → `'FORBIDDEN'`, สถานะยัง PENDING
  - booker campus null → `'OK'`
  - **พร้อมกัน:** APPROVE กับ REJECT จากสองคน → ผลเป็น `['OK','ALREADY']` (ลำดับใดก็ได้) และสถานะสุดท้ายตรงกับคนที่ได้ OK
  - หลังเวลาเริ่ม → `'GONE'`
  - `notifyApprovers` กับ fake notifier: booker รังสิต 2 คน (หนึ่งคน block), booker ลำปาง 1 คน → push 1 ครั้ง; data ของปุ่มแรกเท่ากับ `action=BOOK_APPROVE&bid=<id>`
- [ ] **Step 2: test dispatcher** — postback `action=BOOK_APPROVE&bid=<id>` จาก line id ของ booker → reply `'อนุมัติแล้ว'` และผู้จองได้ push ข้อความ CONFIRMED; กดซ้ำ → reply `'คำขอนี้มีผู้จัดการแล้ว'`; FORBIDDEN → `'คุณไม่มีสิทธิ์อนุมัติห้องนี้'`; GONE → `'คำขอนี้หมดอายุแล้ว'`; REJECT OK → `'ปฏิเสธแล้ว'`
- [ ] **Step 3:** run → FAIL
- [ ] **Step 4:** implement; ใน `handlePostback` ตรวจ `BOOK_APPROVE`/`BOOK_REJECT` ก่อนเส้นทาง staff action เดิม หา staff ด้วย line_user_id (ไม่พบ → FORBIDDEN)
- [ ] **Step 5:** `npx vitest run tests/booking tests/line` → PASS
- [ ] **Step 6:** commit `feat: approve room bookings from LINE`

---

### Task 4: เตือนซ้ำและหมดอายุใน cron

**Files:**
- Create: `src/booking/sweep.ts`
- Modify: `src/jobs/tick.ts` (`runTick` คืน `{ stuck, summaries, bookings }`)
- Test: `tests/booking/sweep.test.ts`, แก้ `tests/jobs/tick.test.ts` และ `tests/http/cronTick.test.ts` ถ้าตรวจรูปผลลัพธ์

**Interfaces:**
- Consumes: `notifyApprovers`, `notifyRequester` (Task 3)
- Produces: `sweepBookings(deps: LineDeps, now: Date): Promise<{ reminded: number; expired: number }>`

- [ ] **Step 1: test** — การจอง PENDING สร้างเมื่อ 25 ชม.ก่อน เริ่มพรุ่งนี้ → reminded 1, `reminded_at` ตั้งแล้ว, รันซ้ำ → reminded 0; การจอง PENDING ที่ `start_at <= now` → expired 1, สถานะ EXPIRED, ผู้จองได้ข้อความ EXPIRED; CONFIRMED ที่เลยเวลาไม่ถูกแตะ
- [ ] **Step 2:** run → FAIL
- [ ] **Step 3:** implement; การเปลี่ยนสถานะใช้ `update … where status = 'PENDING' … returning id` เพื่อให้รันซ้อนกันได้ปลอดภัย และ push เฉพาะแถวที่ update ได้
- [ ] **Step 4:** `npx vitest run tests/booking tests/jobs tests/http/cronTick.test.ts` → PASS
- [ ] **Step 5:** commit `feat: remind and expire pending room bookings`

---

### Task 5: API ฝั่ง LIFF

**Files:**
- Create: `src/http/booking.ts`, `src/http/bookingInstance.ts`, `app/api/liff/book/context/route.ts`, `app/api/liff/book/register/route.ts`, `app/api/liff/book/rooms/route.ts`, `app/api/liff/book/route.ts`, `app/api/liff/book/cancel/route.ts`
- Modify: `src/http/liff.ts` — ย้าย `caller` ออกมาเป็น `export function liffCaller(channelId: string, fetchFn: typeof fetch): (req: Request) => Promise<string | null>` และใช้ในไฟล์เดิม
- Test: `tests/http/booking.test.ts`

**Interfaces:**
- Consumes: Task 2 และ 3; `LiffOptions` (ใช้ type เดิม)
- Produces: `createBookingHandlers(o: LiffOptions)` คืน `{ context, register, rooms, create, cancel }` แต่ละตัว `(req: Request) => Promise<Response>`:
  - `GET context` → `{ mode: 'register' }` (ไม่พบ line id ใน staff) | `{ mode: 'pending' }` | `{ mode: 'blocked', message: 'บัญชีของคุณถูกระงับ กรุณาติดต่อเจ้าหน้าที่' }` | `{ mode: 'ready', name: string, campuses: Campus[], mine: { id; room; campus; start; end; purpose; status }[] }` (การจองของตัวเองที่ยังไม่จบ เรียงตามเวลา)
  - `POST register { name, position, department }` → insert staff `role 'requester', status 'PENDING'` พร้อม line_user_id; 409 `'บัญชีนี้ลงทะเบียนแล้ว'` เมื่อมีอยู่แล้ว; ชื่อว่างหรือยาวเกิน 200 → 400
  - `GET rooms?campus&start&end&attendees` → `checkSlot` แล้ว `freeRooms`; ผิดกติกา → 400 พร้อมข้อความ
  - `POST create { roomId, start, end, purpose, attendees }` → `createBooking`; สำเร็จ → `defer(notifyRequester + notifyApprovers เมื่อ PENDING)` และตอบ `{ status, message }`
  - `POST cancel { bookingId }` → `cancelBooking` (ผู้จองเอง ไม่ต้องมีเหตุผล)
  - POST ทุกตัวตรวจ `origin` เหมือน `report` และทุกตัวต้องมี LIFF token (ไม่มี → 401 `'กรุณาเปิดฟอร์มจากเมนูใน LINE'`)

- [ ] **Step 1: test** (ใช้ fake `fetchFn` ตอบ token เหมือน `tests/http/liff.test.ts`): ไม่มี token → 401; ผู้ใช้ใหม่ → context `register` → register → context `pending` → POST create → 400 `'บัญชีของคุณยังใช้จองไม่ได้'`; แอดมินตั้ง ACTIVE → context `ready`; rooms เวลา 06:30 → 400; create สำเร็จ → 200 และ notifier ได้ push; origin ผิด → 403; cancel ของคนอื่น → 403
- [ ] **Step 2:** run → FAIL
- [ ] **Step 3:** implement handlers และ route (แต่ละ route เรียก `getBooking().<fn>(req)` แบบ `app/api/liff/report/route.ts`)
- [ ] **Step 4:** `npx vitest run tests/http && npm run typecheck` → PASS
- [ ] **Step 5:** commit `feat: LIFF booking API`

---

### Task 6: หน้า LIFF จองห้อง

**Files:**
- Create: `app/liff/book/page.tsx`, `app/liff/book/BookForm.tsx`
- Test: ไม่มี test อัตโนมัติ (UI) — ตรวจด้วย dev preview ตาม Step 2

**Interfaces:**
- Consumes: API ของ Task 5; env `NEXT_PUBLIC_LIFF_BOOK_ID`
- Produces: หน้า `/liff/book` ที่ใช้รูปแบบเดียวกับ `ReportForm` (init LIFF, login, ส่ง ID token เป็น Bearer, ใช้ `liff.css`)

- [ ] **Step 1:** implement สถานะของหน้า: `register` (ฟอร์ม ชื่อ ตำแหน่ง หน่วยงาน), `pending` (ข้อความ "ส่งข้อมูลแล้ว รอเจ้าหน้าที่อนุมัติบัญชี"), `blocked`, `ready` — เลือกวิทยาเขต วันที่ เวลาเริ่ม-เลิก (ตัวเลือกทีละ 30 นาที 07:00–21:00) จำนวนคน → ปุ่ม "ค้นหาห้องว่าง" → รายการห้อง (ห้องที่ต้องอนุมัติมีป้าย "ต้องรออนุมัติ") → กรอกหัวข้อ → "จอง"; ด้านล่างแสดง "การจองของฉัน" พร้อมปุ่มยกเลิก (ถามยืนยันก่อน)
- [ ] **Step 2:** `npm run dev:preview-db` แล้วเปิด `/liff/book` ใน browser pane กับ token จำลองตามที่ `scripts/dev-preview.ts` ทำกับหน้า report ตรวจครบ 4 สถานะ และการจองหนึ่งครั้งจนเห็นใน "การจองของฉัน"
- [ ] **Step 3:** `npm run typecheck && npm run build` → ผ่าน
- [ ] **Step 4:** commit `feat: LIFF room booking page`

---

### Task 7: เว็บแอดมิน — ห้อง เจ้าหน้าที่ และหน้าการจอง

**Files:**
- Modify: `src/http/admin/rooms.ts`, `app/api/admin/rooms/route.ts` (เพิ่ม `POST` → `rooms.create`), `app/admin/rooms/page.tsx`
- Modify: `src/http/admin/staff.ts`, `app/admin/staff/page.tsx`
- Create: `src/http/admin/bookings.ts`, `app/api/admin/bookings/route.ts`, `app/api/admin/bookings/[id]/decide/route.ts`, `app/api/admin/bookings/[id]/cancel/route.ts`, `app/admin/bookings/page.tsx`
- Modify: `src/http/admin/index.ts`, `src/admin/pageAccess.ts`
- Test: `tests/http/admin.test.ts` (เพิ่มกรณี), `tests/admin/pages.test.ts`

**Interfaces:**
- Consumes: `decideBooking` (Task 3), `cancelBooking` (Task 2), `notifyRequester`
- Produces:
  - rooms: `RoomInput` เพิ่ม `campus`, `kind`, `requiresApproval`, `bookable` (ตรวจค่าจาก `CAMPUSES` และสองประเภท; ผิด → 400) list คืนฟิลด์เหล่านี้ด้วย
  - staff: list คืน `department`, `campus`; PATCH รับ `campus` (null หรือค่าใน `CAMPUSES`) และ `status: 'ACTIVE'` เพื่ออนุมัติผู้สมัคร; list รองรับ `?status=PENDING`
  - `bookingHandlers(ctx)` คืน `{ list, decide, cancel }`, บทบาท `['admin', 'booker']`:
    - `GET /api/admin/bookings?from&to&status` → การจองพร้อมห้อง วิทยาเขต ผู้จอง สถานะ (ช่วงไม่เกิน 62 วันเหมือน presenters)
    - `POST /api/admin/bookings/[id]/decide { decision, reason? }` → `decideBooking` แล้ว `notifyRequester`; map ผล: OK 200, ALREADY 409, FORBIDDEN 403, GONE 410
    - `POST /api/admin/bookings/[id]/cancel { reason }` → ต้องมีเหตุผล; แล้ว `notifyRequester`
    - ทุกการเขียนเรียก `writeAudit` ด้วย action `booking.decide` / `booking.cancel`
  - PAGES เพิ่ม `{ href: '/admin/bookings', label: 'การจองห้อง', roles: ['admin', 'booker'] }` ต่อจากปฏิทิน

- [ ] **Step 1: test** — booker อนุมัติผ่าน API → 200, สถานะ CONFIRMED, มีแถว audit; staff บทบาท `staff` → 403; cancel ไม่มีเหตุผล → 400 `'กรุณาใส่เหตุผล'`; POST ห้องใหม่ campus `'กรุงเทพ'` → 400; แอดมิน PATCH staff PENDING → ACTIVE → 200; `navFor('booker')` มี `/admin/bookings`
- [ ] **Step 2:** run → FAIL
- [ ] **Step 3:** implement API แล้วหน้าเว็บด้วย `JsonForm`/`ActionButton` ที่มีอยู่: หน้าห้องมีฟอร์มเพิ่มห้องและช่องวิทยาเขต/ประเภท/ต้องอนุมัติ/เปิดให้จอง; หน้าเจ้าหน้าที่มีส่วน "รออนุมัติ" พร้อมปุ่มอนุมัติ และช่องวิทยาเขตของ booker; หน้าการจองแสดง "รออนุมัติ" ด้านบนพร้อมปุ่มอนุมัติ/ปฏิเสธ และรายการ 14 วันข้างหน้าพร้อมปุ่มยกเลิก (ถามเหตุผล)
- [ ] **Step 4:** `npx vitest run tests/http tests/admin && npm run typecheck` → PASS
- [ ] **Step 5:** commit `feat: admin pages for room bookings, rooms and pending sign-ups`

---

### Task 8: ปฏิทินและการนำเข้า Excel

หมายเหตุจากการอ่านโค้ด: ระบบแจ้งปัญหาใช้ `sessions` เฉพาะผูกคาบของวิทยากร (`src/line/reportFlow.ts`) และนับ ticket ต่อคาบในปฏิทิน ไม่มีจุดที่ค้นว่า "ใครใช้ห้องอยู่" สำหรับผู้แจ้งภายใน ข้อ "เชื่อมกับแจ้งปัญหา" ในเอกสารออกแบบจึงครอบคลุมด้วยการแสดงการจองในปฏิทินข้างตารางเรียน สรุปเช้า (`morningSummary`) ยังนับเฉพาะตารางเรียน

**Files:**
- Modify: `src/calendar/calendarData.ts`, `app/admin/calendar/CalendarView.tsx`
- Modify: `src/admin/importSchedule.ts`, `app/admin/ui.tsx` (`ImportForm` แสดงรายการชน)
- Test: `tests/calendar/calendarData.test.ts`, `tests/admin/importSchedule.test.ts`

**Interfaces:**
- Produces: `CalendarData.bookings: { id: string; roomId: string; roomLabel: string; zone: string; start: Date; end: Date; purpose: string; requester: string; status: 'PENDING' | 'CONFIRMED' }[]` (ใช้ตัวกรอง building/zone/roomId เดิม; ว่างเมื่อ `onlyStaffId`)
- Produces: `ImportResult.bookingConflicts: { row: number; roomCode: string; bookingId: string }[]`

- [ ] **Step 1: test** — calendarData คืนการจอง PENDING และ CONFIRMED ในช่วง ไม่คืน CANCELLED; import แถวที่ซ้อนการจอง CONFIRMED → แถวถูกเก็บ (`created` เพิ่ม) และ `bookingConflicts` มีหนึ่งรายการ, การจองยังอยู่
- [ ] **Step 2:** run → FAIL
- [ ] **Step 3:** implement; ในปฏิทิน การจองใช้สีเหลือง `#FFD040` ข้อความ `#3B3836` และ PENDING มีเส้นขอบประ
- [ ] **Step 4:** `npm test && npm run typecheck` → PASS ทั้งชุด
- [ ] **Step 5:** commit `feat: show room bookings on the calendar; report import clashes`

---

### Task 9: ขั้นตอนที่ผู้ใช้ทำเอง (ไม่ใช่โค้ด)

ผู้ใช้ทำเองทั้งหมด ผู้พัฒนาเขียนรายการนี้ไว้ในข้อความสรุปหลัง merge:

1. LINE Developers → channel LINE Login 2013146017 → LIFF → เพิ่ม LIFF app ใหม่ endpoint `https://tu-ticket-akarawits-projects.vercel.app/liff/book` (size Full, scope `openid profile`)
2. Vercel → เพิ่ม env `NEXT_PUBLIC_LIFF_BOOK_ID` = LIFF ID ใหม่ แล้ว redeploy
3. Rich menu ของ TULaw Helpdesk เพิ่มปุ่ม "จองห้อง" ลิงก์ `https://liff.line.me/<LIFF ID ใหม่>` (ต้องทำรูป rich menu ใหม่)
4. แอดมินกรอกห้องประชุม วิทยาเขต และ campus ของ booker เมื่อได้ข้อมูลจากผู้บริหาร
