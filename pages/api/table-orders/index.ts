// pages/api/table-orders/index.ts
import { NextApiRequest, NextApiResponse } from 'next'
import { withAuth, JWTPayload } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { can } from '@/lib/permissions'
import { handleMutationError } from '@/lib/apiError'
import { lockTableSessionForUpdate } from '@/lib/dbLocks'

async function handler(req: NextApiRequest, res: NextApiResponse, user: JWTPayload) {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' })
    }

    if (!can(user.permissions, user.role, 'tables', 'edit')) {
        return res.status(403).json({ error: 'Forbidden: Insufficient permissions to add table orders' })
    }

    const { sessionId, items, note } = req.body
    const numSessionId = Number(sessionId)

    if (!numSessionId || !items || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Valid sessionId and items are required' })
    }

    for (const item of items) {
        const qty = Number(item.quantity)
        if (isNaN(qty) || qty <= 0 || !Number.isInteger(qty)) {
            return res.status(400).json({ error: 'Quantity must be a positive integer' })
        }
        if (!item.productId && (!item.name || !String(item.name).trim())) {
            return res.status(400).json({ error: 'Item name is required' })
        }
    }

    // Verify session exists and user has outlet access
    const sessionCheck = await prisma.tableSession.findUnique({
        where: { id: numSessionId },
        include: {
            table: { select: { name: true, outletId: true } },
        },
    })
    if (!sessionCheck) return res.status(404).json({ error: 'Session not found' })
    if (sessionCheck.status !== 'OPEN') return res.status(409).json({ error: `Session is already ${sessionCheck.status.toLowerCase()}` })

    if (user.role !== 'SUPER_ADMIN') {
        const hasAccess = await prisma.userOutlet.findUnique({
            where: { userId_outletId: { userId: user.userId, outletId: sessionCheck.table.outletId } },
        })
        if (!hasAccess) {
            return res.status(403).json({ error: 'Forbidden: You do not have access to this outlet' })
        }
    }

    const productIds = items
        .map((it: { productId?: number }) => Number(it.productId))
        .filter((pid: number) => !isNaN(pid) && pid > 0)

    try {
        const tableOrder = await prisma.$transaction(async (tx) => {
            // Lock session row so rounds cannot be added concurrently with checkout or duplicate round numbers
            const lockedSession = await lockTableSessionForUpdate(tx, numSessionId)
            if (!lockedSession) throw new Error('Session not found')
            if (lockedSession.status !== 'OPEN') throw new Error(`Session is already ${lockedSession.status.toLowerCase()}`)

            const existingRounds = await tx.tableOrder.count({
                where: { sessionId: numSessionId },
            })
            const roundNumber = existingRounds + 1

            const products = productIds.length > 0
                ? await tx.product.findMany({
                    where: { id: { in: productIds } },
                    include: { outletProducts: { where: { outletId: sessionCheck.table.outletId } } },
                })
                : []
            const productMap = new Map(products.map((p) => [p.id, p]))

            const orderItems: Array<{
                productId: number | null
                name: string
                quantity: number
                price: number
                subtotal: number
            }> = []

            for (const item of items) {
                const qty = Number(item.quantity)
                let name = item.name ? String(item.name).trim() : ''
                let price = Math.max(0, Number(item.price) || 0)

                if (item.productId) {
                    const product = productMap.get(Number(item.productId))
                    if (!product) throw new Error(`Product #${item.productId} not found`)
                    name = product.name
                    price = product.outletProducts[0]?.price ?? product.price
                }

                if (!name) throw new Error('Item name is required')

                orderItems.push({
                    productId: item.productId ? Number(item.productId) : null,
                    name,
                    quantity: qty,
                    price,
                    subtotal: price * qty,
                })
            }

            return await tx.tableOrder.create({
                data: {
                    sessionId: numSessionId,
                    roundNumber,
                    note: note ? String(note).trim() : null,
                    items: { create: orderItems },
                },
                include: {
                    items: {
                        include: { product: { select: { name: true, unit: true } } },
                    },
                    session: {
                        include: { table: { select: { name: true } } },
                    },
                },
            })
        }, { timeout: 15000 })

        return res.status(201).json(tableOrder)
    } catch (err: unknown) {
        return handleMutationError(res, err, '/api/table-orders', 'Failed to add table order', ['already closed'])
    }
}

export default withAuth(handler)
