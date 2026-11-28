# รอบ 2: ฟอร์ม LIFF, หมวดปัญหา, ลงทะเบียนวิทยากร — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ผู้แจ้งเลือกห้อง → หมวด → พิมพ์อาการ ผ่านฟอร์มใน LINE; การ์ดเจ้าหน้าที่บอกหมวด อาการ และ "สิ่งที่ต้องเตรียม"; วิทยากรภายนอกลงทะเบียนและผูกคาบได้จริง

**Architecture:** หมวดและอาการเก็บใน Neon (`categories`, `ticket_notes`). ทางแชตและทาง LIFF เรียก `submitReport` ตัวเดียวกัน ซึ่งห่อ `handleReport` (กฎวิทยากร + กันแจ้งซ้ำด้วย advisory lock) แล้วส่งการ์ดหรือยกระดับแบบเดิม. หน้า LIFF เป็นหน้า Next.js ฝั่ง client ที่ส่ง LIFF ID token ให้ API ตรวจกับ LINE verify endpoint

**Tech Stack:** Next.js 16 (App Router, Turbopack), TypeScript NodeNext, pg, vitest + embedded-postgres, `@line/liff`, `@line/bot-sdk` เดิม

**Spec:** `docs/superpowers/specs/2026-11-28-round2-liff-categories-design.md` (อ้างรอบ 1: `docs/superpowers/specs/2026-11-28-vercel-line-login-admin-design.md`)

## Global Constraints

- Import ภายในใช้นามสกุล `.js`; subpath ของ Next ใช้ `.js` (`next/navigation.js`) ยกเว้น `next/font/google`
- ข้อความที่ผู้ใช้เห็นเป็นภาษาไทย; สีคณะ #800020 / #6B0F22 / #3B3836 / #FFD040 (เน้นเท่านั้น) / #FFFFFF; ฟอนต์ Anuphan
- อาการ: ตัดช่องว่างหัวท้าย, 1–500 ตัวอักษร
- ข้อความอาการลบเมื่ออายุเกิน 90 วัน และเมื่อผู้แจ้ง unsend ข้อความแชตนั้น
- งาน "เปิดอยู่" = status ไม่ใช่ `RESOLVED`, `CLOSED`, `CANCELLED`
- หมวดตั้งต้น (code → label): `computer` → คอมพิวเตอร์, `facility` → facility, `internet` → internet, `other` → อื่น ๆ; `bring` ว่างทั้งหมด
- ห้ามเรียก `liff.sendMessages`
- ทุกการเขียนจากเว็บแอดมินลง `admin_audit` ผ่าน `writeAudit`; ทุก endpoint แอดมินผ่าน `guard`
- รัน vitest ทีละไฟล์ (`npx vitest run <file>`); ชุดเต็ม `npm test`

## Review Focus

1. **ผู้แจ้งสองคนกดส่งห้องเดียวกัน หมวดเดียวกันพร้อมกัน**: ได้งานเดียว, อาการสอง note, เจ้าหน้าที่ได้การ์ดใบเดียว (Task 2)
2. **ID token ปลอม หมดอายุ หรือออกให้ช่องอื่น หรือไม่มี header**: API LIFF ตอบ 401 และไม่สร้างงาน (Task 4)
3. **วิทยากรใช้ฟอร์มเลือกห้องที่ไม่ใช่ของตน หรือวันที่ไม่มีคาบ**: ถูกปฏิเสธด้วยข้อความเดียวกับทางแชต (Task 4)
4. **unsend ข้อความที่ถูกรวมเข้างานเดิม**: ลบเฉพาะ note นั้น งานและ note อื่นอยู่ครบ (Task 2)
5. **นำเข้าตารางเรียนซ้ำหลังมอบคาบให้วิทยากร** และ **LINE เดียวกันพยายามผูกเป็นทั้ง staff และวิทยากร**: การมอบคาบยังอยู่; ผูกซ้ำได้ LINE_ID_TAKEN (Task 6)

---

### Task 1: ตารางหมวด อาการ และลิงก์ผูกบัญชีวิทยากร

**Files:**
- Create: `db/migrations/0003_round2.sql`, `src/reports/categories.ts`
- Test: `tests/db/migration0003.test.ts`, `tests/reports/categories.test.ts`

**Interfaces:**
- Produces:
  - ตาราง `categories(code text primary key, label text not null, bring text[] not null default '{}', sort_order int not null default 0, active boolean not null default true)` + 4 แถวตาม Global Constraints (sort 1–4, `other` ท้ายสุด)
  - ตาราง `ticket_notes(id uuid pk default gen_random_uuid(), ticket_id uuid not null references tickets, reporter_line_id text not null, text text not null check (char_length(text) between 1 and 500), line_message_id text, created_at timestamptz not null default now())` + index `(ticket_id, created_at)` และ unique partial index บน `line_message_id` where not null
  - `staff_link_codes`: `staff_id` เป็น nullable, เพิ่ม `presenter_id uuid references external_presenters`, check `num_nonnulls(staff_id, presenter_id) = 1`
  - `export const OTHER_CATEGORY = 'other'`
  - `export interface Category { code: string; label: string; bring: string[]; sortOrder: number; active: boolean }`
  - `export async function listCategories(db: Queryable, opts?: { activeOnly?: boolean }): Promise<Category[]>` (เรียงตาม sort_order, code)
  - `export function matchCategory(categories: Category[], word: string): string | null` — ตรงกับ `code` หรือ `label` ของหมวดที่ active แบบไม่สนตัวพิมพ์ คืน code
  - `export function categoryLabel(categories: Category[], code: string): string` — ไม่พบคืน `code` เดิม (งานเก่าเช่น `MIC`)

- [ ] **Step 1: เขียนเทสต์ที่ล้มเหลว**
  - `migration seeds the four categories in order` → `listCategories` คืน code `['computer','facility','internet','other']`
  - `a note longer than 500 characters is refused by the database`
  - `a link code must belong to exactly one of staff or presenter` (insert ที่มีทั้งสองหรือไม่มีเลย → error)
  - `matchCategory matches code or label case-insensitively and ignores inactive categories`: `'Internet'`→`'internet'`, `'คอมพิวเตอร์'`→`'computer'`, `'MIC'`→`null`, หมวดที่ `active=false` → `null`
  - `categoryLabel falls back to the raw code`: `'MIC'`→`'MIC'`
- [ ] **Step 2:** `npx vitest run tests/db/migration0003.test.ts` และ `tests/reports/categories.test.ts` → FAIL (ไม่มีตาราง/โมดูล)
- [ ] **Step 3:** เขียน migration และ `src/reports/categories.ts`
- [ ] **Step 4:** รันสองไฟล์ → PASS; รัน `tests/auth/linkCodes.test.ts` → ยัง PASS
- [ ] **Step 5:** commit `feat: add categories, ticket notes and presenter link codes`

### Task 2: แจ้งเรื่องพร้อมหมวดและอาการ, กันแจ้งซ้ำ, unsend และลบอายุ 90 วัน

**Files:**
- Modify: `src/line/reportFlow.ts`, `src/line/dispatcher.ts`, `src/jobs/tick.ts`
- Create: `src/reports/submit.ts`, `src/reports/parseText.ts`
- Test: `tests/line/reportFlow.test.ts` (เพิ่ม), `tests/reports/parseText.test.ts` (ใหม่), `tests/line/replies.test.ts` (เพิ่มกรณีแชต), `tests/jobs/tick.test.ts` (เพิ่ม)

**Interfaces:**
- Consumes: Task 1 (`listCategories`, `matchCategory`, `OTHER_CATEGORY`, `ticket_notes`)
- Produces:
  - `ReportInput` เพิ่ม `description: string; lineMessageId?: string`; `handleReport(db: Pool, input)` (เปลี่ยนจาก Queryable เพราะต้องใช้ transaction)
  - `ReportResult` = `{kind:'TICKET'; ticketId}` | `{kind:'DUPLICATE'; ticketId}` | `{kind:'REJECTED'; reason; message}`
  - ลำดับใน `handleReport`: ตรวจกฎวิทยากร → `withTx`: `pg_advisory_xact_lock(hashtext(room_id || ':' || category))` → หางานเปิดของห้อง+หมวด → มี: insert note, คืน DUPLICATE → ไม่มี: `createTicketFromReport` + note แรก, คืน TICKET
  - `export interface ReportOutcome { kind: 'TICKET' | 'DUPLICATE' | 'REJECTED'; message: string; followUp: () => Promise<void> }`
  - `export async function submitReport(deps: LineDeps, input: Omit<ReportInput,'today'>, roomLabel: string): Promise<ReportOutcome>` — TICKET+มีคนรับ: message `รับเรื่องแล้ว ห้อง ${roomLabel} กำลังแจ้งเจ้าหน้าที่เวร`, followUp = `pushAssignment`; TICKET ไม่มีคน: เรียก `notifyEscalation` ก่อน แล้ว message ตามข้อความเดิมสองแบบใน dispatcher; DUPLICATE: `มีผู้แจ้งเรื่องนี้แล้ว เจ้าหน้าที่กำลังดำเนินการ`; REJECTED: message ของ handleReport; followUp เป็น no-op ยกเว้นกรณีแรก
  - `export function parseReportText(body: string, categories: Category[]): { roomCode: string; category: string; description: string; urgent: boolean } | null` — รูปแบบ `แจ้ง <รหัสห้อง> [หมวด] <อาการ…> [ด่วน]`; คำแรกหลังรหัสห้อง match หมวดได้ → หมวดนั้นและที่เหลือเป็นอาการ; ไม่ได้ → `other` และทั้งหมดเป็นอาการ; อาการว่างหลังตัด → ใช้ label ของหมวดเป็นอาการ; อาการเกิน 500 → ตัดที่ 500
  - dispatcher: ใช้ `parseReportText` แทน `REPORT_PATTERN`; ส่ง `lineMessageId = event.message.id`; reply `outcome.message` แล้ว `await outcome.followUp()`; ข้อความช่วยเหลือเมื่อพิมพ์ผิด: `กดเมนู "แจ้งปัญหาห้อง" เพื่อแจ้งปัญหา หรือพิมพ์: แจ้ง <รหัสห้อง> <หมวด> <อาการ> [ด่วน] เช่น "แจ้ง LAW-205 internet เน็ตหลุดทั้งห้อง"`
  - unsend: `delete from ticket_notes where line_message_id = $1` (แก้ comment เดิมที่บอกว่าไม่เก็บข้อความ)
  - tick: ลบ `ticket_notes` ที่ `created_at` เก่ากว่า 90 วัน ในฟังก์ชันลบ log เดิม

- [ ] **Step 1: เขียนเทสต์ที่ล้มเหลว**
  - `a second report for the same room and category while the first is open adds a note, not a ticket` → DUPLICATE, 1 ticket, 2 notes
  - `two reports at the same moment create one ticket (Review Focus 1)` → `Promise.all` สองคำขอ: 1 ticket, 2 notes
  - `a report after the earlier ticket is RESOLVED opens a new ticket`
  - `a different category in the same room opens its own ticket`
  - `a presenter outside their room is rejected before any note is written` → 0 notes
  - `parseReportText`: `'แจ้ง LAW-205 internet เน็ตหลุดทั้งห้อง'` → `{roomCode:'LAW-205', category:'internet', description:'เน็ตหลุดทั้งห้อง', urgent:false}`; `'แจ้ง LAW-205 MIC เสียง ด่วน'` → `{category:'other', description:'MIC เสียง', urgent:true}`; `'แจ้ง LAW-205 internet'` → description `'internet'`; `'สวัสดี'` → `null`; อาการ 600 ตัว → ยาว 500
  - dispatcher: `the chat command replies รับเรื่องแล้ว and pushes the card`, `a duplicate in chat replies มีผู้แจ้งเรื่องนี้แล้ว and pushes nothing`
  - `unsend removes only that note (Review Focus 4)`
  - tick: `notes older than 90 days are deleted; newer ones and the ticket stay`
- [ ] **Step 2:** รันไฟล์เทสต์ทั้งสี่ → FAIL (ไฟล์ที่ทดสอบ webhook แบบเต็มคือ `tests/http/webhook.test.ts` ใช้สำหรับกรณี unsend)
- [ ] **Step 3:** เขียนโค้ดตาม Interfaces; ปรับเทสต์เดิมที่เรียก `handleReport` ให้ส่ง `description`
- [ ] **Step 4:** รันไฟล์ที่แก้ทั้งหมด + `tests/e2e/http.test.ts` → PASS
- [ ] **Step 5:** commit `feat: report with category and symptom, merge duplicate reports`

### Task 3: การ์ดงาน ข้อความยกระดับ และกระดานงานแสดงหมวด อาการ สิ่งที่ต้องเตรียม

**Files:**
- Modify: `src/line/flex.ts`, `src/line/notifier.ts`, `src/line/dispatcher.ts` (`notifyEscalation`), `src/admin/boards.ts`, `app/admin/page.tsx`
- Test: `tests/line/flex.test.ts`, `tests/line/notifier.test.ts`, `tests/admin/pages.test.ts` (กรณี `openTickets`)

**Interfaces:**
- Consumes: Task 1 `categoryLabel`, `listCategories`; Task 2 `ticket_notes`
- Produces:
  - `export async function ticketSummary(db: Queryable, ticketId: string): Promise<{ categoryLabel: string; bring: string[]; firstNote: string | null; extraNotes: number }>` ใน `src/reports/categories.ts`
  - `TicketView` เพิ่ม `categoryLabel: string; description: string | null; bring: string[]; extraNotes: number` (ลบ `category`)
  - การ์ด: บรรทัด `หมวด: <label>`, `อาการ: <firstNote>` (+ ` (+ อีก N รายการ)` เมื่อ extraNotes > 0), หัวข้อ `สิ่งที่ต้องเตรียม` และรายการ `• <item>` ทีละบรรทัด เฉพาะเมื่อ `bring` ไม่ว่าง
  - ข้อความยกระดับ: `งานถูกยกระดับ ห้อง <อาคาร> <ห้อง> (<label>[, ด่วน]) อาการ: <firstNote ตัดที่ 80> …` (ส่วนท้ายเดิมคงไว้)
  - `OpenTicketRow` เพิ่ม `categoryLabel: string; description: string | null` (ตัดที่ 80)

- [ ] **Step 1: เขียนเทสต์ที่ล้มเหลว**
  - `the card shows category, symptom and the bring list`
  - `the card omits the bring heading when the list is empty`
  - `the card notes extra symptoms as (+ อีก 1 รายการ)`
  - `a card stays valid with a 500-character symptom` (ทุก text component มี `wrap: true`; altText ≤ 400)
  - `escalation text includes the category label and the first symptom`
  - `open tickets list shows category label and a symptom cut to 80 characters`; `an old free-text category shows as-is`
- [ ] **Step 2:** รัน → FAIL
- [ ] **Step 3:** เขียนโค้ด; หน้า `/admin` เพิ่มคอลัมน์ "หมวด" และ "อาการ"
- [ ] **Step 4:** รันไฟล์เทสต์ + `npx tsc -p tsconfig.json --noEmit` → PASS
- [ ] **Step 5:** commit `feat: show category, symptom and bring list on cards and boards`

### Task 4: API ของฟอร์ม LIFF

**Files:**
- Modify: `src/auth/lineLogin.ts`
- Create: `src/http/liff.ts`, `src/http/liffInstance.ts`, `app/api/liff/context/route.ts`, `app/api/liff/report/route.ts`
- Test: `tests/http/liff.test.ts`

**Interfaces:**
- Consumes: Task 1 `listCategories`; Task 2 `submitReport`
- Produces:
  - `export async function verifyLiffIdToken(channelId: string, idToken: string, fetchFn: typeof fetch): Promise<{ lineUserId: string }>` — POST verify endpoint ด้วย `client_id`; ไม่ตรวจ nonce (LIFF ไม่ให้กำหนด); ไม่ ok หรือไม่มี `sub` → throw
  - `export function createLiffHandlers(o: { getDeps: () => LineDeps; channelId: string; fetchFn?: typeof fetch; now?: () => Date }): { context(req: Request): Promise<Response>; report(req: Request): Promise<Response> }`
  - ทั้งสอง: อ่าน `Authorization: Bearer <token>`; ไม่มีหรือ verify ไม่ผ่าน → 401 `{error:'กรุณาเปิดฟอร์มจากเมนูใน LINE'}`
  - `context` → 200 `{ mode: 'internal' | 'presenter', rooms: {id, code}[], suggestedRoomId: string | null, categories: {code,label}[] }`; วิทยากร APPROVED: `rooms` = ห้องที่มีคาบของเขาวันนี้ (วันที่กรุงเทพ), suggested = ห้องของคาบที่ใกล้เวลาปัจจุบันที่สุด; วิทยากร PENDING/SUSPENDED → 200 `{ mode:'blocked', message }` ใช้ข้อความ NOT_APPROVED เดิม (SUSPENDED ใช้ `บัญชีวิทยากรของคุณถูกระงับ กรุณาติดต่อเจ้าหน้าที่`)
  - `report` body `{ roomId: string, category: string, description: string, urgent: boolean }`; roomId ไม่ใช่ uuid/ไม่มีจริง, category ไม่ active, description หลังตัดว่างหรือเกิน 500 → 400 พร้อมข้อความไทย; ผ่าน → `submitReport` → 200 `{ kind, message }` แล้ว `waitUntil(outcome.followUp())` (inject ผ่าน `defer` เหมือน webhook)
  - Origin: `report` ต้องมี Origin = APP_BASE_URL (เหมือน requireUser)

- [ ] **Step 1: เขียนเทสต์ที่ล้มเหลว** (fake `fetchFn` ตอบ `{sub:'U1'}` หรือ 400)
  - `no token, a token LINE rejects, or a token with no sub answers 401 and creates nothing (Review Focus 2)`
  - `context lists all rooms for an internal reporter`
  - `context lists only today's rooms for an approved presenter, suggesting the nearest class`
  - `context tells a pending or suspended presenter why`
  - `report creates a ticket with its note and pushes a card`
  - `report from a presenter for another room is rejected with the chat message (Review Focus 3)`
  - `report validates room, category and symptom length` (501 ตัว → 400; หมวด `MIC` → 400)
  - `a duplicate through the form answers มีผู้แจ้งเรื่องนี้แล้ว`
- [ ] **Step 2:** `npx vitest run tests/http/liff.test.ts` → FAIL
- [ ] **Step 3:** เขียนโค้ด; route ใช้ `waitUntil` จาก `@vercel/functions` และ `requiredEnv('LINE_LOGIN_CHANNEL_ID')`
- [ ] **Step 4:** → PASS
- [ ] **Step 5:** commit `feat: add LIFF report API`

### Task 5: หน้าฟอร์ม LIFF

**Files:**
- Create: `app/liff/report/page.tsx`, `app/liff/report/ReportForm.tsx`, `app/liff/liff.css`, `src/liff/form.ts`
- Modify: `package.json` (เพิ่ม `@line/liff`), `.env.example` (`NEXT_PUBLIC_LIFF_ID`)
- Test: `tests/liff/form.test.ts`

**Interfaces:**
- Consumes: Task 4 response shapes
- Produces:
  - `export function filterRooms(rooms: {id: string; code: string}[], query: string): {id: string; code: string}[]` — ไม่สนตัวพิมพ์และขีด (`law205` เจอ `LAW-205`), สูงสุด 20
  - `export function validateForm(f: { roomId: string | null; category: string | null; description: string }): string | null` — คืนข้อความไทยของข้อผิดพลาดแรก หรือ `null`
  - ลำดับหน้า: `liff.init({ liffId: process.env.NEXT_PUBLIC_LIFF_ID })` → ไม่ได้ login → `liff.login()` → `GET /api/liff/context` → แสดงฟอร์ม (ช่องค้นห้อง, ปุ่มหมวดแบบ toggle, textarea + ตัวนับ `n/500`, checkbox `ด่วน — เรียนต่อไม่ได้`, ปุ่ม `ส่งเรื่อง` ปิดระหว่างส่ง) → ผลลัพธ์แสดง `message` และปุ่ม `ปิด` (`liff.closeWindow()`); `mode:'blocked'` แสดงเฉพาะข้อความ
  - มือถือเป็นหลัก ปุ่มสูงอย่างน้อย 44px สีตาม Global Constraints

- [ ] **Step 1: เขียนเทสต์ที่ล้มเหลว**: `filterRooms` (`'law205'`→`LAW-205`, ว่าง→20 แรก), `validateForm` (ไม่เลือกห้อง → `กรุณาเลือกห้อง`, ไม่เลือกหมวด → `กรุณาเลือกหมวดปัญหา`, อาการว่าง → `กรุณาพิมพ์อาการ`, 501 ตัว → `อาการยาวเกิน 500 ตัวอักษร`)
- [ ] **Step 2:** → FAIL
- [ ] **Step 3:** `npm i @line/liff`; เขียน `src/liff/form.ts` และหน้า
- [ ] **Step 4:** เทสต์ PASS; `npx next build` ผ่าน; เปิด `/liff/report` ใน Browser pane ด้วย preview DB (LIFF จะ init ไม่ได้นอก LINE: ตรวจว่าหน้าแสดงข้อความ `กรุณาเปิดฟอร์มจากเมนูใน LINE` ไม่ใช่หน้าขาว)
- [ ] **Step 5:** commit `feat: add LIFF report form`

### Task 6: ลงทะเบียนวิทยากรภายนอกและมอบคาบ

**Files:**
- Modify: `src/auth/linkCodes.ts`, `src/http/auth.ts`, `src/http/admin/presenters.ts`, `src/http/admin/index.ts`, `src/admin/pageAccess.ts`, `app/admin/presenters/page.tsx`
- Create: routes `app/api/admin/presenters/[id]/route.ts` (PATCH), `app/api/admin/presenters/[id]/link-code/route.ts`, `app/api/admin/presenters/[id]/sessions/route.ts` (GET, POST, DELETE)
- Test: `tests/auth/linkCodes.test.ts`, `tests/http/admin.test.ts`, `tests/http/auth.test.ts`, `tests/admin/importSchedule.test.ts`

**Interfaces:**
- Consumes: Task 1 `staff_link_codes.presenter_id`
- Produces:
  - `createLinkCode(db, target: { staffId: string } | { presenterId: string }, now)` (แก้ผู้เรียกเดิม) — ยกเลิกลิงก์เก่าที่ยังไม่ใช้ของเป้าหมายเดียวกัน
  - `consumeLinkCode` คืน `{ result: LinkResult; kind: 'staff' | 'presenter' | null }`; presenter: ตั้ง `line_user_id` และ `status = 'APPROVED'`; `LINE_ID_TAKEN` เมื่อ LINE นี้อยู่ใน staff **หรือ** external_presenters แถวอื่น
  - callback: kind `presenter` + LINKED → หน้า `ผูกบัญชีวิทยากรเรียบร้อยแล้ว` / `แจ้งปัญหาห้องได้จากเมนู "แจ้งปัญหาห้อง" ใน LINE OA ของคณะ ในวันที่มีคาบของคุณ` และไม่ออก session
  - presenter handlers: `create` (POST `/api/admin/presenters` `{name, contact?}` → PENDING), `update` (PATCH `{status: 'APPROVED'|'SUSPENDED', name?, contact?}`), `linkCode`, `sessions` (GET `?from&to` คาบในช่วง ≤ 2 เดือน พร้อมห้อง หลักสูตร ผู้สอน และ presenter ปัจจุบัน), `assignSession` (POST `{sessionId}`), `unassignSession` (DELETE `{sessionId}` — ล้างเฉพาะเมื่อเป็นของวิทยากรนี้); สิทธิ์ `['admin','coordinator']`; ทุกการเขียนลง audit
  - `PAGES` วิทยากร roles → `['admin','coordinator']`
  - หน้าวิทยากร: ฟอร์มเพิ่ม, ตารางวิทยากร (สถานะ, ผูก LINE แล้วหรือยัง), ปุ่ม `สร้างลิงก์ผูกบัญชี`, `ระงับ`/`อนุมัติอีกครั้ง`, ส่วน "คาบ" เลือกวันที่ (ค่าเริ่ม 14 วันข้างหน้า) แสดงคาบพร้อมปุ่ม `มอบให้วิทยากรนี้`/`เอาออก`

- [ ] **Step 1: เขียนเทสต์ที่ล้มเหลว**
  - `a presenter link code links the presenter and approves them`
  - `a LINE account linked to staff cannot be linked as a presenter, and the reverse (Review Focus 5)`
  - `the callback for a presenter link shows the presenter page and sets no session cookie`
  - `coordinators add, suspend and reinstate presenters; staff role gets 403`
  - `assigning a session sets external_presenter_id; unassigning another presenter's session changes nothing`
  - `the session list refuses ranges longer than 2 months`
  - `re-importing the schedule keeps a session's presenter (Review Focus 5)`
  - `a suspended presenter's report is rejected` (ผ่าน `handleReport`)
- [ ] **Step 2:** รัน → FAIL
- [ ] **Step 3:** เขียนโค้ดและหน้า
- [ ] **Step 4:** รันไฟล์ที่แก้ + `tests/http/auth.test.ts` → PASS
- [ ] **Step 5:** commit `feat: register external presenters and assign their classes`

### Task 7: หน้าหมวดปัญหาและ KPI ตามหมวด

**Files:**
- Create: `src/http/admin/categories.ts`, `app/api/admin/categories/route.ts`, `app/api/admin/categories/[code]/route.ts`, `app/admin/categories/page.tsx`
- Modify: `src/http/admin/index.ts`, `src/admin/pageAccess.ts`, `src/kpi/metrics.ts`, `app/admin/me/page.tsx`, `app/admin/ui.tsx` (field type `lines`)
- Test: `tests/http/admin.test.ts`, `tests/kpi/metrics.test.ts`, `tests/admin/pages.test.ts`

**Interfaces:**
- Consumes: Task 1
- Produces:
  - category handlers: `list` (MANAGERS), `create` (admin; `{code, label, bring?, sortOrder?}`, code `^[a-z0-9_-]{1,32}$` ไม่ซ้ำ), `update` (admin; PATCH `{label?, bring?, sortOrder?, active?}`; `bring` แต่ละรายการตัดช่องว่าง ตัดรายการว่าง สูงสุด 20 รายการ รายการละ ≤ 80 ตัว); ไม่มี delete; `other` ปิดไม่ได้ (400)
  - `PAGES` เพิ่ม `{ href: '/admin/categories', label: 'หมวดปัญหา', roles: MANAGERS }` ก่อน "นำเข้าตารางเรียน"
  - JsonForm field type `lines`: textarea, ส่งเป็น array บรรทัดละรายการ
  - `export async function doneByCategory(db: Queryable, staffId: string, from: Date, to: Date): Promise<{ label: string; count: number }[]>` — นับ assignment ที่ `done_at` ในช่วง ต่อหมวดของ ticket; category ที่ไม่มีในตาราง `categories` นับเป็น label ของ `other`
  - หน้า KPI ของฉัน: ตาราง "งานที่ปิดได้ตามหมวด"

- [ ] **Step 1: เขียนเทสต์ที่ล้มเหลว**
  - `admins edit a category's bring list; coordinators can only read`
  - `the bring list is trimmed, blank lines dropped, and capped at 20 items`
  - `the other category cannot be switched off`
  - `a new category code must match the pattern and be unique`
  - `doneByCategory counts old free-text categories as อื่น ๆ`
  - `the categories page is in the menu for managers only`
- [ ] **Step 2:** → FAIL
- [ ] **Step 3:** เขียนโค้ดและหน้า
- [ ] **Step 4:** → PASS; `npx next build`; ตรวจหน้า `/admin/categories`, `/admin/presenters`, `/admin` ใน Browser pane ด้วย preview DB (อัปเดต `scripts/dev-preview.ts` ให้มี note, bring list และวิทยากร APPROVED หนึ่งคนพร้อมคาบ)
- [ ] **Step 5:** commit `feat: add category admin and KPI by category`

### Task 8: เอกสารและตรวจทั้งระบบ

**Files:**
- Modify: `docs/runbook.md`, `docs/superpowers/specs/2026-11-28-vercel-line-login-admin-design.md` (ข้อ 17 unsend), `.env.example`
- Test: `tests/e2e/http.test.ts` (เพิ่ม)

- [ ] **Step 1: เขียนเทสต์**: `LIFF report → card shows the bring list → a second reporter's form report merges → the substitute accepts` ผ่าน handler จริงของ LIFF และ cron tick
- [ ] **Step 2:** รัน (เทสต์นี้ใช้โค้ดจาก Task 2–4 ที่เสร็จแล้ว อาจผ่านตั้งแต่ครั้งแรก — บันทึกเป็น ruling)
- [ ] **Step 3:** runbook: หัวข้อใหม่ "LIFF และ Rich Menu" (สามขั้นในสเปคข้อ 5), `NEXT_PUBLIC_LIFF_ID` ใน Vercel, ขั้นตรวจหลังติดตั้ง (กรอก bring list ของ internet, แจ้งผ่านเมนู, ดูการ์ด, ลงทะเบียนวิทยากรทดสอบ); สเปครอบ 1 ข้อ 17: แก้ประโยค unsend ให้ตรงกับการเก็บ `ticket_notes` 90 วัน
- [ ] **Step 4:** `npx tsc -p tsconfig.json --noEmit`, `npx next build`, `npm test` → ผ่านทั้งหมด
- [ ] **Step 5:** commit `docs: add LIFF setup to runbook`
