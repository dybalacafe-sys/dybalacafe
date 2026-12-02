import { PrismaClient } from '@prisma/client'
import { seedOutlets } from './seeds/01-outlets'
import { seedUsers } from './seeds/02-users'
import { seedInventory, CATEGORIES, RAW_MATERIALS, FINISHED } from './seeds/03-inventory'
import { seedDemoData } from './seeds/04-demo-data'
import { SeedProgress } from './seeds/progress'

import 'dotenv/config'
import { prisma } from '../lib/prisma'

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PROD_SEED !== 'true') {
    console.error('⛔ Refusing to seed database in PRODUCTION mode.')
    console.error('To force seeding, set ALLOW_PROD_SEED=true: ALLOW_PROD_SEED=true pnpm seed')
    process.exit(1)
  }

  // Outlets (7) + Users (5) + Categories + Raw Materials + Finished Items + Demo Sections (6)
  const totalSteps = 7 + 5 + CATEGORIES.length + RAW_MATERIALS.length + FINISHED.length + 6
  const progress = new SeedProgress(totalSteps)

  await seedOutlets(prisma, progress)
  await seedUsers(prisma, progress)
  await seedInventory(prisma, progress)
  await seedDemoData(prisma, progress)

  console.log('✨ All seed modules completed successfully!')
}

main()
  .catch((e) => {
    console.error('\n❌ Seeding pipeline encountered an error:', e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
