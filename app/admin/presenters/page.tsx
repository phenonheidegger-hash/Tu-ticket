import { getDeps } from '../../../src/http/deps.js';
import { requirePage } from '../../../src/http/pageUser.js';
import { Forbidden } from '../forbidden.js';
import { ActionButton, JsonForm, LinkCodeButton, PresenterClasses } from '../ui.js';

export const dynamic = 'force-dynamic';

const STATUS: Record<string, string> = { PENDING: 'รออนุมัติ', APPROVED: 'อนุมัติแล้ว', SUSPENDED: 'ระงับ' };

export default async function PresentersPage() {
  const { forbidden } = await requirePage('/admin/presenters');
  if (forbidden) return <Forbidden />;
  const rows = (
    await getDeps().db.query(
      `select p.id, p.name, p.contact, p.status, p.line_user_id is not null as linked,
              (select count(*)::int from sessions s where s.external_presenter_id = p.id and s.end_at > now()) as upcoming
         from external_presenters p
        order by (p.status = 'PENDING') desc, p.name`,
    )
  ).rows;
  const names = Object.fromEntries(rows.map((p) => [String(p.id), String(p.name)]));
  return (
    <div>
      <h1>วิทยากรภายนอก</h1>
      <p className="muted">
        เพิ่มวิทยากร ส่งลิงก์ผูกบัญชี LINE ให้ และมอบคาบที่เขาสอน วิทยากรแจ้งปัญหาได้เฉพาะห้องของคาบตนเองในวันที่มีคาบ
      </p>
      <JsonForm
        url="/api/admin/presenters"
        submit="เพิ่มวิทยากร"
        fields={[
          { name: 'name', label: 'ชื่อ', required: true },
          { name: 'contact', label: 'ช่องทางติดต่อ' },
        ]}
      />
      <table>
        <thead>
          <tr>
            <th>ชื่อ</th>
            <th>ติดต่อ</th>
            <th>สถานะ</th>
            <th>LINE</th>
            <th>คาบที่จะถึง</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const id = String(p.id);
            return (
              <tr key={id}>
                <td>{p.name}</td>
                <td>{p.contact ?? '—'}</td>
                <td>{p.status === 'APPROVED' ? STATUS[p.status] : <span className="badge warn">{STATUS[p.status]}</span>}</td>
                <td>{p.linked ? <span className="badge">ผูกแล้ว</span> : <span className="badge warn">ยังไม่ผูกบัญชี</span>}</td>
                <td className="num">{p.upcoming}</td>
                <td>
                  <LinkCodeButton apiUrl={`/api/admin/presenters/${id}/link-code`} />{' '}
                  {p.status === 'SUSPENDED' || p.status === 'PENDING' ? (
                    <ActionButton url={`/api/admin/presenters/${id}`} method="PATCH" body={{ status: 'APPROVED' }} label={p.status === 'PENDING' ? 'อนุมัติ' : 'อนุมัติอีกครั้ง'} />
                  ) : (
                    <ActionButton
                      url={`/api/admin/presenters/${id}`}
                      method="PATCH"
                      body={{ status: 'SUSPENDED' }}
                      label="ระงับ"
                      secondary
                      confirm={`ระงับ ${p.name}? วิทยากรจะแจ้งปัญหาไม่ได้จนกว่าจะอนุมัติอีกครั้ง`}
                    />
                  )}
                  <details>
                    <summary>คาบของวิทยากร</summary>
                    <PresenterClasses presenterId={id} presenterNames={names} />
                  </details>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && <p className="muted">ยังไม่มีวิทยากร</p>}
    </div>
  );
}
