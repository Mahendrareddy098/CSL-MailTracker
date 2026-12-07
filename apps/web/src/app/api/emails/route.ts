import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { requireApiUser, isAuthResponse } from '@/lib/auth/api-auth';

export const dynamic = 'force-dynamic';

function resolvePublicHost(request: NextRequest, bodyHost: unknown): string {
  if (typeof bodyHost === 'string' && /^https?:\/\//i.test(bodyHost.trim())) {
    return bodyHost.trim().replace(/\/+$/, '');
  }
  const fwdProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const fwdHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  if (fwdHost) {
    return `${fwdProto || 'https'}://${fwdHost}`.replace(/\/+$/, '');
  }
  return request.nextUrl.origin.replace(/\/+$/, '');
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiUser(request);
    if (isAuthResponse(auth)) {
      console.log('[API] POST /api/emails -> 401 Unauthorized');
      return auth;
    }

    const body = await request.json();
    const { subject, recipient, sender } = body;
    const documentIds = Array.isArray(body.documentIds)
      ? body.documentIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0).slice(0, 10)
      : [];
    console.log('[API] POST /api/emails -> user:', auth.username, '| subject:', subject, '| recipient:', recipient);

    if (!subject || !recipient || !sender) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const senderIp =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      null;

    // Deduplicate and clean recipient list.
    const recipients = [
      ...new Set(
        String(recipient)
          .split(',')
          .map((r) => r.trim())
          .filter(Boolean)
      ),
    ];

    if (recipients.length === 0) {
      return NextResponse.json({ error: 'No valid recipients' }, { status: 400 });
    }

    // Store one Email history record per sent email, keeping all recipients
    // in the recipient field so multi-recipient emails don't duplicate rows
    // in the dashboard or insert multiple competing pixels into one message.
    const email = await dbConnector.createEmailWithRecipients({
      userId: auth.id,
      subject,
      recipient: recipients.join(', '),
      sender,
      senderIp,
      recipients: recipients.map((address) => ({ address, type: 'to' as const })),
    });

    const publicHost = resolvePublicHost(request, body.host);
    const createdDocLinks =
      documentIds.length > 0
        ? await dbConnector.attachDocumentsAndCreateLinks({
            userId: auth.id,
            emailId: email.id,
            documentIds,
            recipients:
              email.recipients.length === 1
                ? [{ id: email.recipients[0].id, address: email.recipients[0].address }]
                : [],
          })
        : [];

    console.log('[API] POST /api/emails <- Created record:', email.id);

    return NextResponse.json(
      {
        ...email,
        documentLinks: createdDocLinks.map((l) => ({
          documentId: l.documentId,
          linkId: l.linkId,
          filename: l.filename,
          sizeBytes: l.sizeBytes,
          url: `${publicHost}/d/${l.linkId}`,
        })),
      },
      { status: 201 },
    );
  } catch (error) {
    console.error('[API] POST /api/emails <- Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireApiUser(request);
    if (isAuthResponse(auth)) return auth;

    const emails = await dbConnector.getAllEmails(auth.id);
    return NextResponse.json(emails);
  } catch (error) {
    console.error('Error fetching emails:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}