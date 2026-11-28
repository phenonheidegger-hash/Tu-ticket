import { getAuth } from '../../../../src/http/authInstance.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(req: Request): Promise<Response> {
  return getAuth().callback(req);
}
