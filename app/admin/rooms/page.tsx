import { getDeps } from '../../../src/http/deps.js';
import { requirePage } from '../../../src/http/pageUser.js';
import { Forbidden } from '../forbidden.js';
import { JsonForm } from '../ui.js';

export const dynamic = 'force-dynamic';

export default async function RoomsPage() {
  const { user, forbidden } = await requirePage('/admin/rooms');
  if (forbidden) return <Forbidden />;
  const rooms = (
    await getDeps().db.query(`select id, building, room_no, floor, zone, capacity, equipment from rooms order by building, room_no`)
  ).rows;
  return (
    <div>
      <h1>ห้องเรียน</h1>
      <p className="muted">รหัสห้องที่ใช้แจ้งใน LINE คือ อาคาร-เลขห้อง เช่น LAW-211 · รายการอุปกรณ์รายชิ้นจะมาในรอบถัดไป</p>
      {user.role === 'admin' && (
        <JsonForm
          url="/api/admin/rooms"
          submit="เพิ่มห้อง"
          fields={[
            { name: 'building', label: 'อาคาร', required: true },
            { name: 'roomNo', label: 'เลขห้อง', required: true },
            { name: 'zone', label: 'โซน', required: true },
            { name: 'floor', label: 'ชั้น', type: 'number' },
            { name: 'capacity', label: 'นั่งได้ (คน)', type: 'number' },
            { name: 'equipment', label: 'หมายเหตุอุปกรณ์' },
          ]}
        />
      )}
      <table>
        <thead>
          <tr>
            <th>รหัสห้อง</th>
            <th>ชั้น</th>
            <th>โซน</th>
            <th>นั่งได้</th>
            <th>หมายเหตุอุปกรณ์</th>
            {user.role === 'admin' && <th></th>}
          </tr>
        </thead>
        <tbody>
          {rooms.map((r) => (
            <tr key={String(r.id)}>
              <td>
                {r.building}-{r.room_no}
              </td>
              <td className="num">{r.floor ?? '—'}</td>
              <td>{r.zone}</td>
              <td className="num">{r.capacity ?? '—'}</td>
              <td>{r.equipment ?? ''}</td>
              {user.role === 'admin' && (
                <td>
                  <details>
                    <summary>แก้ไข</summary>
                    <JsonForm
                      url={`/api/admin/rooms/${r.id}`}
                      method="PATCH"
                      submit="บันทึก"
                      fields={[
                        { name: 'zone', label: 'โซน', defaultValue: String(r.zone) },
                        { name: 'floor', label: 'ชั้น', type: 'number', defaultValue: r.floor == null ? '' : String(r.floor) },
                        { name: 'capacity', label: 'นั่งได้ (คน)', type: 'number', defaultValue: r.capacity == null ? '' : String(r.capacity) },
                        { name: 'equipment', label: 'หมายเหตุอุปกรณ์', defaultValue: r.equipment ?? '' },
                      ]}
                    />
                  </details>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
