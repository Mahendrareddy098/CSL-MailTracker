const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Pool } = require('pg');

const emailId = process.argv[2];

const adapter = new PrismaPg(
  new Pool({ connectionString: 'postgresql://postgres:Mahi@2004@localhost:5432/mailtracker?schema=public' })
);
const p = new PrismaClient({ adapter });

(async () => {
  const where = emailId ? { where: { emailId } } : {};
  const views = await p.viewLog.findMany({
    ...where,
    orderBy: { viewedAt: 'desc' },
    take: 10,
  });
  console.log(JSON.stringify(views, null, 2));
  await p.$disconnect();
  process.exit(0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
