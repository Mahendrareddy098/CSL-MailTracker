const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const { Pool } = require("pg");
const p = new PrismaClient({ adapter: new PrismaPg(new Pool({ connectionString: "postgresql://postgres:Mahi@2004@localhost:5432/mailtracker?schema=public" })) });
p.email.delete({ where: { id: "cmx8s7q0y002d3cvulcc88f07" } }).then(() => { console.log("cleaned"); p.$disconnect(); });
