import { getAuth } from '../../../src/http/authInstance.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(req: Request): Promise<Response> {
  return getAuth().logout(req);
}
