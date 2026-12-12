import { ROLE_LABEL } from '../../../src/admin/pageAccess.js';
import type { AdminRole } from '../../../src/admin/auth.js';
import { getDeps } from '../../../src/http/deps.js';
import { requirePage } from '../../../src/http/pageUser.js';
import { Forbidden } from '../forbidden.js';
import { JsonForm, LinkCodeButton } from '../ui.js';

export const dynamic = 'force-dynamic';

const ROLE_OPTIONS = (Object.keys(ROLE_LABEL) as AdminRole[]).reverse().map((r) => ({ value: r, label: ROLE_LABEL[r] }));
const STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'ใช้งาน' },
  { value: 'SUSPENDED', label: 'ระงับ' },
];

export default async function StaffPage() {
  const { forbidden } = await requirePage('/admin/staff');
  if (forbidden) return <Forbidden />;
  const staff = (
    await getDeps().db.query(
      `select id, name, position, role, zones, status, line_user_id is not null as linked, line_blocked_at is not null as blocked
         from staff order by name`,
    )
  ).rows;
  return (
    <div>
      <h1>เจ้าหน้าที่</h1>
      <JsonForm
        url="/api/admin/staff"
        submit="เพิ่มเจ้าหน้าที่"
        fields={[
          { name: 'name', label: 'ชื่อ', required: true },
          { name: 'position', label: 'ตำแหน่ง' },
          { name: 'phone', label: 'เบอร์โทร' },
          { name: 'zones', label: 'โซนที่ดูแล', type: 'list' },
          {
            name: 'role',
            label: 'บทบาท',
            type: 'select',
            options: ROLE_OPTIONS,
          },
        ]}
      />
      <table>
        <thead>
          <tr>
            <th>ชื่อ</th>
            <th>ตำแหน่ง</th>
            <th>บทบาท</th>
            <th>โซน</th>
            <th>LINE</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {staff.map((s) => (
            <tr key={String(s.id)}>
              <td>
                {s.name} {s.status !== 'ACTIVE' && <span className="badge">ระงับ</span>}
              </td>
              <td>{s.position ?? '—'}</td>
              <td>{ROLE_LABEL[s.role as AdminRole]}</td>
              <td>{(s.zones as string[]).join(', ') || '—'}</td>
              <td>
                {!s.linked ? (
                  <span className="badge warn">ยังไม่ผูกบัญชี</span>
                ) : s.blocked ? (
                  <span className="badge warn">บล็อก LINE OA</span>
                ) : (
                  <span className="badge">ผูกแล้ว</span>
                )}
              </td>
              <td>
                <LinkCodeButton staffId={String(s.id)} />
                <details>
                  <summary>แก้ไข</summary>
                  <JsonForm
                    url={`/api/admin/staff/${s.id}`}
                    method="PATCH"
                    submit="บันทึก"
                    fields={[
                      { name: 'role', label: 'บทบาท', type: 'select', options: ROLE_OPTIONS, defaultValue: String(s.role) },
                      { name: 'status', label: 'สถานะ', type: 'select', options: STATUS_OPTIONS, defaultValue: String(s.status) },
                      { name: 'zones', label: 'โซนที่ดูแล', type: 'list', defaultValue: (s.zones as string[]).join(', ') },
                      { name: 'phone', label: 'เบอร์โทรใหม่ (เว้นว่าง = ไม่เปลี่ยน)' },
                    ]}
                  />
                </details>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
