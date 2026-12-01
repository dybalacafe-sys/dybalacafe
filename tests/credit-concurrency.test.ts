import { test } from 'vitest'
import assert from 'node:assert/strict'
import { assertCustomerCreditAvailable, getAvailableCredit } from '../lib/credit'
import { prisma as defaultPrisma, setPrismaClient } from '../lib/prisma'
import { ordersService } from '../lib/services/orders.service'
import { purchasesService } from '../lib/services/purchases.service'

/**
 * Helper to simulate row-level serialization on `$queryRaw ... FOR UPDATE`
 * inside an in-memory mock Prisma client.
 */
function createRowMutex() {
  const queues = new Map<string, Promise<void>>()
  return async function acquire(key: string): Promise<() => void> {
    const prev = queues.get(key) ?? Promise.resolve()
    let release!: () => void
    const next = new Promise<void>((res) => {
      release = res
    })
    queues.set(key, prev.then(() => next))
    await prev
    return release
  }
}

test('Credit Limit Rule: creditLimit === 0 strictly means no credit allowed', () => {
  assert.equal(getAvailableCredit({ creditLimit: 0, creditUsed: 0 }), 0)
  assert.equal(getAvailableCredit({ creditLimit: -50, creditUsed: 0 }), 0)
  assert.equal(getAvailableCredit({ creditLimit: 5000, creditUsed: 1200 }), 3800)

  // Zero requested credit is allowed even when creditLimit === 0 (paid in full)
  assert.doesNotThrow(() => {
    assertCustomerCreditAvailable({ creditLimit: 0, creditUsed: 0 }, 0)
  })

  // Any positive credit request must be rejected when creditLimit === 0
  assert.throws(
    () => assertCustomerCreditAvailable({ creditLimit: 0, creditUsed: 0 }, 1),
    /credit is disabled|Insufficient customer credit limit/i
  )

  // Exceeding remaining positive limit throws
  assert.throws(
    () => assertCustomerCreditAvailable({ creditLimit: 5000, creditUsed: 3000 }, 2500),
    /Insufficient customer credit limit/i
  )

  // Exact remaining limit succeeds
  assert.doesNotThrow(() => {
    assertCustomerCreditAvailable({ creditLimit: 5000, creditUsed: 3000 }, 2000)
  })
})

test('Concurrency: ordersService enforces FOR UPDATE inside $transaction under parallel clicks', async () => {
  const acquireLock = createRowMutex()
  const customerState = { id: 10, name: 'Test', creditLimit: 5000, creditUsed: 0 }
  const ordersState = new Map<number, {
    id: number
    status: string
    totalAmount: number
    advancePaid: number
    balanceDue: number
    customerId: number | null
  }>()
  let nextOrderId = 1

  const mockPrisma: any = {
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const releases: Array<() => void> = []
      const tx: any = {
        $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const sql = strings.join('?')
          if (sql.includes('FROM Customer')) {
            const cid = Number(values[0])
            releases.push(await acquireLock(`customer:${cid}`))
            return cid === customerState.id ? [{ ...customerState }] : []
          }
          if (sql.includes('FROM `Order`')) {
            const oid = Number(values[0])
            releases.push(await acquireLock(`order:${oid}`))
            const ord = ordersState.get(oid)
            return ord ? [{ ...ord }] : []
          }
          return []
        },
        outlet: {
          findUnique: async () => ({ id: 1, code: 'MAIN' }),
        },
        order: {
          count: async () => ordersState.size,
          create: async ({ data }: any) => {
            const id = nextOrderId++
            const rec = {
              id,
              status: 'PENDING',
              totalAmount: data.totalAmount,
              advancePaid: data.advancePaid,
              balanceDue: data.balanceDue,
              customerId: data.customerId,
            }
            ordersState.set(id, rec)
            return { ...rec, items: [], user: { name: 'Tester' } }
          },
          update: async ({ where, data }: any) => {
            const existing = ordersState.get(where.id)!
            const updated = { ...existing, ...data }
            ordersState.set(where.id, updated)
            return { ...updated, items: [], user: { name: 'Tester' }, customer: { ...customerState } }
          },
          findUnique: async ({ where }: any) => ordersState.get(where.id) ?? null,
        },
        customer: {
          update: async ({ where, data }: any) => {
            if (where.id === customerState.id) {
              if (data.creditUsed?.increment !== undefined) {
                customerState.creditUsed += data.creditUsed.increment
              }
              if (data.creditUsed?.decrement !== undefined) {
                customerState.creditUsed -= data.creditUsed.decrement
              }
            }
            return { ...customerState }
          },
        },
      }
      try {
        return await fn(tx)
      } finally {
        for (const rel of releases.reverse()) rel()
      }
    },
  }

  const prevGlobal = (globalThis as any).prisma
  setPrismaClient(mockPrisma)

  try {
    // 1. Two parallel 3,000 NPR credit orders against a 5,000 NPR limit -> 1 succeeds, 1 fails
    const [r1, r2] = await Promise.allSettled([
      ordersService.createOrder({
        outletId: 1,
        userId: 1,
        customerId: 10,
        customerName: 'Test',
        items: [{ name: 'Cake A', quantity: 1, price: 3000 }],
        advancePaid: 0,
      }),
      ordersService.createOrder({
        outletId: 1,
        userId: 1,
        customerId: 10,
        customerName: 'Test',
        items: [{ name: 'Cake B', quantity: 1, price: 3000 }],
        advancePaid: 0,
      }),
    ])

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled')
    const rejected = [r1, r2].filter((r) => r.status === 'rejected')
    assert.equal(fulfilled.length, 1, 'Exactly one concurrent credit order should succeed')
    assert.equal(rejected.length, 1, 'Second concurrent credit order must be rejected by row lock')
    assert.equal(customerState.creditUsed, 3000, 'creditUsed must stay at 3000 (not 6000)')

    // 2. Parallel full payment updates on order #1 must only decrement creditUsed ONCE
    const orderId = (fulfilled[0] as PromiseFulfilledResult<any>).value.id
    await Promise.all([
      ordersService.updateOrder(orderId, { advancePaid: 3000 }),
      ordersService.updateOrder(orderId, { advancePaid: 3000 }),
    ])
    assert.equal(customerState.creditUsed, 0, 'Concurrent advancePaid updates must not double-decrement creditUsed')

    // 3. Zero credit limit customer cannot create an unpaid order, but CAN create a fully paid order
    customerState.creditLimit = 0
    customerState.creditUsed = 0
    await assert.rejects(
      () =>
        ordersService.createOrder({
          outletId: 1,
          userId: 1,
          customerId: 10,
          customerName: 'Test',
          items: [{ name: 'Pastry', quantity: 1, price: 500 }],
          advancePaid: 0,
        }),
      /credit is disabled|Insufficient customer credit limit/i
    )
    assert.equal(customerState.creditUsed, 0)

    const paidOrder = await ordersService.createOrder({
      outletId: 1,
      userId: 1,
      customerId: 10,
      customerName: 'Test',
      items: [{ name: 'Pastry', quantity: 1, price: 500 }],
      advancePaid: 500,
    })
    assert.equal(paidOrder.balanceDue, 0)

    // 4. Parallel cancelOrder calls on a credit order must only decrement creditUsed ONCE
    customerState.creditLimit = 5000
    const creditOrder = await ordersService.createOrder({
      outletId: 1,
      userId: 1,
      customerId: 10,
      customerName: 'Test',
      items: [{ name: 'Party Box', quantity: 1, price: 2000 }],
      advancePaid: 0,
    })
    assert.equal(customerState.creditUsed, 2000)

    await Promise.all([
      ordersService.cancelOrder(creditOrder.id),
      ordersService.cancelOrder(creditOrder.id),
    ])
    assert.equal(customerState.creditUsed, 0, 'Concurrent cancelOrder must not double-refund creditUsed')
  } finally {
    setPrismaClient(prevGlobal ?? defaultPrisma)
  }
})

test('Concurrency: purchasesService.allocatePayment locks unpaid purchases inside $transaction', async () => {
  const acquireLock = createRowMutex()
  const purchaseState = [
    { id: 1, outletId: 1, supplierId: 7, paid: 2000, due: 8000, note: null as string | null, createdAt: new Date() },
  ]
  const expenses: Array<{ amount: number }> = []

  const mockPrisma: any = {
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const releases: Array<() => void> = []
      const tx: any = {
        $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const sql = strings.join('?')
          if (sql.includes('FROM Supplier')) {
            const sid = Number(values[0])
            releases.push(await acquireLock(`supplier:${sid}`))
            return sid === 7 ? [{ id: 7, name: 'Dairy Vendor' }] : []
          }
          if (sql.includes('FROM Purchase')) {
            const oid = Number(values[0])
            const sid = Number(values[1])
            releases.push(await acquireLock(`purchases:${oid}:${sid}`))
            return purchaseState
              .filter((p) => p.outletId === oid && p.supplierId === sid && p.due > 0)
              .map((p) => ({ ...p }))
          }
          return []
        },
        purchase: {
          update: async ({ where, data }: any) => {
            const idx = purchaseState.findIndex((p) => p.id === where.id)
            purchaseState[idx] = { ...purchaseState[idx], ...data }
            return purchaseState[idx]
          },
        },
        expense: {
          create: async ({ data }: any) => {
            expenses.push({ amount: data.amount })
            return { id: expenses.length, ...data }
          },
        },
      }
      try {
        return await fn(tx)
      } finally {
        for (const rel of releases.reverse()) rel()
      }
    },
  }

  const prevGlobal = (globalThis as any).prisma
  setPrismaClient(mockPrisma)

  try {
    // Two parallel 6,000 NPR allocations on 8,000 NPR due -> exactly 1 succeeds, 1 fails
    const [p1, p2] = await Promise.allSettled([
      purchasesService.allocatePayment({ outletId: 1, supplierId: 7, amount: 6000 }),
      purchasesService.allocatePayment({ outletId: 1, supplierId: 7, amount: 6000 }),
    ])

    const ok = [p1, p2].filter((r) => r.status === 'fulfilled')
    const err = [p1, p2].filter((r) => r.status === 'rejected')
    assert.equal(ok.length, 1, 'Exactly one concurrent payment allocation should succeed')
    assert.equal(err.length, 1, 'Second concurrent allocation must fail due to insufficient remaining due')
    assert.equal(purchaseState[0].due, 2000)
    assert.equal(purchaseState[0].paid, 8000)
    assert.equal(expenses.length, 1, 'Exactly one expense record must be created')
  } finally {
    setPrismaClient(prevGlobal ?? defaultPrisma)
  }
})
