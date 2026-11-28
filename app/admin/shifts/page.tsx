import { getDeps } from '../../../src/http/deps.js';
import { bkkTime, requirePage } from '../../../src/http/pageUser.js';
import { Forbidden } from '../forbidden.js';
import { ActionButton, JsonForm } from '../ui.js';

export const dynamic = 'force-dynamic';

export default async function ShiftsPage() {
  const { forbidden } = await requirePage('/admin/shifts');
  if (forbidden) return <Forbidden />;
  const db = getDeps().db;
  const staff = (await db.query(`select id, name from staff where status = 'ACTIVE' order by name`)).rows;
  const shifts = (
    await db.query(
      `select sh.id, s.name, sh.zone, sh.start_at, sh.end_at
         from shifts sh join staff s on s.id = sh.staff_id
        where sh.end_at > now() - interval '1 day' and sh.start_at < now() + interval '14 days'
        order by sh.start_at`,
    )
  ).rows;
  return (
    <div>
      <h1>เวร</h1>
      <p className="muted">แสดงเวรตั้งแต่เมื่อวานถึง 14 วันข้างหน้า · เพิ่มหรือลบจากหน้าปฏิทินได้เช่นกัน</p>
      <JsonForm
        url="/api/admin/shifts"
        submit="เพิ่มเวร"
        fields={[
          {
            name: 'staffId',
            label: 'เจ้าหน้าที่',
            type: 'select',
            required: true,
            options: staff.map((s) => ({ value: String(s.id), label: s.name })),
          },
          { name: 'zone', label: 'โซน', required: true },
          { name: 'startAt', label: 'เริ่ม', type: 'datetime-local', required: true },
          { name: 'endAt', label: 'จบ', type: 'datetime-local', required: true },
        ]}
      />
      <table>
        <thead>
          <tr>
            <th>เริ่ม</th>
            <th>จบ</th>
            <th>โซน</th>
            <th>เจ้าหน้าที่</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {shifts.map((s) => (
            <tr key={String(s.id)}>
              <td className="num">{bkkTime(s.start_at)}</td>
              <td className="num">{bkkTime(s.end_at)}</td>
              <td>{s.zone}</td>
              <td>{s.name}</td>
              <td>
                <ActionButton
                  url={`/api/admin/shifts/${s.id}`}
                  method="DELETE"
                  label="ลบ"
                  secondary
                  confirm={`ลบเวรของ ${s.name} ใช่ไหม`}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
