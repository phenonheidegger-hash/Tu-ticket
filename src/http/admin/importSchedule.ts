import { writeAudit } from '../../admin/audit.js';
import { importSchedule } from '../../admin/importSchedule.js';
import { fail, guard, json, type AdminCtx } from './context.js';

// POST /api/admin/import, multipart/form-data with `file` (CSV) and `batchName`.
export function importHandler(ctx: AdminCtx) {
  return async (req: Request): Promise<Response> => {
    const user = await guard(ctx, req, ['admin']);
    if (user instanceof Response) return user;
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return fail(400, 'ต้องส่งเป็นแบบฟอร์มที่มีไฟล์');
    }
    const file = form.get('file');
    const batchName = String(form.get('batchName') ?? '').trim();
    if (!(file instanceof Blob) || !batchName) return fail(400, 'ต้องเลือกไฟล์และตั้งชื่อชุดข้อมูล');

    const db = ctx.getDeps().db;
    try {
      const result = await importSchedule(db, Buffer.from(await file.arrayBuffer()), batchName, user.id);
      await writeAudit(db, {
        actor: user.id,
        action: 'schedule.import',
        target: `import_batch:${result.batchId}`,
        payload: {
          created: result.created,
          skipped: result.skipped,
          conflicts: result.conflicts.length,
          errors: result.errors.length,
        },
      });
      return json(result);
    } catch {
      return fail(400, 'หัวคอลัมน์ไม่ตรง ต้องเป็น room_code,start_at,end_at,program_code,instructor_name');
    }
  };
}
