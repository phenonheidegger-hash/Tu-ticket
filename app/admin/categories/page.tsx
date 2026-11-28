import { getDeps } from '../../../src/http/deps.js';
import { requirePage } from '../../../src/http/pageUser.js';
import { listCategories, OTHER_CATEGORY } from '../../../src/reports/categories.js';
import { Forbidden } from '../forbidden.js';
import { ActionButton, JsonForm } from '../ui.js';

export const dynamic = 'force-dynamic';

export default async function CategoriesPage() {
  const { user, forbidden } = await requirePage('/admin/categories');
  if (forbidden) return <Forbidden />;
  const categories = await listCategories(getDeps().db);
  const isAdmin = user.role === 'admin';
  return (
    <div>
      <h1>หมวดปัญหา</h1>
      <p className="muted">
        ผู้แจ้งเลือกหมวดในฟอร์ม LINE รายการ &ldquo;สิ่งที่ต้องเตรียม&rdquo; ของหมวดจะขึ้นในการ์ดงานของเจ้าหน้าที่
        เพื่อให้หยิบของไปครบในครั้งเดียว
      </p>
      {isAdmin && (
        <JsonForm
          url="/api/admin/categories"
          submit="เพิ่มหมวด"
          fields={[
            { name: 'code', label: 'รหัส (a-z)', required: true },
            { name: 'label', label: 'ชื่อที่แสดง', required: true },
            { name: 'sortOrder', label: 'ลำดับ', type: 'number' },
          ]}
        />
      )}
      <table>
        <thead>
          <tr>
            <th>ลำดับ</th>
            <th>หมวด</th>
            <th>สิ่งที่ต้องเตรียม</th>
            <th>สถานะ</th>
            {isAdmin && <th></th>}
          </tr>
        </thead>
        <tbody>
          {categories.map((c) => (
            <tr key={c.code}>
              <td className="num">{c.sortOrder}</td>
              <td>
                {c.label} <span className="muted">({c.code})</span>
              </td>
              <td>
                {c.bring.length === 0 ? (
                  <span className="badge warn">ยังไม่ได้กรอก</span>
                ) : (
                  <ul className="bring">
                    {c.bring.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
              </td>
              <td>{c.active ? 'ใช้งาน' : <span className="badge">ปิด</span>}</td>
              {isAdmin && (
                <td>
                  <details>
                    <summary>แก้ไข</summary>
                    <JsonForm
                      url={`/api/admin/categories/${c.code}`}
                      method="PATCH"
                      submit="บันทึก"
                      fields={[
                        { name: 'label', label: 'ชื่อที่แสดง', defaultValue: c.label },
                        { name: 'bring', label: 'สิ่งที่ต้องเตรียม', type: 'lines', defaultValue: c.bring.join('\n') },
                        { name: 'sortOrder', label: 'ลำดับ', type: 'number', defaultValue: String(c.sortOrder) },
                      ]}
                    />
                  </details>
                  {c.code !== OTHER_CATEGORY && (
                    <ActionButton
                      url={`/api/admin/categories/${c.code}`}
                      method="PATCH"
                      body={{ active: !c.active }}
                      label={c.active ? 'ปิดหมวด' : 'เปิดหมวด'}
                      secondary
                    />
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
