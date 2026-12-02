import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'
import { SeedProgress } from './progress'

import { prisma } from '../../lib/prisma'

export async function seedUsers(client: PrismaClient = prisma, progress?: SeedProgress) {
  if (!progress) console.log('👤 Seeding User Accounts & Credentials...')

  const adminRawPassword = process.env.ADMIN_PASSWORD || 'admin123'
  const staffRawPassword = process.env.STAFF_PASSWORD || 'staff123'

  const hashedAdminPassword = await bcrypt.hash(adminRawPassword, 10)
  const hashedStaffPassword = await bcrypt.hash(staffRawPassword, 10)

  const adminUser = await client.user.upsert({
    where: { email: 'admin@dybala.com' },
    update: { role: 'SUPER_ADMIN', active: true, password: hashedAdminPassword },
    create: {
      name: 'Super Admin',
      email: 'admin@dybala.com',
      password: hashedAdminPassword,
      role: 'SUPER_ADMIN',
      active: true,
    },
  })
  progress?.tick('User: Super Admin')

  const cafeManager = await client.user.upsert({
    where: { email: 'manager.cafe@dybala.com' },
    update: { role: 'ADMIN', active: true, password: hashedStaffPassword },
    create: {
      name: 'Pooja Shrestha (Cafe Mgr)',
      email: 'manager.cafe@dybala.com',
      password: hashedStaffPassword,
      role: 'ADMIN',
      active: true,
    },
  })
  progress?.tick('User: Cafe Manager')

  const sekuwaManager = await client.user.upsert({
    where: { email: 'manager.sekuwa@dybala.com' },
    update: { role: 'ADMIN', active: true, password: hashedStaffPassword },
    create: {
      name: 'Bikash Thapa (Sekuwa Mgr)',
      email: 'manager.sekuwa@dybala.com',
      password: hashedStaffPassword,
      role: 'ADMIN',
      active: true,
    },
  })
  progress?.tick('User: Sekuwa Manager')

  const waiterRamesh = await client.user.upsert({
    where: { email: 'ramesh@dybala.com' },
    update: { role: 'STAFF', active: true, password: hashedStaffPassword },
    create: {
      name: 'Ramesh Adhikari (Server)',
      email: 'ramesh@dybala.com',
      password: hashedStaffPassword,
      role: 'STAFF',
      active: true,
    },
  })
  progress?.tick('User: Server Staff')

  const cashierSita = await client.user.upsert({
    where: { email: 'sita@dybala.com' },
    update: { role: 'STAFF', active: true, password: hashedStaffPassword },
    create: {
      name: 'Sita Sharma (Cashier)',
      email: 'sita@dybala.com',
      password: hashedStaffPassword,
      role: 'STAFF',
      active: true,
    },
  })
  progress?.tick('User: Cashier Staff')

  const outlets = await client.outlet.findMany({ where: { active: true } })
  const cafe = outlets.find((o) => o.code === 'CAF')
  const sekuwa = outlets.find((o) => o.code === 'SEK')

  await Promise.all([
    ...outlets.map((o) =>
      client.userOutlet.upsert({
        where: { userId_outletId: { userId: adminUser.id, outletId: o.id } },
        update: {},
        create: { userId: adminUser.id, outletId: o.id },
      })
    ),
    ...(cafe
      ? [
          client.userOutlet.upsert({
            where: { userId_outletId: { userId: cafeManager.id, outletId: cafe.id } },
            update: {},
            create: { userId: cafeManager.id, outletId: cafe.id },
          }),
          client.userOutlet.upsert({
            where: { userId_outletId: { userId: cashierSita.id, outletId: cafe.id } },
            update: {},
            create: { userId: cashierSita.id, outletId: cafe.id },
          }),
        ]
      : []),
    ...(sekuwa
      ? [
          client.userOutlet.upsert({
            where: { userId_outletId: { userId: sekuwaManager.id, outletId: sekuwa.id } },
            update: {},
            create: { userId: sekuwaManager.id, outletId: sekuwa.id },
          }),
          client.userOutlet.upsert({
            where: { userId_outletId: { userId: waiterRamesh.id, outletId: sekuwa.id } },
            update: {},
            create: { userId: waiterRamesh.id, outletId: sekuwa.id },
          }),
        ]
      : []),
  ])

  if (!progress) console.log('   ✔ Users & Staff provisioned.')
  return { adminUser, cafeManager, sekuwaManager, waiterRamesh, cashierSita }
}

if (require.main === module || process.argv[1]?.endsWith('02-users.ts')) {
  seedUsers()
    .catch((e) => {
      console.error('❌ Failed seeding users:', e)
      process.exit(1)
    })
    .finally(async () => {
      await prisma.$disconnect()
    })
}
