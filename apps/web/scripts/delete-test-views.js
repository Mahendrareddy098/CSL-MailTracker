const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Pool } = require('pg');

const viewId = process.argv[2];
if (!viewId) {
  console.error('usage: node delete-test-views.js <viewId>');
  process.exit(1);
}

const adapter = new PrismaPg(
  new Pool({ connectionString: 'postgresql://postgres:Mahi@2004@localhost:5432/mailtracker?schema=public' })
);
const p = new PrismaClient({ adapter });

(async () => {
  const r = await p.viewLog.delete({ where: { id: viewId } });
  console.log('deleted', r.id);
  await p.$disconnect();
  process.exit(0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
