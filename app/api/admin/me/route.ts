import { getAdmin } from '../../../../src/http/admin/instance.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function PATCH(req: Request): Promise<Response> {
  return getAdmin().me.update(req);
}
