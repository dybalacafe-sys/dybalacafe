// pages/api/table-orders/items/[id].ts
import { NextApiRequest, NextApiResponse } from 'next'
import { withAuth, JWTPayload } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { isAdminRole } from '@/lib/permissions'
import { handleMutationError } from '@/lib/apiError'
import { assertOutletAccess, updateOrRemoveTableOrderItem } from '@/lib/services/tables.service'

async function handler(req: NextApiRequest, res: NextApiResponse, user: JWTPayload) {
    if (req.method !== 'PATCH' && req.method !== 'DELETE') {
        return res.status(405).json({ error: 'Method not allowed' })
    }

    if (!isAdminRole(user.role)) {
        return res.status(403).json({ error: 'Forbidden: Only admins can remove or reduce table order items' })
    }

    const id = Number(req.query.id)
    if (!id || isNaN(id)) {
        return res.status(400).json({ error: 'Invalid order item ID' })
    }

    const item = await prisma.tableOrderItem.findUnique({
        where: { id },
        include: {
            order: {
                select: {
                    sessionId: true,
                    session: {
                        select: {
                            status: true,
                            table: { select: { outletId: true } },
                        },
                    },
                },
            },
        },
    })

    if (!item) {
        return res.status(404).json({ error: 'Order item not found' })
    }

    try {
        await assertOutletAccess(user, item.order.session.table.outletId)
    } catch (err: unknown) {
        return res.status(403).json({ error: err instanceof Error ? err.message : 'Forbidden' })
    }

    if (item.order.session.status !== 'OPEN') {
        return res.status(409).json({ error: `Session is already ${item.order.session.status.toLowerCase()}` })
    }

    const targetQty = req.method === 'DELETE' ? 0 : Number(req.body?.quantity)
    if (req.method === 'PATCH' && (req.body?.quantity === undefined || isNaN(targetQty))) {
        return res.status(400).json({ error: 'Valid quantity is required' })
    }

    try {
        const result = await updateOrRemoveTableOrderItem({
            itemId: id,
            sessionId: item.order.sessionId,
            quantity: targetQty,
        })
        return res.status(200).json(result)
    } catch (err: unknown) {
        return handleMutationError(res, err, '/api/table-orders/items/[id]', 'Failed to update order item', [
            'already closed',
            'cancelled',
        ])
    }
}

export default withAuth(handler)
