const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Pool } = require('pg');

const subject = process.argv[2] || '12345';

const adapter = new PrismaPg(
  new Pool({ connectionString: 'postgresql://postgres:Mahi@2004@localhost:5432/mailtracker?schema=public' })
);
const p = new PrismaClient({ adapter });

(async () => {
  const email = await p.email.findFirst({
    where: { subject },
    include: { views: { orderBy: { viewedAt: 'asc' } } },
    orderBy: { createdAt: 'desc' },
  });

  if (!email) { console.log('Email not found'); process.exit(0); }

  console.log('EMAIL:', JSON.stringify({
    id: email.id,
    subject: email.subject,
    recipient: email.recipient,
    sender: email.sender,
    senderIp: email.senderIp,
    createdAt: email.createdAt,
  }, null, 2));

  console.log('\nVIEWS:', JSON.stringify(email.views, null, 2));

  await p.$disconnect();
  process.exit(0);
})().catch(e => { console.error(e.message); process.exit(1); });
