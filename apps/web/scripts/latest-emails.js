const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Pool } = require('pg');

const p = new PrismaClient({
  adapter: new PrismaPg(new Pool({
    connectionString: 'postgresql://postgres:Mahi@2004@localhost:5432/mailtracker?schema=public'
  }))
});

(async () => {
  const emails = await p.email.findMany({
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: { id: true, subject: true, recipient: true, senderIp: true, createdAt: true, _count: { select: { views: true } } }
  });
  console.log(JSON.stringify(emails, null, 2));
  await p.$disconnect();
  process.exit(0);
})().catch(e => { console.error(e.message); process.exit(1); });
