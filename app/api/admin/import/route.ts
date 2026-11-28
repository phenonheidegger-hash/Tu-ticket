import { getAdmin } from '../../../../src/http/admin/instance.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(req: Request): Promise<Response> {
  return getAdmin().importSchedule(req);
}
