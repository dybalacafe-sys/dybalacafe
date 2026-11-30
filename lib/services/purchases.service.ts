import { prisma } from '@/lib/prisma'
import { lockSupplierForUpdate, lockUnpaidPurchasesForUpdate } from '@/lib/dbLocks'

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export interface CreatePurchaseInput {
  outletId: number
  supplierId: number
  total: number
  paid?: number
  note?: string
  date?: string
  createdById?: number
  items?: Array<{
    productId?: number
    name?: string
    quantity?: number
    price?: number
    subtotal?: number
  }>
}

export interface AllocatePaymentInput {
  outletId: number
  supplierId: number
  purchaseId?: number
  amount: number
  method?: string
  recordedById?: number
  note?: string
  date?: string
}

export interface DeletePurchaseInput {
  outletId: number
  purchaseId: number
  userId: number
  remark: string
}

export const purchasesService = {
  async getPurchases(outletId: number, supplierId?: number) {
    const where: Record<string, unknown> = { outletId, deletedAt: null }
    if (supplierId) {
      where.supplierId = supplierId
    }

    return await prisma.purchase.findMany({
      where,
      include: {
        supplier: {
          select: { id: true, name: true, phone: true },
        },
        createdBy: {
          select: { id: true, name: true },
        },
        updatedBy: {
          select: { id: true, name: true },
        },
        items: true,
      },
      orderBy: { createdAt: 'desc' },
    })
  },

  async createPurchase({
    outletId,
    supplierId,
    total,
    paid = 0,
    note,
    items = [],
    date,
    createdById,
  }: CreatePurchaseInput) {
    const numSupplierId = Number(supplierId)
    const numTotal = round2(Number(total))
    const numPaid = round2(Number(paid) || 0)

    if (!numSupplierId || isNaN(numSupplierId) || isNaN(numTotal) || numTotal <= 0) {
      throw new Error('Valid supplier and positive total amount are required')
    }

    if (isNaN(numPaid) || numPaid < 0 || numPaid > numTotal) {
      throw new Error('Paid amount must be between 0 and the total bill amount')
    }

    const numDue = round2(numTotal - numPaid)
    const purchaseDate = date ? new Date(date) : new Date()

    return await prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.findUnique({
        where: { id: numSupplierId },
      })
      if (!supplier) throw new Error('Supplier not found')

      const normalizedItems = Array.isArray(items)
        ? items.map((it) => {
            const qty = Number(it.quantity) || 1
            const price = round2(Number(it.price) || 0)
            return {
              productId: it.productId ? Number(it.productId) : null,
              name: it.name || 'Supply Item',
              quantity: qty,
              price,
              subtotal: round2(Number(it.subtotal) || qty * price),
            }
          })
        : []

      const p = await tx.purchase.create({
        data: {
          outletId,
          supplierId: numSupplierId,
          total: numTotal,
          advancePaid: numPaid,
          paid: numPaid,
          due: numDue,
          note: note ? String(note).trim() : null,
          createdAt: purchaseDate,
          ...(createdById ? { createdById, updatedById: createdById } : {}),
          items:
            normalizedItems.length > 0
              ? {
                  create: normalizedItems,
                }
              : undefined,
        },
        include: {
          supplier: true,
          items: true,
        },
      })

      // Restock linked catalog products in the target outlet and log stock movement
      for (const item of normalizedItems) {
        if (!item.productId || item.quantity <= 0) continue

        await tx.outletProduct.upsert({
          where: {
            outletId_productId: {
              outletId,
              productId: item.productId,
            },
          },
          update: {
            stock: { increment: item.quantity },
            active: true,
          },
          create: {
            outletId,
            productId: item.productId,
            stock: item.quantity,
            minStock: 5,
            active: true,
          },
        })

        await tx.stockLog.create({
          data: {
            outletId,
            productId: item.productId,
            type: 'IN',
            quantity: item.quantity,
            note: `Purchase #${p.id} (${supplier.name})`,
          },
        })
      }

      // If paid upfront, record operating expense
      if (numPaid > 0) {
        await tx.expense.create({
          data: {
            outletId,
            category: 'Supplies',
            amount: numPaid,
            description: `Vendor bill #${p.id} (${supplier.name})${note ? ' - ' + note : ''}`,
            date: purchaseDate,
            ...(createdById ? { createdById, updatedById: createdById } : {}),
          },
        })
      }

      return p
    }, { timeout: 15000 })
  },

  async allocatePayment({
    outletId,
    supplierId,
    purchaseId,
    amount,
    method = 'cash',
    recordedById,
    note,
    date,
  }: AllocatePaymentInput) {
    const numSupplierId = Number(supplierId)
    const numAmount = round2(Number(amount))
    if (!numSupplierId || isNaN(numSupplierId) || isNaN(numAmount) || numAmount <= 0) {
      throw new Error('Valid supplierId and positive payment amount are required')
    }

    const paymentDate = date ? new Date(date) : new Date()

    return await prisma.$transaction(async (tx) => {
      // Lock supplier and unpaid purchase rows inside transaction to prevent concurrent allocation races
      const supplier = await lockSupplierForUpdate(tx, numSupplierId)
      if (!supplier) throw new Error('Supplier not found')

      const unpaidPurchases = await lockUnpaidPurchasesForUpdate(tx, outletId, numSupplierId)

      let targetPurchases = unpaidPurchases
      if (purchaseId !== undefined && purchaseId !== null && !isNaN(Number(purchaseId))) {
        const target = unpaidPurchases.find((p) => p.id === Number(purchaseId))
        if (!target) {
          throw new Error('Purchase bill not found or already settled')
        }
        if (numAmount > target.due) {
          throw new Error(
            `Payment amount (NPR ${numAmount.toLocaleString()}) exceeds bill due (NPR ${target.due.toLocaleString()})`
          )
        }
        targetPurchases = [target]
      }

      const totalOutstanding = unpaidPurchases.reduce((sum, p) => sum + p.due, 0)
      if (totalOutstanding <= 0) {
        throw new Error('This supplier has no outstanding credit balance')
      }

      if (numAmount > totalOutstanding) {
        throw new Error(
          `Payment amount (NPR ${numAmount.toLocaleString()}) exceeds total outstanding due (NPR ${totalOutstanding.toLocaleString()})`
        )
      }

      let remaining = numAmount
      for (const p of targetPurchases) {
        if (remaining <= 0) break

        const payThis = round2(Math.min(remaining, p.due))
        const newPaid = round2(p.paid + payThis)
        const newDue = round2(p.due - payThis)

        await tx.purchase.update({
          where: { id: p.id },
          data: {
            paid: newPaid,
            due: newDue,
            ...(recordedById ? { updatedById: recordedById } : {}),
            note: p.note
              ? `${p.note} | Paid NPR ${payThis.toLocaleString()} on ${paymentDate.toISOString().slice(0, 10)}`
              : `Paid NPR ${payThis.toLocaleString()} on ${paymentDate.toISOString().slice(0, 10)}`,
          },
        })

        remaining = round2(remaining - payThis)
      }

      const billPrefix = purchaseId ? `Bill #${purchaseId}` : ''
      const ledgerNote = [billPrefix, note ? String(note).trim() : ''].filter(Boolean).join(' — ') || null

      // Record standalone supplier payment for the chronological ledger
      let paymentRecord = null
      if (recordedById && tx.supplierPayment) {
        paymentRecord = await tx.supplierPayment.create({
          data: {
            supplierId: numSupplierId,
            outletId,
            amount: numAmount,
            method: method || 'cash',
            note: ledgerNote,
            recordedById,
            updatedById: recordedById,
            createdAt: paymentDate,
          },
        })
      }

      // Record cash payment in operating expenses
      await tx.expense.create({
        data: {
          outletId,
          category: 'Supplies',
          amount: numAmount,
          description: `Vendor Credit Payment (${supplier.name})${ledgerNote ? ' - ' + ledgerNote : ''}`,
          date: paymentDate,
          ...(recordedById ? { createdById: recordedById, updatedById: recordedById } : {}),
        },
      })

      return {
        totalOutstanding,
        paidAmount: numAmount,
        newRemainingDue: round2(totalOutstanding - numAmount),
        payment: paymentRecord,
      }
    }, { timeout: 15000 })
  },

  async deletePurchase({ outletId, purchaseId, userId, remark }: DeletePurchaseInput) {
    const trimmedRemark = typeof remark === 'string' ? remark.trim() : ''
    if (!trimmedRemark) {
      throw new Error('A remark is required to delete a purchase bill')
    }

    return await prisma.$transaction(async (tx) => {
      const purchase = await tx.purchase.findUnique({
        where: { id: purchaseId },
        include: {
          items: true,
          supplier: { select: { id: true, name: true } },
        },
      })

      if (!purchase || purchase.outletId !== outletId || purchase.deletedAt) {
        throw new Error('Purchase bill not found')
      }

      if (purchase.paid > purchase.advancePaid) {
        throw new Error('Cannot delete a bill that already has subsequent payments recorded')
      }

      // Reverse restocked catalog items and write StockLog
      for (const item of purchase.items) {
        if (!item.productId || item.quantity <= 0) continue

        await tx.outletProduct.updateMany({
          where: {
            outletId,
            productId: item.productId,
          },
          data: {
            stock: { decrement: item.quantity },
          },
        })

        await tx.stockLog.create({
          data: {
            outletId,
            productId: item.productId,
            type: 'ADJUSTMENT',
            quantity: -item.quantity,
            note: `Voided Purchase #${purchase.id} (${purchase.supplier?.name ?? 'Vendor'}): ${trimmedRemark}`,
          },
        })
      }

      // Reverse upfront operating expense if advance was paid
      if (purchase.advancePaid > 0) {
        await tx.expense.deleteMany({
          where: {
            outletId,
            category: 'Supplies',
            amount: purchase.advancePaid,
            description: { startsWith: `Vendor bill #${purchase.id}` },
          },
        })
      }

      return await tx.purchase.update({
        where: { id: purchase.id },
        data: {
          deletedAt: new Date(),
          deletedById: userId,
          deleteRemark: trimmedRemark,
          updatedById: userId,
        },
      })
    }, { timeout: 15000 })
  },
}
