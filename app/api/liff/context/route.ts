import { getLiff } from '../../../../src/http/liffInstance.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(req: Request): Promise<Response> {
  return getLiff().context(req);
}
