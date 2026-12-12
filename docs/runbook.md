# Runbook: ระบบแจ้งปัญหาห้องเรียน (Vercel + Neon + Cloudflare)

เอกสารนี้คือขั้นตอนติดตั้งและตรวจระบบรอบ 1 ทั้งหมดทำผ่านหน้าเว็บของผู้ให้บริการแต่ละราย ค่าลับทุกตัวใส่ในหน้า Environment Variables / Secrets เท่านั้น ห้ามใส่ลงในโค้ดหรือ git

## 1. ภาพรวม

| ส่วน | อยู่ที่ไหน | หน้าที่ |
|---|---|---|
| เว็บแอป (Next.js) | Vercel | webhook ของ LINE, LINE Login, เว็บแอดมิน, ลิงก์ปฏิทิน ICS |
| ฐานข้อมูล | Neon (PostgreSQL) | ข้อมูลทั้งหมด |
| นาฬิกา | Cloudflare Worker (`cron-worker/`) | เรียก `POST /api/cron/tick` ทุก 1 นาที 07:00–21:00 น. |
| โค้ด | GitHub | Vercel deploy อัตโนมัติ, GitHub Actions รันเทสต์และ migration |

## 2. Neon
1. สร้าง project และ database (Neon ใช้ UTF8 อยู่แล้ว)
2. คัดลอก **pooled** connection string (ชื่อ host มีคำว่า `-pooler`) ไว้เป็น `DATABASE_URL`
3. รัน migration ครั้งแรกจากเครื่อง:
   ```powershell
   $env:DATABASE_URL="<pooled connection string>"; npm run migrate
   ```
   หลังจากนั้น GitHub Actions จะรัน migration ให้เองทุกครั้งที่ push เข้า `main`

## 3. GitHub
1. push โค้ดขึ้น repository
2. Settings → Environments → สร้าง environment ชื่อ `production` แล้วเพิ่ม secret `DATABASE_URL`
3. ตรวจว่า workflow **CI** ผ่าน (type check, tests, build)

## 4. Vercel
1. Import repository จาก GitHub (framework: Next.js ตรวจเจอเอง)
2. ใส่ Environment Variables ตาม `.env.example` ให้ครบ: `DATABASE_URL`, `APP_BASE_URL`, `LINE_CHANNEL_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN`, `LINE_LOGIN_CHANNEL_ID`, `LINE_LOGIN_CHANNEL_SECRET`, `SESSION_SECRET`, `CRON_SECRET`, `FEED_SECRET`, `NEXT_PUBLIC_LIFF_ID` (ได้จากขั้น 5.1 ด้านล่าง ใส่แล้วต้อง deploy ใหม่ เพราะค่านี้ถูกฝังในหน้าเว็บตอน build)
3. Deploy แล้วจด URL ของแอป ใช้เป็น `APP_BASE_URL` (ถ้าเปลี่ยนโดเมนภายหลัง ต้องแก้ค่านี้และ URL ใน LINE ด้วย)
4. ตรวจเงื่อนไขแพ็กเกจ Vercel ว่ารองรับการใช้งานขององค์กร

## 5. LINE (ตั้งค่าในคอนโซล ตามเอกสาร LINE ที่อ่านไว้ในสเปคข้อ 17)
1. ใช้ **provider เดียว** สำหรับช่อง Messaging API (LINE OA ของคณะ) และช่อง LINE Login มิฉะนั้น user ID ของสองช่องจะไม่ตรงกัน
2. ช่อง Messaging API → แท็บ **Messaging API**
   - Webhook URL: `<APP_BASE_URL>/api/line/webhook` แล้วกด **Verify** (ต้องได้ Success)
   - เปิด **Use webhook**
   - เปิด **Webhook redelivery** (ระบบกัน event ซ้ำด้วย `webhookEventId` แล้ว)
   - ออก channel access token ใส่เป็น `LINE_CHANNEL_ACCESS_TOKEN` และคัดลอก channel secret เป็น `LINE_CHANNEL_SECRET`
3. LINE Official Account Manager → ตั้งค่าการตอบกลับ: **ปิดข้อความตอบกลับอัตโนมัติ** ให้ระบบเป็นผู้ตอบ
4. ช่อง LINE Login → แท็บ **LINE Login**: Callback URL `<APP_BASE_URL>/auth/line/callback`
5. ช่อง LINE Login → **Basic settings → Linked LINE Official Account**: เลือก LINE OA ของคณะ (ผู้ตั้งค่าต้องเป็นผู้ดูแลทั้งช่องและ OA) เพื่อให้หน้าล็อกอินชวนเพิ่มเพื่อน OA
6. ไม่ต้องขอสิทธิ์อีเมล ระบบใช้แค่ `openid profile`
7. ตรวจว่าช่อง LINE Login เปิดใช้งาน (Published) เพื่อให้เจ้าหน้าที่ทุกคนล็อกอินได้ ไม่ใช่เฉพาะผู้พัฒนา
8. คนที่ล็อกอินจะได้ข้อความแจ้งเตือนการล็อกอินจาก LINE ซึ่งเป็นพฤติกรรมของ LINE เอง

## 5.1 ฟอร์มแจ้งปัญหา (LIFF) และ Rich Menu
1. ช่อง LINE Login → แท็บ **LIFF** → **Add**
   - Size: **Tall**
   - Endpoint URL: `<APP_BASE_URL>/liff/report`
   - Scopes: `openid` และ `profile`
   - Add friend option (Bot link feature): **On (Aggressive)**
2. คัดลอก **LIFF ID** ใส่เป็น `NEXT_PUBLIC_LIFF_ID` ใน Vercel แล้ว deploy ใหม่
3. LINE Official Account Manager → **Rich menu** → สร้างเมนูที่มีปุ่ม **แจ้งปัญหาห้อง** เลือก action เป็นลิงก์ `https://liff.line.me/<LIFF ID>` แล้วเปิดใช้งานเมนู
4. ฟอร์มไม่ส่งข้อความเข้าแชต (กันการแจ้งซ้ำทาง webhook) ผู้แจ้งจะเห็นผลบนหน้าฟอร์มเอง คำสั่งพิมพ์ `แจ้ง <รหัสห้อง> <หมวด> <อาการ> [ด่วน]` ยังใช้ได้เป็นทางสำรอง

## 6. Cloudflare Worker (นาฬิกา)
1. แก้ `cron-worker/wrangler.toml` ให้ `TICK_URL = "<APP_BASE_URL>/api/cron/tick"`
2. จากโฟลเดอร์ `cron-worker/`:
   ```powershell
   npx wrangler deploy
   ```
   ```powershell
   npx wrangler secret put CRON_SECRET
   ```
   ค่า `CRON_SECRET` ต้องเท่ากับที่ใส่ใน Vercel
3. Cron ตั้งไว้ `* 0-13 * * *` และ `0-15 14 * * *` (UTC) = ทุกนาที 07:00–21:15 น. เวลาไทย
   - เวรต้องอยู่ระหว่าง 07:00–21:00 น. ในวันเดียวกัน (หน้า **เวร** จะไม่รับเวรนอกช่วงนี้) 15 นาทีท้ายมีไว้ให้งานที่แจ้งก่อน 21:00 ส่งต่อหรือยกระดับได้ ไม่ค้างถึงเช้า
   - นอกเวลาเวร ถ้ามีคนแจ้ง ระบบจะแจ้งผู้ประสานงานทันที

## 7. แอดมินคนแรก
```powershell
$env:DATABASE_URL="<connection string>"; $env:APP_BASE_URL="<APP_BASE_URL>"; npm run seed:admin -- --name "ชื่อแอดมิน"
```
สคริปต์จะพิมพ์ลิงก์ผูกบัญชี ให้แอดมินเปิดลิงก์นั้นในโทรศัพท์ที่มี LINE ภายใน 7 วัน (ใช้ได้ครั้งเดียว) จากนั้นแอดมินเพิ่มเจ้าหน้าที่คนอื่นและสร้างลิงก์ผูกบัญชีให้แต่ละคนได้จากหน้า **เจ้าหน้าที่**

## 8. ตรวจหลังติดตั้ง
1. เปิด `<APP_BASE_URL>/admin` ต้องพาไปหน้า LINE Login และกลับมาที่หน้า **งานที่เปิดอยู่**
2. หน้า **ห้อง**: เพิ่มห้อง เช่น อาคาร `LAW` เลขห้อง `205` โซน `LAW-2`
3. หน้า **เวร**: เพิ่มเวรของเจ้าหน้าที่ที่ผูกบัญชีแล้ว ให้ครอบคลุมเวลาปัจจุบันในโซน `LAW-2`
4. หน้า **หมวดปัญหา**: กรอก "สิ่งที่ต้องเตรียม" ของหมวด internet เช่น สาย LAN, เราเตอร์สำรอง (บรรทัดละรายการ)
5. จากบัญชี LINE อีกบัญชี (เพิ่มเพื่อน OA แล้ว) กดเมนู **แจ้งปัญหาห้อง** → เลือกห้อง LAW-205 → หมวด internet → พิมพ์อาการ → ส่ง
   - หน้าฟอร์มขึ้น "รับเรื่องแล้ว"
   - เจ้าหน้าที่ได้การ์ดภายในไม่กี่วินาที มีหมวด อาการ และรายการสิ่งที่ต้องเตรียม
   - แจ้งซ้ำห้องและหมวดเดิมจากอีกบัญชี ต้องได้ "มีผู้แจ้งเรื่องนี้แล้ว" และไม่มีการ์ดใบใหม่
   - ลองพิมพ์ในแชต `แจ้ง LAW-205 computer จอไม่ติด` ต้องได้ "รับเรื่องแล้ว" เช่นกัน
6. ไม่กดรับ 5–6 นาที ต้องมีการ์ดไปถึงเจ้าหน้าที่คนถัดไป (ถ้ามี) หรือผู้ประสานงานได้ข้อความ "งานถูกยกระดับ"
7. กดรับ แล้วกด "ถึงห้องแล้ว" และ "เสร็จ" ในการ์ดถัดมา งานต้องหายจากหน้า **งานที่เปิดอยู่**
8. หน้า **ปฏิทิน**: เห็นเวรและคาบเรียน (หลังนำเข้าตารางเรียนในหน้า **นำเข้าตารางเรียน**)
   - อัปโหลดไฟล์ Excel ตารางจองห้องได้ทั้งไฟล์ (ตัวอย่างและวิธีกรอก: `docs/samples/`) ห้องที่ยังไม่มีจะถูกเพิ่มเอง โซนตั้งตามชั้น (211 → ชั้น 2, ชื่อห้องอื่น → อื่น ๆ) แล้วแก้ได้ในหน้า **ห้องเรียน**
   - หัวหน้าที่จองห้องให้เพิ่มในหน้า **เจ้าหน้าที่** ด้วยบทบาท **ผู้จองห้อง** แล้วส่งลิงก์ผูก LINE ให้ คนกลุ่มนี้อัปโหลดไฟล์และดูปฏิทินได้ ไม่ได้รับงานแจ้งซ่อม
   - คำสั่งพิมพ์ในแชต `แจ้ง <ห้อง> ...` ใช้ได้เฉพาะชื่อห้องที่ไม่มีช่องว่าง เช่น `211` ห้องอย่าง `221 (ห้องสัมผัส …)` ให้แจ้งผ่านฟอร์ม
9. หน้า **วิทยากร** (ทดสอบด้วยบัญชี LINE ที่ไม่ใช่เจ้าหน้าที่):
   - เพิ่มวิทยากรทดสอบ → **สร้างลิงก์ผูกบัญชี** → เปิดลิงก์ในโทรศัพท์ ต้องได้ "ผูกบัญชีวิทยากรเรียบร้อยแล้ว"
   - **คาบของวิทยากร** → มอบคาบของวันนี้ให้วิทยากร
   - วิทยากรกดเมนู **แจ้งปัญหาห้อง** ต้องเห็นเฉพาะห้องของคาบวันนี้
   - กด **ระงับ** แล้วเปิดฟอร์มอีกครั้ง ต้องได้ "บัญชีวิทยากรของคุณถูกระงับ"
10. ตรวจ log ใน Neon:
   ```sql
   select action, actor, at from events order by id desc limit 10;
   select direction, endpoint, status, at from line_api_log order by id desc limit 10;
   ```

## 9. หยุดหรือย้อนกลับ
- หยุดรับเรื่องจาก LINE: ปิด **Use webhook** ใน LINE Developers Console
- หยุดนาฬิกา: Cloudflare → Workers → `classroom-ticket-cron` → ปิด trigger
- ย้อน deploy: Vercel → Deployments → Promote deployment ก่อนหน้า (migration เป็นแบบเพิ่มอย่างเดียว ไม่ต้องย้อน)
- `events` และ `admin_audit` เป็น append-only ห้ามลบแถว ถ้าต้องแก้ ให้เพิ่มรายการใหม่

## 10. ข้อมูลส่วนบุคคลที่ระบบเก็บ
- ข้อความอาการที่ผู้แจ้งพิมพ์ (`ticket_notes`) ลบอัตโนมัติหลัง 90 วัน และลบทันทีเมื่อผู้แจ้งยกเลิกข้อความ (unsend) ในแชต ห้อง หมวด และเวลายังอยู่เพื่อ KPI
- log ของ LINE (`line_api_log`, `line_webhook_events`) ลบอัตโนมัติหลัง 90 วัน
- ระยะเก็บ `events` และ ticket ตามนโยบายมหาวิทยาลัย ยังต้องตรวจกับฝ่ายกฎหมาย/ไอที

## 11. ยังไม่อยู่ในระบบ
- รายการอุปกรณ์รายชิ้นของแต่ละห้อง (ตัดสินใจใช้ระดับหมวดแทน) และการแนบรูป
- ฟอนต์ Gravity และไฟล์โลโก้ของคณะยังไม่ได้ใส่ ใช้ Anuphan แทนทั้งไทยและอังกฤษ
