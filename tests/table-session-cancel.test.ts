import { test } from 'vitest'
import assert from 'node:assert/strict'
import type { NextApiRequest, NextApiResponse } from 'next'
import { signToken } from '../lib/auth'
import { FULL_PERMISSIONS } from '../lib/permissions'
import { prisma } from '../lib/prisma'
import tableSessionDetailHandler from '../pages/api/table-sessions/[id]'

function createMockReqRes({
  method = 'PATCH',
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

test('Table Session Cancel: enforces ADMIN/SUPER_ADMIN role, empty-session rule, 409 on non-OPEN, and zero inventory side effects', async () => {
  const prismaAny = prisma as unknown as Record<string, any>
  const originalUserFindUnique = prismaAny.user.findUnique
  const originalUserOutletFindUnique = prismaAny.userOutlet.findUnique
  const originalSessionFindUnique = prismaAny.tableSession.findUnique
  const originalTransaction = prismaAny.$transaction

  let currentRole = 'STAFF'
  let currentSessionStatus = 'OPEN'
  let currentItemCount = 1
  let lastUpdateData: Record<string, unknown> | null = null
  let outletProductUpdated = false
  let customerUpdated = false

  prismaAny.user.findUnique = async ({ where }: { where: { id: number } }) => ({
    id: where.id,
    role: currentRole,
    active: true,
    permissions: JSON.stringify(FULL_PERMISSIONS),
    outlets: [{ outletId: 1 }],
  })
  prismaAny.userOutlet.findUnique = async () => ({ userId: 10, outletId: 1 })
  prismaAny.tableSession.findUnique = async () => ({
    id: 55,
    tableId: 3,
    status: currentSessionStatus,
    note: 'Initial note',
    table: { id: 3, outletId: 1, name: 'Table 3' },
    openedBy: { name: 'Waiter' },
    closedBy: currentSessionStatus === 'CANCELLED' ? { name: 'Admin' } : null,
    customer: null,
    orders: currentItemCount > 0 ? [{ id: 1, roundNumber: 1, items: [{ id: 9 }] }] : [],
  })

  prismaAny.$transaction = async (fn: (tx: any) => Promise<unknown>) => {
    const tx = {
      $queryRaw: async () => [{ id: 55, status: currentSessionStatus, note: 'Initial note' }],
      tableOrderItem: {
        count: async () => currentItemCount,
      },
      tableSession: {
        updateMany: async ({ data }: { data: Record<string, unknown> }) => {
          if (currentSessionStatus !== 'OPEN') return { count: 0 }
          currentSessionStatus = String(data.status)
          lastUpdateData = data
          return { count: 1 }
        },
        findUnique: async () => ({
          id: 55,
          status: currentSessionStatus,
          note: (lastUpdateData?.note as string) ?? 'Initial note',
          totalAmount: 0,
          discount: 0,
          grandTotal: 0,
          paidAmount: 0,
          creditAmount: 0,
          table: { id: 3, outletId: 1, name: 'Table 3' },
          openedBy: { name: 'Waiter' },
          closedBy: { name: 'Admin' },
          customer: null,
          orders: [],
        }),
      },
      outletProduct: {
        updateMany: async () => {
          outletProductUpdated = true
          return { count: 1 }
        },
      },
      customer: {
        update: async () => {
          customerUpdated = true
          return {}
        },
      },
    }
    return fn(tx)
  }

  try {
    // 1. STAFF is denied (403) even with FULL_PERMISSIONS
    currentRole = 'STAFF'
    const staffToken = signToken({ userId: 10, email: 'staff@test.com', name: 'Staff', role: 'STAFF', permissions: FULL_PERMISSIONS })
    const staffCall = createMockReqRes({
      method: 'PATCH',
      headers: { authorization: `Bearer ${staffToken}` },
      query: { id: '55' },
      body: { action: 'cancel', note: 'Mistake' },
    })
    await tableSessionDetailHandler(staffCall.req, staffCall.res)
    assert.equal(staffCall.getStatus(), 403)

    // 2. ADMIN cannot cancel a non-empty session (409)
    currentRole = 'ADMIN'
    currentSessionStatus = 'OPEN'
    currentItemCount = 2
    const adminToken = signToken({ userId: 10, email: 'admin@test.com', name: 'Admin', role: 'ADMIN', permissions: FULL_PERMISSIONS })
    const nonEmptyCall = createMockReqRes({
      method: 'PATCH',
      headers: { authorization: `Bearer ${adminToken}` },
      query: { id: '55' },
      body: { action: 'cancel', note: 'Mistake' },
    })
    await tableSessionDetailHandler(nonEmptyCall.req, nonEmptyCall.res)
    assert.equal(nonEmptyCall.getStatus(), 409)

    // 3. ADMIN succeeds (200) on an empty session and frees table without touching stock or customer
    currentItemCount = 0
    const adminCall = createMockReqRes({
      method: 'PATCH',
      headers: { authorization: `Bearer ${adminToken}` },
      query: { id: '55' },
      body: { action: 'cancel', note: 'Opened wrong table' },
    })
    await tableSessionDetailHandler(adminCall.req, adminCall.res)
    assert.equal(adminCall.getStatus(), 200)
    assert.equal((adminCall.getBody() as { status: string }).status, 'CANCELLED')
    assert.equal(lastUpdateData?.['closedById'], 10)
    assert.equal(lastUpdateData?.['note'], 'Opened wrong table')
    assert.equal(outletProductUpdated, false)
    assert.equal(customerUpdated, false)

    // 4. Cancelling an already CANCELLED session returns 409
    const repeatCall = createMockReqRes({
      method: 'PATCH',
      headers: { authorization: `Bearer ${adminToken}` },
      query: { id: '55' },
      body: { action: 'cancel' },
    })
    await tableSessionDetailHandler(repeatCall.req, repeatCall.res)
    assert.equal(repeatCall.getStatus(), 409)
  } finally {
    prismaAny.user.findUnique = originalUserFindUnique
    prismaAny.userOutlet.findUnique = originalUserOutletFindUnique
    prismaAny.tableSession.findUnique = originalSessionFindUnique
    prismaAny.$transaction = originalTransaction
  }
})
