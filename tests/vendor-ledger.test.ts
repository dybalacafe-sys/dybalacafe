import { test } from 'vitest'
import assert from 'node:assert/strict'
import { purchasesService } from '../lib/services/purchases.service'
import { buildSupplierLedger } from '../pages/api/suppliers/[id]/ledger'
import supplierIdHandler from '../pages/api/suppliers/[id]'
import { signToken } from '../lib/auth'
import { DEFAULT_PERMISSIONS } from '../lib/permissions'
import { prisma as defaultPrisma, setPrismaClient } from '../lib/prisma'

test('Restocking Engine: createPurchase increments OutletProduct and logs StockLog only for linked productId items', async () => {
  const upsertedOps: Array<{ outletId: number; productId: number; qty: number }> = []
  const stockLogs: Array<{ outletId: number; productId: number; type: string; quantity: number; note: string }> = []
  let createdPurchaseData: any = null

  const mockPrisma: any = {
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const tx: any = {
        supplier: {
          findUnique: async ({ where }: any) => (where.id === 5 ? { id: 5, name: 'Beverage Distributors' } : null),
        },
        purchase: {
          create: async ({ data }: any) => {
            createdPurchaseData = data
            return { id: 42, ...data, supplier: { id: 5, name: 'Beverage Distributors' }, items: data.items?.create ?? [] }
          },
        },
        outletProduct: {
          upsert: async ({ where, update }: any) => {
            upsertedOps.push({
              outletId: where.outletId_productId.outletId,
              productId: where.outletId_productId.productId,
              qty: update.stock.increment,
            })
            return {}
          },
        },
        stockLog: {
          create: async ({ data }: any) => {
            stockLogs.push(data)
            return data
          },
        },
        expense: {
          create: async ({ data }: any) => data,
        },
      }
      return fn(tx)
    },
  }

  const prevGlobal = (globalThis as any).prisma
  setPrismaClient(mockPrisma)

  try {
    await purchasesService.createPurchase({
      outletId: 2,
      supplierId: 5,
      total: 1500,
      paid: 500,
      items: [
        { productId: 10, name: 'Coke 500ml', quantity: 20, price: 50, subtotal: 1000 },
        { name: 'Delivery Ice Bag', quantity: 1, price: 500, subtotal: 500 }, // custom non-catalog item
      ],
    })

    assert.equal(createdPurchaseData.advancePaid, 500)
    assert.equal(createdPurchaseData.paid, 500)
    assert.equal(createdPurchaseData.due, 1000)
    assert.equal(upsertedOps.length, 1, 'Only catalog item should trigger OutletProduct upsert')
    assert.deepEqual(upsertedOps[0], { outletId: 2, productId: 10, qty: 20 })
    assert.equal(stockLogs.length, 1, 'Only catalog item should write StockLog')
    assert.equal(stockLogs[0].type, 'IN')
    assert.equal(stockLogs[0].quantity, 20)
    assert.match(stockLogs[0].note, /Purchase #42/)
  } finally {
    setPrismaClient(prevGlobal ?? defaultPrisma)
  }
})

test('Ledger Calculator: buildSupplierLedger sorts chronologically and computes runningBalance without double-counting', () => {
  const purchases = [
    {
      id: 1,
      outletId: 1,
      outlet: { id: 1, name: 'Central Warehouse' },
      total: 200,
      advancePaid: 50,
      note: 'Initial stock',
      createdAt: new Date('2026-11-01T10:00:00Z'),
    },
    {
      id: 2,
      outletId: 2,
      outlet: { id: 2, name: 'Lakeside Branch' },
      total: 300,
      advancePaid: 0,
      note: 'Second bill',
      createdAt: new Date('2026-11-03T10:00:00Z'),
    },
  ]

  const payments = [
    {
      id: 10,
      outletId: 1,
      outlet: { id: 1, name: 'Central Warehouse' },
      amount: 150,
      method: 'bank',
      note: 'Cleared bill #1',
      createdAt: new Date('2026-11-02T10:00:00Z'),
      recordedBy: { id: 1, name: 'Admin' },
    },
  ]

  const ledger = buildSupplierLedger(purchases, payments)

  assert.equal(ledger.entries.length, 3)
  assert.equal(ledger.entries[0].id, 'purchase-1')
  assert.equal(ledger.entries[0].runningBalance, 150) // 200 - 50 advance
  assert.equal(ledger.entries[1].id, 'payment-10')
  assert.equal(ledger.entries[1].runningBalance, 0) // 150 - 150 payment
  assert.equal(ledger.entries[2].id, 'purchase-2')
  assert.equal(ledger.entries[2].runningBalance, 300) // 0 + 300

  assert.deepEqual(ledger.summary, {
    totalPurchased: 500,
    totalPaid: 200,
    currentBalance: 300,
  })
})

function createMockReqRes(method: string, id: string, token: string, body?: any) {
  const req: any = {
    method,
    query: { id },
    headers: { authorization: `Bearer ${token}` },
    body,
    cookies: {},
  }
  const res: any = {
    statusCode: 200,
    data: null,
    status(code: number) {
      this.statusCode = code
      return this
    },
    json(payload: any) {
      this.data = payload
      return this
    },
  }
  return { req, res }
}

test('Suppliers [id] API: PUT updates supplier and DELETE blocks on purchases/payments or deletes cleanly', async () => {
  const perms = { ...DEFAULT_PERMISSIONS, expenses: { view: true, edit: true, delete: true } }
  const token = signToken({
    userId: 1,
    name: 'Admin',
    email: 'admin@test.com',
    role: 'ADMIN',
    permissions: perms,
  })

  let deletedLinksFor: number | null = null
  let deletedSupplierId: number | null = null
  let updatedPayload: any = null

  const mockPrisma: any = {
    user: {
      findUnique: async () => ({
        id: 1,
        name: 'Admin',
        email: 'admin@test.com',
        role: 'ADMIN',
        active: true,
        permissions: perms,
      }),
    },
    supplier: {
      findUnique: async ({ where }: any) => {
        if (where.id === 1 || where.id === 2) return { id: where.id, name: 'Test Vendor' }
        return null
      },
      update: async ({ where, data }: any) => {
        updatedPayload = { id: where.id, ...data }
        return updatedPayload
      },
    },
    purchase: {
      count: async ({ where }: any) => (where.supplierId === 1 ? 2 : 0),
    },
    supplierPayment: {
      count: async () => 0,
    },
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const tx: any = {
        outletProductSupplier: {
          deleteMany: async ({ where }: any) => {
            deletedLinksFor = where.supplierId
          },
        },
        supplier: {
          delete: async ({ where }: any) => {
            deletedSupplierId = where.id
          },
        },
      }
      return fn(tx)
    },
  }

  const prevGlobal = (globalThis as any).prisma
  setPrismaClient(mockPrisma)

  try {
    // 1. PUT updates supplier
    const putCtx = createMockReqRes('PUT', '1', token, {
      name: '  Updated Dairy  ',
      phone: '9800000000',
      email: '',
      address: 'Pokhara',
    })
    await supplierIdHandler(putCtx.req, putCtx.res)
    assert.equal(putCtx.res.statusCode, 200)
    assert.equal(updatedPayload.name, 'Updated Dairy')
    assert.equal(updatedPayload.email, null)

    // 2. DELETE blocked with 400 when purchases exist
    const delBlocked = createMockReqRes('DELETE', '1', token)
    await supplierIdHandler(delBlocked.req, delBlocked.res)
    assert.equal(delBlocked.res.statusCode, 400)
    assert.match(delBlocked.res.data.error, /existing purchase bills or payments/)

    // 3. DELETE succeeds when no purchases or payments exist
    const delOk = createMockReqRes('DELETE', '2', token)
    await supplierIdHandler(delOk.req, delOk.res)
    assert.equal(delOk.res.statusCode, 200)
    assert.equal(deletedLinksFor, 2)
    assert.equal(deletedSupplierId, 2)
  } finally {
    setPrismaClient(prevGlobal ?? defaultPrisma)
  }
})

test('Bill-wise payment & deletePurchase: targeted purchaseId payment and soft-delete with remark & stock reversal', async () => {
  const stockDecrements: Array<{ productId: number; qty: number }> = []
  const stockLogs: Array<{ type: string; quantity: number; note: string }> = []
  let softDeletedData: any = null
  let deletedExpenseWhere: any = null

  const mockPrisma: any = {
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const tx: any = {
        $queryRaw: async (strings: TemplateStringsArray) => {
          const sql = strings.join('?')
          if (sql.includes('FROM Supplier')) return [{ id: 5, name: 'Dairy Vendor' }]
          if (sql.includes('FROM Purchase')) {
            return [
              { id: 101, paid: 0, due: 500, note: null, createdAt: new Date('2026-11-01') },
              { id: 102, paid: 0, due: 300, note: null, createdAt: new Date('2026-11-02') },
            ]
          }
          return []
        },
        purchase: {
          findUnique: async ({ where }: any) => {
            if (where.id === 101) {
              return {
                id: 101,
                outletId: 1,
                total: 500,
                advancePaid: 100,
                paid: 100,
                due: 400,
                deletedAt: null,
                supplier: { id: 5, name: 'Dairy Vendor' },
                items: [{ productId: 10, quantity: 5 }],
              }
            }
            return null
          },
          update: async ({ where, data }: any) => {
            if (data.deletedAt) softDeletedData = { id: where.id, ...data }
            return { id: where.id, ...data }
          },
        },
        outletProduct: {
          updateMany: async ({ where, data }: any) => {
            stockDecrements.push({ productId: where.productId, qty: data.stock.decrement })
          },
        },
        stockLog: {
          create: async ({ data }: any) => {
            stockLogs.push(data)
            return data
          },
        },
        expense: {
          create: async ({ data }: any) => data,
          deleteMany: async ({ where }: any) => {
            deletedExpenseWhere = where
          },
        },
        supplierPayment: {
          create: async ({ data }: any) => ({ id: 99, ...data }),
        },
      }
      return fn(tx)
    },
  }

  const prevGlobal = (globalThis as any).prisma
  setPrismaClient(mockPrisma)

  try {
    // 1. Bill-wise payment targeting Bill #102
    const payRes = await purchasesService.allocatePayment({
      outletId: 1,
      supplierId: 5,
      purchaseId: 102,
      amount: 200,
      recordedById: 1,
    })
    assert.equal(payRes.paidAmount, 200)
    assert.equal(payRes.newRemainingDue, 600) // 800 - 200

    // 2. Delete purchase requires remark
    await assert.rejects(
      async () => {
        await purchasesService.deletePurchase({ outletId: 1, purchaseId: 101, userId: 1, remark: '   ' })
      },
      { message: 'A remark is required to delete a purchase bill' }
    )

    // 3. Delete purchase reverses stock, deletes advance expense, and records remark + deletedById
    await purchasesService.deletePurchase({
      outletId: 1,
      purchaseId: 101,
      userId: 7,
      remark: 'Clicked save twice',
    })
    assert.deepEqual(stockDecrements[0], { productId: 10, qty: 5 })
    assert.equal(stockLogs[0].type, 'ADJUSTMENT')
    assert.equal(stockLogs[0].quantity, -5)
    assert.match(stockLogs[0].note, /Clicked save twice/)
    assert.equal(deletedExpenseWhere.amount, 100)
    assert.equal(softDeletedData.deletedById, 7)
    assert.equal(softDeletedData.deleteRemark, 'Clicked save twice')
  } finally {
    setPrismaClient(prevGlobal ?? defaultPrisma)
  }
})
