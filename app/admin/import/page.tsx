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
        ไฟล์ CSV ที่ export จากระบบตารางเรียน หัวคอลัมน์ต้องเป็น{' '}
        <code>room_code,start_at,end_at,program_code,instructor_name</code>
      </p>
      <p className="muted">
        เวลาที่ไม่มีเขตเวลาจะถือเป็นเวลาไทย · แถวที่ซ้ำจะถูกข้าม · แถวที่เวลาชนกับคาบเดิมในห้องเดียวกันจะไม่ถูกบันทึกและแสดงให้เห็นด้านล่าง
      </p>
      <ImportForm />
    </div>
  );
}
