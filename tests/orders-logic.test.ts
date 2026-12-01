import { test } from 'vitest'
import assert from 'node:assert/strict'
import { prisma as defaultPrisma, setPrismaClient } from '../lib/prisma'
import { ordersService } from '../lib/services/orders.service'
import { createOrderSchema, updateOrderSchema } from '../lib/schemas/orders.schema'
import { DEFAULT_PERMISSIONS } from '../lib/permissions'

function createMockReqRes({
  method = 'GET',
  headers = {},
  query = {},
  body = null,
}: {
  method?: string
  headers?: Record<string, string>
  query?: Record<string, unknown>
  body?: unknown
}) {
  const req: any = {
    method,
    headers: { ...headers },
    query: { ...query },
    body,
    cookies: {},
  }
  const res: any = {
    statusCode: 200,
    headers: {},
    _json: null,
    status(code: number) {
      this.statusCode = code
      return this
    },
    json(data: unknown) {
      this._json = data
      return this
    },
    setHeader(key: string, val: string) {
      this.headers[key] = val
      return this
    },
    end() {
      return this
    },
  }
  return { req, res }
}

test('Order schemas accept custom & product items and reject invalid status updates', () => {
  const validCustom = createOrderSchema.safeParse({
    customerName: 'Sita',
    customerPhone: '9800000001',
    items: [{ name: 'Custom Birthday Cake', quantity: 1, price: 2500 }],
    advancePaid: 500,
  })
  assert.equal(validCustom.success, true)

  const validProduct = createOrderSchema.safeParse({
    customerName: 'Ram',
    customerId: 7,
    items: [{ productId: 12, name: 'Croissant Box', quantity: 2, price: 600 }],
    advancePaid: 0,
  })
  assert.equal(validProduct.success, true)

  const missingItemName = createOrderSchema.safeParse({
    customerName: 'Ram',
    items: [{ name: '   ', quantity: 1, price: 100 }],
  })
  assert.equal(missingItemName.success, false)

  assert.equal(updateOrderSchema.safeParse({ status: 'CANCELLED' }).success, true)
  assert.equal(updateOrderSchema.safeParse({ status: 'BOGUS_STATUS' }).success, false)
  assert.equal(updateOrderSchema.safeParse({}).success, false)
})

test('ordersService.updateOrder reverses creditUsed on CANCELLED and blocks reopening or payment edits on cancelled orders', async () => {
  const customerState = { id: 10, name: 'Test', creditLimit: 5000, creditUsed: 0 }
  const ordersState = new Map<number, any>()
  let nextOrderId = 1

  const mockPrisma: any = {
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const tx: any = {
        $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const sql = strings.join('?')
          if (sql.includes('FROM Customer')) {
            return Number(values[0]) === customerState.id ? [{ ...customerState }] : []
          }
          if (sql.includes('FROM `Order`')) {
            const ord = ordersState.get(Number(values[0]))
            return ord ? [{ ...ord }] : []
          }
          return []
        },
        outlet: { findUnique: async () => ({ id: 1, code: 'MAIN' }) },
        order: {
          count: async () => ordersState.size,
          create: async ({ data }: any) => {
            const id = nextOrderId++
            const rec = { id, status: 'PENDING', ...data }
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
              if (data.creditUsed?.increment !== undefined) customerState.creditUsed += data.creditUsed.increment
              if (data.creditUsed?.decrement !== undefined) customerState.creditUsed -= data.creditUsed.decrement
            }
            return { ...customerState }
          },
        },
      }
      return await fn(tx)
    },
  }

  const prev = (globalThis as any).prisma
  setPrismaClient(mockPrisma)

  try {
    const order = await ordersService.createOrder({
      outletId: 1,
      userId: 1,
      customerId: 10,
      customerName: 'Test',
      items: [{ name: 'Wedding Cake', quantity: 1, price: 3000 }],
      advancePaid: 1000,
    })
    assert.equal(order.balanceDue, 2000)
    assert.equal(customerState.creditUsed, 2000)

    // Reject modifying advancePaid simultaneously with status: 'CANCELLED'
    await assert.rejects(
      () => ordersService.updateOrder(order.id, { status: 'CANCELLED', advancePaid: 1500 }),
      /Cannot modify payment while cancelling/i
    )
    assert.equal(customerState.creditUsed, 2000)

    // Cancelling via PUT (with unchanged advancePaid or omitted advancePaid) must reverse creditUsed
    const cancelled = await ordersService.updateOrder(order.id, { status: 'CANCELLED', advancePaid: 1000 })
    assert.equal(cancelled?.status, 'CANCELLED')
    assert.equal(customerState.creditUsed, 0)

    // Calling cancelOrder afterward must be idempotent (no double decrement)
    await ordersService.cancelOrder(order.id)
    assert.equal(customerState.creditUsed, 0)

    // Cannot reopen a cancelled order via PUT
    await assert.rejects(
      () => ordersService.updateOrder(order.id, { status: 'PENDING' }),
      /Cannot reopen a cancelled order/i
    )

    // Reject invalid status
    await assert.rejects(
      () => ordersService.updateOrder(order.id, { status: 'INVALID' }),
      /Invalid order status/i
    )
  } finally {
    setPrismaClient(prev ?? defaultPrisma)
  }
})

test('Customer ledger excludes CANCELLED orders and Customers API preserves creditUsed across orders & tables', async () => {
  const mockCustomer = {
    id: 5,
    name: 'Nabin',
    phone: '9811111111',
    creditLimit: 10000,
    creditUsed: 2200,
    points: 50,
    _count: { orders: 2 },
    sales: [
      {
        id: 1,
        total: 500,
        discount: 0,
        paymentMethod: 'cash',
        createdAt: new Date('2026-11-01T10:00:00Z'),
        items: [{ product: { name: 'Bread' } }],
      },
    ],
    orders: [
      {
        id: 11,
        orderNumber: 'MAIN-0001-ABCD',
        totalAmount: 2000,
        advancePaid: 500,
        balanceDue: 1500,
        paymentStatus: 'PARTIAL',
        status: 'PENDING',
        createdAt: new Date('2026-11-02T10:00:00Z'),
        items: [{ name: 'Cake', quantity: 1 }],
      },
      {
        id: 12,
        orderNumber: 'MAIN-0002-EFGH',
        totalAmount: 3000,
        advancePaid: 0,
        balanceDue: 3000,
        paymentStatus: 'UNPAID',
        status: 'CANCELLED',
        createdAt: new Date('2026-11-03T10:00:00Z'),
        items: [{ name: 'Cancelled Cake', quantity: 1 }],
      },
    ],
    tableSessions: [
      {
        id: 21,
        grandTotal: 1000,
        paidAmount: 300,
        creditAmount: 700,
        creditPaid: false,
        paymentMethod: 'cash',
        openedAt: new Date('2026-11-04T10:00:00Z'),
        closedAt: new Date('2026-11-04T11:00:00Z'),
        table: { name: 'Table 1' },
        creditPayments: [],
      },
    ],
  }

  const mockPrisma: any = {
    user: {
      findUnique: async () => ({
        id: 1,
        email: 'admin@dybala.com',
        name: 'Super Admin',
        role: 'SUPER_ADMIN',
        active: true,
        permissions: DEFAULT_PERMISSIONS,
        outlets: [],
      }),
    },
    customer: {
      findUnique: async () => mockCustomer,
      findMany: async () => [
        {
          ...mockCustomer,
          orders: [{ balanceDue: 1500 }],
        },
      ],
    },
  }

  const prev = (globalThis as any).prisma
  ;(globalThis as any).prisma = mockPrisma
  setPrismaClient(mockPrisma)

  try {
    const { signToken } = await import('../lib/auth')
    const { default: ledgerHandler } = await import('../pages/api/customers/[id]/ledger')
    const { default: customersHandler } = await import('../pages/api/customers/index')

    const token = signToken({
      userId: 1,
      email: 'admin@dybala.com',
      role: 'SUPER_ADMIN',
      name: 'Super Admin',
      permissions: DEFAULT_PERMISSIONS,
    })

    // 1. Ledger excludes CANCELLED order and aligns totalOutstanding with creditUsed (1500 + 700 = 2200)
    const ledgerCtx = createMockReqRes({
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
      query: { id: '5' },
    })
    await ledgerHandler(ledgerCtx.req, ledgerCtx.res)
    assert.equal(ledgerCtx.res.statusCode, 200)
    assert.equal(ledgerCtx.res._json.summary.totalOutstanding, 2200)
    assert.equal(ledgerCtx.res._json.summary.totalCredit, 2200)
    assert.equal(
      ledgerCtx.res._json.entries.some((e: any) => e.ref === 'MAIN-0002-EFGH'),
      false,
      'Cancelled order must not inflate customer ledger balance'
    )

    // 2. Customers list preserves DB creditUsed (2200) instead of overwriting with table-only credit (700)
    const listCtx = createMockReqRes({
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    })
    await customersHandler(listCtx.req, listCtx.res)
    assert.equal(listCtx.res.statusCode, 200)
    assert.equal(listCtx.res._json[0].creditUsed, 2200)
    assert.equal(listCtx.res._json[0].totalCredit, 2200)
  } finally {
    setPrismaClient(prev ?? defaultPrisma)
  }
})


test('ordersService.createOrder supports setting customerCreditLimit for new and zero-limit customers and enforces customers:edit in POST /api/orders', async () => {
  const customers = new Map<number, { id: number; name: string; phone: string; creditLimit: number; creditUsed: number }>()
  let nextCustId = 100
  let nextOrderId = 1

  const mockPrisma: any = {
    user: {
      findUnique: async ({ where }: any) => {
        if (where.id === 10) {
          return {
            id: 10,
            email: 'orders@dybala.com',
            name: 'Orders Only',
            role: 'STAFF',
            active: true,
            permissions: {
              ...DEFAULT_PERMISSIONS,
              orders: { view: true, edit: true, delete: false },
              customers: { view: true, edit: false, delete: false },
            },
            outlets: [{ outletId: 1 }],
          }
        }
        return {
          id: 11,
          email: 'orderscust@dybala.com',
          name: 'Orders & Customers',
          role: 'STAFF',
          active: true,
          permissions: {
            ...DEFAULT_PERMISSIONS,
            orders: { view: true, edit: true, delete: false },
            customers: { view: true, edit: true, delete: false },
          },
          outlets: [{ outletId: 1 }],
        }
      },
    },
    userOutlet: {
      findUnique: async () => ({ userId: 11, outletId: 1 }),
      findFirst: async () => ({ outletId: 1 }),
    },
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const tx: any = {
        $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const sql = strings.join('?')
          if (sql.includes('FROM Customer')) {
            const c = customers.get(Number(values[0]))
            return c ? [{ ...c }] : []
          }
          return []
        },
        outlet: { findUnique: async () => ({ id: 1, code: 'SEK' }) },
        customer: {
          findFirst: async ({ where }: any) => {
            for (const c of Array.from(customers.values())) {
              if (c.phone === where.phone) return { ...c }
            }
            return null
          },
          create: async ({ data }: any) => {
            const id = nextCustId++
            const rec = {
              id,
              name: data.name,
              phone: data.phone,
              creditLimit: data.creditLimit ?? 0,
              creditUsed: data.creditUsed ?? 0,
            }
            customers.set(id, rec)
            return { ...rec }
          },
          update: async ({ where, data }: any) => {
            const c = customers.get(where.id)!
            if (data.creditLimit !== undefined) c.creditLimit = data.creditLimit
            if (data.creditUsed?.increment !== undefined) c.creditUsed += data.creditUsed.increment
            if (data.creditUsed?.decrement !== undefined) c.creditUsed -= data.creditUsed.decrement
            return { ...c }
          },
        },
        order: {
          count: async () => nextOrderId - 1,
          create: async ({ data }: any) => {
            const id = nextOrderId++
            return { id, status: 'PENDING', ...data, items: [], user: { name: 'Staff' } }
          },
        },
      }
      return await fn(tx)
    },
  }

  const prev = (globalThis as any).prisma
  ;(globalThis as any).prisma = mockPrisma
  setPrismaClient(mockPrisma)

  try {
    const { signToken } = await import('../lib/auth')
    const { default: ordersHandler } = await import('../pages/api/orders/index')

    const ordersOnlyToken = signToken({
      userId: 10,
      email: 'orders@dybala.com',
      role: 'STAFF',
      name: 'Orders Only',
      permissions: DEFAULT_PERMISSIONS,
    })

    const ordersAndCustomersToken = signToken({
      userId: 11,
      email: 'orderscust@dybala.com',
      role: 'STAFF',
      name: 'Orders & Customers',
      permissions: DEFAULT_PERMISSIONS,
    })

    // 1. Staff without customers:edit gets 403 when trying to set customerCreditLimit
    const deniedCtx = createMockReqRes({
      method: 'POST',
      headers: { authorization: `Bearer ${ordersOnlyToken}`, 'x-outlet-id': '1' },
      body: {
        customerName: 'New Customer',
        customerPhone: '2521298600',
        customerCreditLimit: 500,
        items: [{ name: 'Black Coffee', quantity: 1, price: 270 }],
        advancePaid: 0,
      },
    })
    await ordersHandler(deniedCtx.req, deniedCtx.res)
    assert.equal(deniedCtx.res.statusCode, 403)

    // 2. Staff with customers:edit succeeds and auto-creates customer with creditLimit=500 & creditUsed=270
    const allowedCtx = createMockReqRes({
      method: 'POST',
      headers: { authorization: `Bearer ${ordersAndCustomersToken}`, 'x-outlet-id': '1' },
      body: {
        customerName: 'New Customer',
        customerPhone: '2521298600',
        customerCreditLimit: 500,
        items: [
          { name: 'Black Coffee', quantity: 1, price: 90 },
          { name: 'Momo', quantity: 1, price: 180 },
        ],
        advancePaid: 0,
      },
    })
    await ordersHandler(allowedCtx.req, allowedCtx.res)
    assert.equal(allowedCtx.res.statusCode, 201)
    assert.equal(allowedCtx.res._json.balanceDue, 270)
    const createdCust = customers.get(100)!
    assert.equal(createdCust.creditLimit, 500)
    assert.equal(createdCust.creditUsed, 270)

    // 3. Cannot lower creditLimit below creditUsed on subsequent order
    await assert.rejects(
      () =>
        ordersService.createOrder({
          outletId: 1,
          userId: 11,
          customerId: 100,
          customerName: 'New Customer',
          customerCreditLimit: 100,
          items: [{ name: 'Tea', quantity: 1, price: 50 }],
          advancePaid: 50,
        }),
      /Credit limit cannot be less than current credit used/i
    )

    // 4. Cannot pass customerCreditLimit > 0 without phone or customerId
    await assert.rejects(
      () =>
        ordersService.createOrder({
          outletId: 1,
          userId: 11,
          customerName: 'Walk-in',
          customerCreditLimit: 500,
          items: [{ name: 'Tea', quantity: 1, price: 50 }],
          advancePaid: 0,
        }),
      /Phone number or existing customer is required to allow credit/i
    )
  } finally {
    setPrismaClient(prev ?? defaultPrisma)
  }
})

test('ordersService.updateOrder supports adding/editing items with atomic balance & credit checks', async () => {
  assert.equal(updateOrderSchema.safeParse({ items: [] }).success, false)
  assert.equal(
    updateOrderSchema.safeParse({
      items: [{ productId: 5, name: 'Coffee', quantity: 2, price: 90 }],
    }).success,
    true
  )

  const customerState = { id: 20, name: 'Bikash', creditLimit: 1000, creditUsed: 0 }
  const ordersState = new Map<number, any>()
  let nextOrderId = 1

  const mockPrisma: any = {
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const tx: any = {
        $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const sql = strings.join('?')
          if (sql.includes('FROM Customer')) {
            return Number(values[0]) === customerState.id ? [{ ...customerState }] : []
          }
          if (sql.includes('FROM `Order`')) {
            const ord = ordersState.get(Number(values[0]))
            return ord ? [{ ...ord }] : []
          }
          return []
        },
        outlet: { findUnique: async () => ({ id: 1, code: 'SEK' }) },
        order: {
          count: async () => ordersState.size,
          create: async ({ data }: any) => {
            const id = nextOrderId++
            const items = (data.items?.create ?? []).map((it: any, idx: number) => ({ id: idx + 1, ...it }))
            const rec = { id, status: 'PENDING', ...data, items }
            ordersState.set(id, rec)
            return { ...rec, user: { name: 'Tester' } }
          },
          update: async ({ where, data }: any) => {
            const existing = ordersState.get(where.id)!
            const nextItems = data.items?.create
              ? data.items.create.map((it: any, idx: number) => ({ id: idx + 10, ...it }))
              : existing.items
            const updated = {
              ...existing,
              ...data,
              items: nextItems,
            }
            ordersState.set(where.id, updated)
            return { ...updated, user: { name: 'Tester' }, customer: { ...customerState } }
          },
          findUnique: async ({ where }: any) => ordersState.get(where.id) ?? null,
        },
        customer: {
          update: async ({ where, data }: any) => {
            if (where.id === customerState.id) {
              if (data.creditUsed?.increment !== undefined) customerState.creditUsed += data.creditUsed.increment
              if (data.creditUsed?.decrement !== undefined) customerState.creditUsed -= data.creditUsed.decrement
            }
            return { ...customerState }
          },
        },
      }
      return await fn(tx)
    },
  }

  const prev = (globalThis as any).prisma
  setPrismaClient(mockPrisma)

  try {
    const created = await ordersService.createOrder({
      outletId: 1,
      userId: 1,
      customerId: 20,
      customerName: 'Bikash',
      items: [{ name: 'Black Coffee', quantity: 1, price: 90 }],
      advancePaid: 0,
    })
    assert.equal(created.totalAmount, 90)
    assert.equal(customerState.creditUsed, 90)

    // Add an item and update quantity (90 -> 450)
    const updated = await ordersService.updateOrder(created.id, {
      items: [
        { name: 'Black Coffee', quantity: 2, price: 90 },
        { name: 'Momo', quantity: 1, price: 270 },
      ],
    })
    assert.equal(updated?.totalAmount, 450)
    assert.equal(updated?.balanceDue, 450)
    assert.equal(updated?.items.length, 2)
    assert.equal(customerState.creditUsed, 450)

    // Adding items that push total past creditLimit (1000) is blocked cleanly
    await assert.rejects(
      () =>
        ordersService.updateOrder(created.id, {
          items: [{ name: 'Expensive Cake', quantity: 1, price: 1500 }],
        }),
      /Insufficient customer credit limit/i
    )
    assert.equal(customerState.creditUsed, 450)

    // Reducing items decreases creditUsed accordingly (450 -> 180)
    const reduced = await ordersService.updateOrder(created.id, {
      items: [{ name: 'Momo', quantity: 1, price: 180 }],
    })
    assert.equal(reduced?.totalAmount, 180)
    assert.equal(customerState.creditUsed, 180)

    // Cannot modify items while cancelling or after cancellation
    await assert.rejects(
      () =>
        ordersService.updateOrder(created.id, {
          status: 'CANCELLED',
          items: [{ name: 'Momo', quantity: 1, price: 180 }],
        }),
      /Cannot modify items while cancelling/i
    )
    await ordersService.cancelOrder(created.id)
    await assert.rejects(
      () =>
        ordersService.updateOrder(created.id, {
          items: [{ name: 'Momo', quantity: 2, price: 180 }],
        }),
      /Cannot modify items of a cancelled order/i
    )
  } finally {
    setPrismaClient(prev ?? defaultPrisma)
  }
})
