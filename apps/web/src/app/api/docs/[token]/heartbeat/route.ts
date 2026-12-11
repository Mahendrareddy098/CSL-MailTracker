import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await params;
    const body = await request.json().catch(() => ({}));
    const viewId = typeof body.viewId === 'string' ? body.viewId : '';
    const durationSeconds = typeof body.durationSeconds === 'number' ? body.durationSeconds : 0;
    const totalPages =
      typeof body.totalPages === 'number' && Number.isFinite(body.totalPages) && body.totalPages >= 0
        ? Math.min(Math.round(body.totalPages), 10_000)
        : undefined;
    const viewedPages = Array.isArray(body.viewedPages)
      ? body.viewedPages
          .filter((p: unknown): p is number => typeof p === 'number' && Number.isInteger(p) && p >= 1)
          .slice(0, 2000)
      : undefined;

    if (!viewId || !Number.isFinite(durationSeconds) || durationSeconds < 0) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    await dbConnector.updateDocumentViewDuration(viewId, token, durationSeconds, {
      viewedPages,
      totalPages,
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
