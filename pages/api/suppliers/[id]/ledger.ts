import { NextApiRequest, NextApiResponse } from 'next'
import { withAuth, JWTPayload, getOutletIdFromRequest } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { can } from '@/lib/permissions'
import { handleApiError } from '@/lib/apiError'

export interface LedgerEntry {
  id: string
  type: 'PURCHASE' | 'PAYMENT'
  referenceId: number
  date: string
  outletId: number
  outletName: string
  description: string
  billAmount: number
  paidAmount: number
  runningBalance: number
  due?: number
  paid?: number
  advancePaid?: number
  method?: string
  recordedBy?: string | null
}

export function buildSupplierLedger(
  purchases: Array<{
    id: number
    outletId: number
    outlet: { id: number; name: string }
    total: number
    advancePaid: number
    paid?: number
    due?: number
    note: string | null
    createdAt: Date
    items?: Array<{ name: string; quantity: number }>
  }>,
  payments: Array<{
    id: number
    outletId: number
    outlet: { id: number; name: string }
    amount: number
    method: string
    note: string | null
    createdAt: Date
    recordedBy?: { id: number; name: string } | null
  }>
) {
  type RawEvent =
    | { kind: 'PURCHASE'; sortTime: number; id: number; data: (typeof purchases)[number] }
    | { kind: 'PAYMENT'; sortTime: number; id: number; data: (typeof payments)[number] }

  const events: RawEvent[] = [
    ...purchases.map((p) => ({
      kind: 'PURCHASE' as const,
      sortTime: new Date(p.createdAt).getTime(),
      id: p.id,
      data: p,
    })),
    ...payments.map((pay) => ({
      kind: 'PAYMENT' as const,
      sortTime: new Date(pay.createdAt).getTime(),
      id: pay.id,
      data: pay,
    })),
  ]

  events.sort((a, b) => {
    if (a.sortTime !== b.sortTime) return a.sortTime - b.sortTime
    if (a.kind !== b.kind) return a.kind === 'PURCHASE' ? -1 : 1
    return a.id - b.id
  })

  let runningBalance = 0
  let totalPurchased = 0
  let totalPaid = 0
  const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

  const entries: LedgerEntry[] = events.map((ev) => {
    if (ev.kind === 'PURCHASE') {
      const p = ev.data
      const rawAdvance = Number(p.advancePaid) || 0
      const legacyPaid = rawAdvance === 0 && (Number(p.paid) || 0) > 0 && payments.length === 0 ? Number(p.paid) : 0
      const advance = round2(rawAdvance || legacyPaid)
      const billTotal = round2(p.total)
      totalPurchased = round2(totalPurchased + billTotal)
      totalPaid = round2(totalPaid + advance)
      runningBalance = round2(runningBalance + billTotal - advance)

      const itemSummary =
        p.items && p.items.length > 0
          ? p.items.map((it) => `${it.name} x${it.quantity}`).join(', ')
          : null

      return {
        id: `purchase-${p.id}`,
        type: 'PURCHASE',
        referenceId: p.id,
        date: new Date(p.createdAt).toISOString(),
        outletId: p.outletId,
        outletName: p.outlet.name,
        description: `Bill #${p.id}${p.note ? ` — ${p.note}` : itemSummary ? ` — ${itemSummary}` : ''}`,
        billAmount: billTotal,
        paidAmount: advance,
        runningBalance,
        due: p.due !== undefined ? round2(p.due) : round2(billTotal - advance),
        paid: p.paid !== undefined ? round2(p.paid) : advance,
        advancePaid: advance,
      }
    } else {
      const pay = ev.data
      const payAmt = round2(pay.amount)
      totalPaid = round2(totalPaid + payAmt)
      runningBalance = round2(runningBalance - payAmt)

      return {
        id: `payment-${pay.id}`,
        type: 'PAYMENT',
        referenceId: pay.id,
        date: new Date(pay.createdAt).toISOString(),
        outletId: pay.outletId,
        outletName: pay.outlet.name,
        description: `Payment (${pay.method})${pay.note ? ` — ${pay.note}` : ''}`,
        billAmount: 0,
        paidAmount: payAmt,
        runningBalance,
        method: pay.method,
        recordedBy: pay.recordedBy?.name ?? null,
      }
    }
  })

  return {
    entries,
    summary: {
      totalPurchased,
      totalPaid,
      currentBalance: runningBalance,
    },
  }
}

async function handler(req: NextApiRequest, res: NextApiResponse, user: JWTPayload) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  if (!can(user.permissions, user.role, 'expenses', 'view')) {
    return res.status(403).json({ error: 'Forbidden: Insufficient permissions to view supplier ledger' })
  }

  const supplierId = Number(req.query.id)
  if (!supplierId || isNaN(supplierId)) {
    return res.status(400).json({ error: 'Valid supplier ID is required' })
  }

  let outletId: number
  try {
    outletId = await getOutletIdFromRequest(req, user)
  } catch (err: unknown) {
    return res.status(403).json({ error: err instanceof Error ? err.message : 'Forbidden: Outlet access denied' })
  }

  try {
    const supplier = await prisma.supplier.findUnique({
      where: { id: supplierId },
      select: { id: true, name: true, phone: true, email: true, address: true },
    })
    if (!supplier) {
      return res.status(404).json({ error: 'Supplier not found' })
    }

    const [purchases, payments] = await Promise.all([
      prisma.purchase.findMany({
        where: { supplierId, outletId, deletedAt: null },
        include: {
          outlet: { select: { id: true, name: true } },
          items: { select: { name: true, quantity: true } },
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.supplierPayment.findMany({
        where: { supplierId, outletId, deletedAt: null },
        include: {
          outlet: { select: { id: true, name: true } },
          recordedBy: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ])

    const ledger = buildSupplierLedger(purchases, payments)

    return res.status(200).json({
      supplier,
      ...ledger,
    })
  } catch (err) {
    return handleApiError(res, err, '/api/suppliers/[id]/ledger')
  }
}

export default withAuth(handler)
