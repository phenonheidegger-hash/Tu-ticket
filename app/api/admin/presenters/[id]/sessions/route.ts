import { getAdmin, type IdCtx } from '../../../../../../src/http/admin/instance.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: IdCtx): Promise<Response> {
  const { id } = await ctx.params;
  return getAdmin().presenters.sessions(req, id);
}

export async function POST(req: Request, ctx: IdCtx): Promise<Response> {
  const { id } = await ctx.params;
  return getAdmin().presenters.assignSession(req, id);
}

export async function DELETE(req: Request, ctx: IdCtx): Promise<Response> {
  const { id } = await ctx.params;
  return getAdmin().presenters.unassignSession(req, id);
}
