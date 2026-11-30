// pages/api/orders/[id].ts
import { NextApiRequest, NextApiResponse } from 'next'
import { withAuth, JWTPayload } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { can } from '@/lib/permissions'
import { ordersService } from '@/lib/services/orders.service'
import { updateOrderSchema } from '@/lib/schemas/orders.schema'
import { handleMutationError } from '@/lib/apiError'

async function handler(req: NextApiRequest, res: NextApiResponse, user: JWTPayload) {
    const id = Number(req.query.id)
    if (!id || isNaN(id)) return res.status(400).json({ error: 'Invalid order ID' })

    const order = await ordersService.getOrderById(id)
    if (!order) return res.status(404).json({ error: 'Order not found' })

    // Validate outlet assignment for non-superadmin
    if (user.role !== 'SUPER_ADMIN') {
        const hasAccess = await prisma.userOutlet.findUnique({
            where: { userId_outletId: { userId: user.userId, outletId: order.outletId } },
        })
        if (!hasAccess) {
            return res.status(403).json({ error: 'Forbidden: You do not have access to this outlet' })
        }
    }

    // ── GET: single order detail ─────────────────────────────────────────────────
    if (req.method === 'GET') {
        if (!can(user.permissions, user.role, 'orders', 'view')) {
            return res.status(403).json({ error: 'Forbidden: Insufficient permissions to view orders' })
        }
        return res.status(200).json(order)
    }

    // ── PUT: update status, advancePaid, and/or items ───────────────────────────
    if (req.method === 'PUT') {
        if (!can(user.permissions, user.role, 'orders', 'edit')) {
            return res.status(403).json({ error: 'Forbidden: Insufficient permissions to edit orders' })
        }

        const parsed = updateOrderSchema.safeParse(req.body ?? {})
        if (!parsed.success) {
            return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order update payload' })
        }

        const { status, advancePaid, deliveryDate, note, items } = parsed.data

        try {
            const updated = await ordersService.updateOrder(id, {
                status,
                advancePaid,
                deliveryDate,
                note,
                items: items?.map((item) => ({
                    name: item.name,
                    productId: item.productId ?? undefined,
                    quantity: item.quantity,
                    price: item.price,
                })),
            })
            return res.status(200).json(updated)
        } catch (err: unknown) {
            return handleMutationError(res, err, '/api/orders/[id]', 'Order update failed')
        }
    }

    // ── DELETE: cancel order ─────────────────────────────────────────────────────
    if (req.method === 'DELETE') {
        if (!can(user.permissions, user.role, 'orders', 'delete')) {
            return res.status(403).json({ error: 'Forbidden: Insufficient permissions to cancel orders' })
        }
        try {
            await ordersService.cancelOrder(id)
            return res.status(200).json({ success: true })
        } catch (err: unknown) {
            return handleMutationError(res, err, '/api/orders/[id]', 'Order cancellation failed')
        }
    }

    return res.status(405).json({ error: 'Method not allowed' })
}

export default withAuth(handler)
