import { getAdmin } from '../../../../src/http/admin/instance.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(req: Request): Promise<Response> {
  return getAdmin().presenters.list(req);
}

export function POST(req: Request): Promise<Response> {
  return getAdmin().presenters.create(req);
}
