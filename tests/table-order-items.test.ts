import { test } from 'vitest'
import assert from 'node:assert/strict'
import type { NextApiRequest, NextApiResponse } from 'next'
import { signToken } from '../lib/auth'
import { FULL_PERMISSIONS } from '../lib/permissions'
import { prisma } from '../lib/prisma'
import tableOrderItemHandler from '../pages/api/table-orders/items/[id]'

function createMockReqRes({
  method = 'DELETE',
  headers = {},
  query = {},
  body = {},
}: {
  method?: string
  headers?: Record<string, string>
  query?: Record<string, string>
  body?: unknown
}) {
  const req = { method, headers, query, body } as unknown as NextApiRequest
  let statusCode = 200
  let jsonBody: unknown = null
  const res = {
    status(code: number) {
      statusCode = code
      return this
    },
    json(payload: unknown) {
      jsonBody = payload
      return this
    },
    setHeader() {
      return this
    },
  } as unknown as NextApiResponse
  return { req, res, getStatus: () => statusCode, getBody: () => jsonBody }
}

test('Table Order Items API: enforces ADMIN/SUPER_ADMIN, reduces qty, cleans up empty rounds, and blocks non-OPEN sessions', async () => {
  const prismaAny = prisma as unknown as Record<string, any>
  const originalUserFindUnique = prismaAny.user.findUnique
  const originalUserOutletFindUnique = prismaAny.userOutlet.findUnique
  const originalItemFindUnique = prismaAny.tableOrderItem.findUnique
  const originalTransaction = prismaAny.$transaction

  let currentRole = 'STAFF'
  let sessionStatus = 'OPEN'
  let itemQty = 3
  let remainingInRound = 0
  let deletedRoundId: number | null = null
  let updatedItemData: Record<string, unknown> | null = null

  prismaAny.user.findUnique = async ({ where }: { where: { id: number } }) => ({
    id: where.id,
    role: currentRole,
    active: true,
    permissions: JSON.stringify(FULL_PERMISSIONS),
    outlets: [{ outletId: 1 }],
  })
  prismaAny.userOutlet.findUnique = async () => ({ userId: 10, outletId: 1 })
  prismaAny.tableOrderItem.findUnique = async () => ({
    id: 77,
    orderId: 12,
    quantity: itemQty,
    price: 150,
    order: {
      sessionId: 55,
      session: {
        status: sessionStatus,
        table: { outletId: 1 },
      },
    },
  })

  prismaAny.$transaction = async (fn: (tx: any) => Promise<unknown>) => {
    const tx = {
      $queryRaw: async () => [{ id: 55, status: sessionStatus }],
      tableOrderItem: {
        findUnique: async () => ({ id: 77, orderId: 12, quantity: itemQty, price: 150 }),
        update: async ({ data }: { data: Record<string, unknown> }) => {
          itemQty = Number(data.quantity)
          updatedItemData = data
          return { id: 77, quantity: itemQty, subtotal: data.subtotal }
        },
        delete: async () => ({ id: 77 }),
        count: async () => remainingInRound,
      },
      tableOrder: {
        delete: async ({ where }: { where: { id: number } }) => {
          deletedRoundId = where.id
          return { id: where.id }
        },
      },
    }
    return fn(tx)
  }

  try {
    // 1. STAFF is denied (403)
    currentRole = 'STAFF'
    const staffToken = signToken({ userId: 10, email: 'staff@test.com', name: 'Staff', role: 'STAFF', permissions: FULL_PERMISSIONS })
    const staffCall = createMockReqRes({
      method: 'DELETE',
      headers: { authorization: `Bearer ${staffToken}` },
      query: { id: '77' },
    })
    await tableOrderItemHandler(staffCall.req, staffCall.res)
    assert.equal(staffCall.getStatus(), 403)

    // 2. ADMIN reduces quantity from 3 to 2 (200)
    currentRole = 'ADMIN'
    const adminToken = signToken({ userId: 10, email: 'admin@test.com', name: 'Admin', role: 'ADMIN', permissions: FULL_PERMISSIONS })
    const patchCall = createMockReqRes({
      method: 'PATCH',
      headers: { authorization: `Bearer ${adminToken}` },
      query: { id: '77' },
      body: { quantity: 2 },
    })
    await tableOrderItemHandler(patchCall.req, patchCall.res)
    assert.equal(patchCall.getStatus(), 200)
    assert.equal(updatedItemData?.['quantity'], 2)
    assert.equal(updatedItemData?.['subtotal'], 300)

    // 3. ADMIN deletes last item in round -> cleans up empty round (200)
    remainingInRound = 0
    const deleteCall = createMockReqRes({
      method: 'DELETE',
      headers: { authorization: `Bearer ${adminToken}` },
      query: { id: '77' },
    })
    await tableOrderItemHandler(deleteCall.req, deleteCall.res)
    assert.equal(deleteCall.getStatus(), 200)
    assert.equal((deleteCall.getBody() as { deleted: boolean; roundDeleted: boolean }).deleted, true)
    assert.equal((deleteCall.getBody() as { roundDeleted: boolean }).roundDeleted, true)
    assert.equal(deletedRoundId, 12)

    // 4. Non-OPEN session returns 409
    sessionStatus = 'CLOSED'
    const closedCall = createMockReqRes({
      method: 'DELETE',
      headers: { authorization: `Bearer ${adminToken}` },
      query: { id: '77' },
    })
    await tableOrderItemHandler(closedCall.req, closedCall.res)
    assert.equal(closedCall.getStatus(), 409)
  } finally {
    prismaAny.user.findUnique = originalUserFindUnique
    prismaAny.userOutlet.findUnique = originalUserOutletFindUnique
    prismaAny.tableOrderItem.findUnique = originalItemFindUnique
    prismaAny.$transaction = originalTransaction
  }
})
