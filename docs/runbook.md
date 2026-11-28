# Runbook: ระบบแจ้งปัญหาห้องเรียน (MVP)

## 1. สิ่งที่ต้องเตรียม
- PostgreSQL 15 ขึ้นไป สร้างฐานข้อมูลด้วย encoding UTF8 (ภาษาไทย)
  ```sql
  CREATE DATABASE classroom_incident ENCODING 'UTF8' TEMPLATE template0;
  ```
- LINE Official Account และ Messaging API channel: ใช้ค่า Channel secret และ Channel access token
- โดเมน HTTPS สำหรับ webhook (LINE เรียก `https://<โดเมน>/line/webhook`)
- ตัดสินใจเรื่องการเข้าสู่ระบบของแอดมิน (ยังไม่ได้กำหนด ดูข้อ 5)

## 2. ตั้งค่า
คัดลอก `.env.example` เป็น `.env` แล้วกรอกค่า ห้ามนำ `.env` เข้า git

| ตัวแปร | ความหมาย |
|---|---|
| `DATABASE_URL` | การเชื่อมต่อ PostgreSQL |
| `LINE_CHANNEL_SECRET` | ใช้ตรวจลายเซ็น webhook |
| `LINE_CHANNEL_ACCESS_TOKEN` | ใช้ส่งข้อความ push |
| `FEED_SECRET` | ใช้สร้าง token ของปฏิทินรายคน เปลี่ยนค่านี้จะเพิกถอนลิงก์ปฏิทินทั้งหมด |
| `PORT` | พอร์ต (ค่าเริ่มต้น 3000) |

## 3. LINE Official Account
- เปิด Webhook และตั้ง URL เป็น `https://<โดเมน>/line/webhook` แล้วกด Verify
- ปิด Auto-reply ของ LINE OA เพื่อไม่ให้ตอบซ้ำซ้อน
- เจ้าหน้าที่เวรและวิทยากรภายนอกต้องเพิ่มเพื่อน OA ก่อน จึงจะรับข้อความ push ได้
- ผู้แจ้งพิมพ์ `แจ้ง <รหัสห้อง> <ประเภท> [ด่วน]` เช่น `แจ้ง LAW-205 MIC` รหัสห้องคือ `<อาคาร>-<เลขห้อง>`

## 4. รันระบบ
```powershell
npm ci
npm run build
node dist/src/main.js
```
เมื่อเริ่มทำงาน ระบบจะรัน migration ที่ยังไม่ถูกรันโดยอัตโนมัติ และเริ่ม worker (timer, การเตือนก่อนเรียน)

## 5. ข้อที่ยังไม่พร้อมใช้งาน (ต้องตัดสินใจหรือพัฒนาก่อนใช้จริง)
- **การเข้าสู่ระบบของแอดมิน:** `resolveUser` ตอบ “ไม่รู้จัก” ทุกคน ดังนั้นหน้าแอดมินและ API ทั้งหมดตอบ 401 จนกว่าจะเลือกวิธีเข้าสู่ระบบ
- **การนำเข้าตารางเรียน:** ฟังก์ชัน `importSchedule` พร้อมแล้ว แต่ยังไม่มีหน้าอัปโหลดไฟล์ในเว็บ
- **การ push ของ LINE:** ใช้ `createLineClient` และ `createLineNotifier` แต่ยังไม่ได้ทดสอบกับ LINE จริง รหัส error ที่ใช้แยก "ยังไม่ได้เพิ่มเพื่อน" ยังไม่ได้ยืนยัน (ดู `src/line/lineNotifier.ts`)
- **การยกระดับเมื่อไม่มีคนว่าง:** ระบบบันทึกสถานะ ESCALATED แต่ยังไม่ได้ push แจ้งผู้ประสานงานหลักสูตรโดยอัตโนมัติ
- **timeout:** 5 นาทีทั้งสองระดับ ค่านี้อยู่ใน `src/settings.ts` ยังไม่มีตาราง settings
- **ปฏิทิน:** ลิงก์ token แก้ไขรายบุคคลไม่ได้ และยังไม่พับบรรทัด ICS ที่ยาวเกิน 75 ตัวอักษร
- **ค่าตอบแทนและเกณฑ์ KPI:** เกณฑ์ที่ต้องประกาศก่อนใช้ประเมินยังไม่มี

## 6. ตรวจสอบหลังติดตั้ง
1. รันเทสต์ชุดเต็ม: `npm test` ต้องผ่านทั้งหมด (สภาพแวดล้อมนี้ใช้ PostgreSQL ชั่วคราวจาก node_modules ไม่ต้องติดตั้ง PostgreSQL แยก)
2. ส่ง `แจ้ง LAW-205 MIC` จากบัญชีผู้แจ้ง ตรวจว่าเจ้าหน้าที่คนแรกได้การ์ด
3. ไม่กดรับ 5 นาที ตรวจว่าคนถัดไปได้การ์ด
4. ตรวจ log:
   ```sql
   select action, actor, at from events order by id desc limit 10;
   ```
   ควรเห็นลำดับ `CREATED`, `SENT`, `PUSHED`, `TIMED_OUT`, `SENT`, `PUSHED`
5. เปิดปฏิทินของเจ้าหน้าที่ด้วยลิงก์ `/calendar/<staff_id>.ics?token=<token>` และตรวจว่ามีเวรและห้องที่มีเรียน

## 7. การย้อนกลับ
- ระบบเขียน `events` แบบ append-only ห้ามลบแถวเพื่อแก้ไข หากต้องแก้ไข ให้เพิ่ม event ใหม่
- หยุดการส่งข้อความ: ปิด webhook ใน LINE Developers Console
