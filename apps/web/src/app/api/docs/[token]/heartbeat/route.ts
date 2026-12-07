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

    if (!viewId || !Number.isFinite(durationSeconds) || durationSeconds < 0) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    await dbConnector.updateDocumentViewDuration(viewId, token, durationSeconds);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
