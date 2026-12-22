import { prepareDemoData } from "../src/lib/demoSeed.js";
import { prisma } from "../src/lib/prisma.js";

prepareDemoData()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
