import { getDeps } from '../../../src/http/deps.js';
import { requirePage } from '../../../src/http/pageUser.js';
import { Forbidden } from '../forbidden.js';
import { ActionButton } from '../ui.js';

export const dynamic = 'force-dynamic';

const STATUS: Record<string, string> = { PENDING: 'รออนุมัติ', APPROVED: 'อนุมัติแล้ว', SUSPENDED: 'ระงับ' };

export default async function PresentersPage() {
  const { forbidden } = await requirePage('/admin/presenters');
  if (forbidden) return <Forbidden />;
  const rows = (
    await getDeps().db.query(
      `select id, name, contact, status from external_presenters order by (status = 'PENDING') desc, name`,
    )
  ).rows;
  return (
    <div>
      <h1>วิทยากรภายนอก</h1>
      <p className="muted">วิทยากรที่อนุมัติแล้วแจ้งปัญหาได้เฉพาะห้องและวันที่มีคาบสอนของตน</p>
      <table>
        <thead>
          <tr>
            <th>ชื่อ</th>
            <th>ติดต่อ</th>
            <th>สถานะ</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={String(p.id)}>
              <td>{p.name}</td>
              <td>{p.contact ?? '—'}</td>
              <td>{p.status === 'PENDING' ? <span className="badge warn">{STATUS[p.status]}</span> : STATUS[p.status]}</td>
              <td>{p.status === 'PENDING' && <ActionButton url={`/api/admin/presenters/${p.id}/approve`} label="อนุมัติ" />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="muted">ยังไม่มีวิทยากรลงทะเบียน</p>}
    </div>
  );
}
