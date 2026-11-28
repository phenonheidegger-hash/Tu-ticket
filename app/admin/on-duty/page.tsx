import { onDutyNow } from '../../../src/admin/boards.js';
import { getDeps } from '../../../src/http/deps.js';
import { bkkTime, requirePage } from '../../../src/http/pageUser.js';
import { Forbidden } from '../forbidden.js';
import { PhoneButton } from '../ui.js';

export const dynamic = 'force-dynamic';

export default async function OnDutyPage() {
  const { forbidden } = await requirePage('/admin/on-duty');
  if (forbidden) return <Forbidden />;
  const rows = await onDutyNow(getDeps().db, new Date());
  return (
    <div>
      <h1>เวรตอนนี้</h1>
      <p className="muted">การเปิดดูเบอร์โทรแต่ละครั้งถูกบันทึกไว้ว่าใครเปิดและเมื่อไร</p>
      {rows.length === 0 ? (
        <p className="notice">ตอนนี้ไม่มีเจ้าหน้าที่อยู่เวร</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>โซน</th>
              <th>ชื่อ</th>
              <th>อยู่เวรถึง</th>
              <th>เบอร์โทร</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.staffId}-${r.zone}`}>
                <td>{r.zone}</td>
                <td>{r.name}</td>
                <td className="num">{bkkTime(r.until)}</td>
                <td>
                  <PhoneButton staffId={r.staffId} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
