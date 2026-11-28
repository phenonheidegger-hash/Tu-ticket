import { writeAudit } from '../../admin/audit.js';
import { listCategories, OTHER_CATEGORY } from '../../reports/categories.js';
import { fail, guard, json, MANAGERS, readJson, type AdminCtx } from './context.js';

// Problem categories and their "what to bring" lists (spec 4.1). Managers read;
// admins add and edit. No delete: old tickets point at them, so switch off instead.
const CODE = /^[a-z0-9_-]{1,32}$/;
const MAX_ITEMS = 20;
const MAX_ITEM_LEN = 80;
const MAX_LABEL = 60;

interface CategoryInput {
  code?: unknown;
  label?: unknown;
  bring?: unknown;
  sortOrder?: unknown;
  active?: unknown;
}

// Trims items, drops blank ones; null when the list is not acceptable.
function cleanBring(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) return null;
  const items = (v as string[]).map((x) => x.trim()).filter(Boolean);
  if (items.length > MAX_ITEMS || items.some((x) => x.length > MAX_ITEM_LEN)) return null;
  return items;
}

const BRING_ERROR = `รายการสิ่งที่ต้องเตรียมได้ไม่เกิน ${MAX_ITEMS} รายการ รายการละไม่เกิน ${MAX_ITEM_LEN} ตัวอักษร`;
const cleanLabel = (v: unknown) =>
  typeof v === 'string' && v.trim() && v.trim().length <= MAX_LABEL ? v.trim() : null;

export function categoryHandlers(ctx: AdminCtx) {
  return {
    async list(req: Request): Promise<Response> {
      const user = await guard(ctx, req, MANAGERS);
      if (user instanceof Response) return user;
      return json(await listCategories(ctx.getDeps().db));
    },

    async create(req: Request): Promise<Response> {
      const user = await guard(ctx, req, ['admin']);
      if (user instanceof Response) return user;
      const b = await readJson<CategoryInput>(req);
      if (typeof b?.code !== 'string' || !CODE.test(b.code)) {
        return fail(400, 'รหัสหมวดใช้ได้เฉพาะ a-z 0-9 - _ ไม่เกิน 32 ตัว');
      }
      const label = cleanLabel(b.label);
      if (!label) return fail(400, 'กรุณาระบุชื่อหมวด');
      const bring = b.bring === undefined ? [] : cleanBring(b.bring);
      if (!bring) return fail(400, BRING_ERROR);
      const sortOrder = Number.isInteger(b.sortOrder) ? (b.sortOrder as number) : 0;
      const db = ctx.getDeps().db;
      const res = await db.query(
        `insert into categories (code, label, bring, sort_order) values ($1, $2, $3, $4) on conflict (code) do nothing`,
        [b.code, label, bring, sortOrder],
      );
      if (res.rowCount === 0) return fail(409, 'มีหมวดรหัสนี้แล้ว');
      await writeAudit(db, { actor: user.id, action: 'category.create', target: `category:${b.code}`, payload: { label, bring } });
      return json({ code: b.code }, 201);
    },

    async update(req: Request, code: string): Promise<Response> {
      const user = await guard(ctx, req, ['admin']);
      if (user instanceof Response) return user;
      const db = ctx.getDeps().db;
      if ((await db.query(`select 1 from categories where code = $1`, [code])).rowCount === 0) {
        return fail(404, 'ไม่พบหมวด');
      }
      const b = await readJson<CategoryInput>(req);
      if (!b) return fail(400, 'ไม่มีข้อมูลที่จะแก้ไข');
      const sets: string[] = [];
      const values: unknown[] = [];
      const add = (column: string, value: unknown) => {
        values.push(value);
        sets.push(`${column} = $${values.length + 1}`);
      };
      if (b.label !== undefined) {
        const label = cleanLabel(b.label);
        if (!label) return fail(400, 'กรุณาระบุชื่อหมวด');
        add('label', label);
      }
      if (b.bring !== undefined) {
        const bring = cleanBring(b.bring);
        if (!bring) return fail(400, BRING_ERROR);
        add('bring', bring);
      }
      if (b.sortOrder !== undefined) {
        if (!Number.isInteger(b.sortOrder)) return fail(400, 'ลำดับต้องเป็นจำนวนเต็ม');
        add('sort_order', b.sortOrder);
      }
      if (b.active !== undefined) {
        if (typeof b.active !== 'boolean') return fail(400, 'สถานะไม่ถูกต้อง');
        // The chat fallback files unknown reports under "other", so it must stay on.
        if (code === OTHER_CATEGORY && !b.active) return fail(400, 'ปิดหมวด อื่น ๆ ไม่ได้');
        add('active', b.active);
      }
      if (sets.length === 0) return fail(400, 'ไม่มีข้อมูลที่จะแก้ไข');
      await db.query(`update categories set ${sets.join(', ')} where code = $1`, [code, ...values]);
      await writeAudit(db, { actor: user.id, action: 'category.update', target: `category:${code}`, payload: b });
      return json({ ok: true });
    },
  };
}
