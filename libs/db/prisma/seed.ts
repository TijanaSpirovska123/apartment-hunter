import { createPrismaClient } from '../src/index.js';

// `pnpm db:seed`: one demo user so the other features have someone to belong to. Idempotent.
// The password hash is deliberately not a valid hash: nobody can log in as the demo user.
// The real owner account is created through sign-up in F1.2.
export const DEMO_EMAIL = 'demo@apartment-hunter.local';

const prisma = createPrismaClient();
try {
  const user = await prisma.user.upsert({
    where: { email: DEMO_EMAIL },
    update: {},
    create: {
      email: DEMO_EMAIL,
      passwordHash: '!login-disabled',
      profile: { create: { displayName: 'Demo', householdSize: 1 } },
    },
  });
  console.log(`[seed] demo user ${user.email} (${user.id})`);
} finally {
  await prisma.$disconnect();
}
