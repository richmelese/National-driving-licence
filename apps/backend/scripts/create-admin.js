/* eslint-disable */
/**
 * Creates (or resets) the first national administrator in a fresh production database.
 * The demo seed must never run in production; use this instead:
 *   docker compose run --rm -e ADMIN_EMAIL=... -e ADMIN_NAME="..." -e ADMIN_PASSWORD=... backend node scripts/create-admin.js
 * All further users, organizations and reference data are created through the Administration screen.
 */
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

async function main() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const fullName = (process.env.ADMIN_NAME || 'National System Administrator').trim();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('ADMIN_EMAIL must be a valid e-mail address');
  if (password.length < 10 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    throw new Error('ADMIN_PASSWORD needs at least 10 characters with upper and lower case letters, a digit and a symbol');
  }
  const prisma = new PrismaClient();
  try {
    let ministry = await prisma.organization.findFirst({ where: { type: 'MINISTRY' } });
    if (!ministry) ministry = await prisma.organization.create({ data: { name: 'Ministry of Logistics', type: 'MINISTRY' } });
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.upsert({
      where: { email },
      update: { passwordHash, role: 'MOL_ADMIN', active: true, failedLogins: 0, lockedUntil: null, passwordChangedAt: new Date() },
      create: { email, fullName, passwordHash, role: 'MOL_ADMIN', organizationId: ministry.id, passwordChangedAt: new Date() },
    });
    console.log(`Administrator ready: ${user.email}. Sign in and change the password.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
