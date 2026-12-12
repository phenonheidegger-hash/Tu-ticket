import { requirePage } from '../../../src/http/pageUser.js';
import { Forbidden } from '../forbidden.js';
import { ImportForm } from '../ui.js';

export const dynamic = 'force-dynamic';

export default async function ImportPage() {
  const { forbidden } = await requirePage('/admin/import');
  if (forbidden) return <Forbidden />;
  return (
    <div>
      <h1>นำเข้าตารางเรียน</h1>
      <p>
        ไฟล์ Excel ตารางจองห้อง (วันที่ · เวลาเริ่มต้น · เวลาสิ้นสุด · ชื่อห้อง · อุปกรณ์ · หัวข้อ · ชื่อผู้จอง) อัปโหลดได้ทั้งไฟล์
        แถวหัววัน แถวบ่าย/เย็น และหมายเหตุจะถูกข้ามเอง · ห้องที่ยังไม่มีในระบบจะถูกเพิ่มให้ โดยตั้งโซนตามชั้น (211 → ชั้น 2)
      </p>
      <p className="muted">
        หรือไฟล์ CSV ที่หัวคอลัมน์เป็น <code>room_code,start_at,end_at,program_code,instructor_name</code>
      </p>
      <p className="muted">
        เวลาที่ไม่มีเขตเวลาจะถือเป็นเวลาไทย · แถวที่ซ้ำจะถูกข้าม · แถวที่เวลาชนกับคาบเดิมในห้องเดียวกันจะไม่ถูกบันทึกและแสดงให้เห็นด้านล่าง
      </p>
      <ImportForm />
    </div>
  );
}
