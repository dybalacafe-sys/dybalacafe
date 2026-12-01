import { prisma } from '@/lib/prisma'
import { lockTableSessionForUpdate } from '@/lib/dbLocks'
import type { JWTPayload } from '@/lib/auth'

export const SESSION_DETAIL_INCLUDE = {
    table: true,
    openedBy: { select: { name: true } },
    closedBy: { select: { name: true } },
    customer: { select: { id: true, name: true, phone: true, points: true } },
    orders: {
        orderBy: { roundNumber: 'asc' as const },
        include: {
            items: {
                include: { product: { select: { name: true, unit: true } } },
            },
        },
    },
}

/** Verify non-SUPER_ADMIN users are assigned to the target outlet. */
export async function assertOutletAccess(user: Pick<JWTPayload, 'userId' | 'role'>, outletId: number): Promise<void> {
    if (user.role === 'SUPER_ADMIN') return
    const hasAccess = await prisma.userOutlet.findUnique({
        where: { userId_outletId: { userId: user.userId, outletId } },
    })
    if (!hasAccess) {
        throw new Error('Forbidden: You do not have access to this outlet')
    }
}

/**
 * Soft-cancel an OPEN table session only if it has no ordered items.
 * Preserves audit fields (closedById, closedAt, note) with zero financial/inventory side effects.
 */
export async function cancelEmptyTableSession({
    sessionId,
    userId,
    note,
}: {
    sessionId: number
    userId: number
    note?: string
}) {
    return prisma.$transaction(async (tx) => {
        const lockedSession = await lockTableSessionForUpdate(tx, sessionId)
        if (!lockedSession) {
            throw new Error('Session not found')
        }
        if (lockedSession.status !== 'OPEN') {
            throw new Error('Session is already closed or cancelled')
        }

        const itemCount = await tx.tableOrderItem.count({
            where: { order: { sessionId } },
        })
        if (itemCount > 0) {
            throw new Error('Cannot cancel a session with ordered items. Remove all items first.')
        }

        const trimmedNote = note !== undefined && note.trim() ? note.trim() : null
        const cancelResult = await tx.tableSession.updateMany({
            where: { id: sessionId, status: 'OPEN' },
            data: {
                status: 'CANCELLED',
                closedById: userId,
                closedAt: new Date(),
                totalAmount: 0,
                discount: 0,
                grandTotal: 0,
                paidAmount: 0,
                creditAmount: 0,
                creditPaid: true,
                ...(trimmedNote ? { note: trimmedNote } : {}),
            },
        })

        if (cancelResult.count === 0) {
            throw new Error('Session is already closed or cancelled')
        }

        return tx.tableSession.findUnique({
            where: { id: sessionId },
            include: SESSION_DETAIL_INCLUDE,
        })
    }, { timeout: 15000 })
}

/**
 * Reduce quantity of or completely remove a TableOrderItem from an OPEN session.
 * Automatically deletes the parent TableOrder round if no items remain in it.
 */
export async function updateOrRemoveTableOrderItem({
    itemId,
    sessionId,
    quantity,
}: {
    itemId: number
    sessionId: number
    quantity: number
}) {
    if (!Number.isInteger(quantity) || quantity < 0) {
        throw new Error('Quantity must be a non-negative integer')
    }

    return prisma.$transaction(async (tx) => {
        const lockedSession = await lockTableSessionForUpdate(tx, sessionId)
        if (!lockedSession) {
            throw new Error('Session not found')
        }
        if (lockedSession.status !== 'OPEN') {
            throw new Error('Session is already closed or cancelled')
        }

        const existing = await tx.tableOrderItem.findUnique({
            where: { id: itemId },
            select: { id: true, orderId: true, quantity: true, price: true },
        })
        if (!existing) {
            throw new Error('Order item not found')
        }

        if (quantity === 0) {
            await tx.tableOrderItem.delete({ where: { id: itemId } })
            const remaining = await tx.tableOrderItem.count({
                where: { orderId: existing.orderId },
            })
            if (remaining === 0) {
                await tx.tableOrder.delete({ where: { id: existing.orderId } })
            }
            return { deleted: true, roundDeleted: remaining === 0, itemId, sessionId }
        }

        if (quantity > existing.quantity) {
            throw new Error('New quantity cannot exceed current item quantity')
        }

        const updated = await tx.tableOrderItem.update({
            where: { id: itemId },
            data: {
                quantity,
                subtotal: existing.price * quantity,
            },
        })

        return { deleted: false, roundDeleted: false, itemId, sessionId, item: updated }
    }, { timeout: 15000 })
}
