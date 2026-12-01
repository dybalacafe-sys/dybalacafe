// pages/api/table-sessions/[id].ts
import { NextApiRequest, NextApiResponse } from 'next'
import { withAuth, JWTPayload } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { can, isAdminRole } from '@/lib/permissions'
import { handleMutationError } from '@/lib/apiError'
import { assertCustomerCreditAvailable, lockCustomerForUpdate } from '@/lib/credit'
import { lockTableSessionForUpdate } from '@/lib/dbLocks'

const POINTS_PER_AMOUNT = 10

const SESSION_DETAIL_INCLUDE = {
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

async function handler(req: NextApiRequest, res: NextApiResponse, user: JWTPayload) {
    const id = Number(req.query.id)
    if (!id || isNaN(id)) return res.status(400).json({ error: 'Invalid session ID' })

    const session = await prisma.tableSession.findUnique({
        where: { id },
        include: SESSION_DETAIL_INCLUDE,
    })
    if (!session) return res.status(404).json({ error: 'Session not found' })

    // Validate outlet assignment for non-superadmin
    if (user.role !== 'SUPER_ADMIN') {
        const hasAccess = await prisma.userOutlet.findUnique({
            where: { userId_outletId: { userId: user.userId, outletId: session.table.outletId } },
        })
        if (!hasAccess) {
            return res.status(403).json({ error: 'Forbidden: You do not have access to this outlet' })
        }
    }

    // GET: full session detail with all rounds
    if (req.method === 'GET') {
        if (!can(user.permissions, user.role, 'tables', 'view')) {
            return res.status(403).json({ error: 'Forbidden: Insufficient permissions to view table sessions' })
        }
        return res.status(200).json(session)
    }

    // PATCH: checkout or cancel an open session
    if (req.method === 'PATCH') {
        const { action, discount, paymentMethod, note, paidAmount } = req.body

        if (action !== 'checkout' && action !== 'cancel') {
            return res.status(400).json({ error: 'Unknown action' })
        }

        if (action === 'cancel') {
            if (!isAdminRole(user.role)) {
                return res.status(403).json({ error: 'Forbidden: Only admins can cancel table sessions' })
            }
            if (session.status !== 'OPEN') {
                return res.status(409).json({ error: `Session is already ${session.status.toLowerCase()}` })
            }

            try {
                const cancelled = await prisma.$transaction(async (tx) => {
                    const lockedSession = await lockTableSessionForUpdate(tx, id)
                    if (!lockedSession) {
                        throw new Error('Session not found')
                    }
                    if (lockedSession.status !== 'OPEN') {
                        throw new Error('Session is already closed or cancelled')
                    }

                    const trimmedNote = note !== undefined && String(note).trim() ? String(note).trim() : null
                    const cancelResult = await tx.tableSession.updateMany({
                        where: { id, status: 'OPEN' },
                        data: {
                            status: 'CANCELLED',
                            closedById: user.userId,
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

                    return await tx.tableSession.findUnique({
                        where: { id },
                        include: SESSION_DETAIL_INCLUDE,
                    })
                }, { timeout: 15000 })

                return res.status(200).json(cancelled)
            } catch (err: unknown) {
                return handleMutationError(res, err, '/api/table-sessions/[id]', 'Cancel session failed', ['already closed', 'cancelled'])
            }
        }

        if (!can(user.permissions, user.role, 'tables', 'edit')) {
            return res.status(403).json({ error: 'Forbidden: Insufficient permissions to close table sessions' })
        }
        if (session.status !== 'OPEN') {
            return res.status(409).json({ error: 'Session already closed' })
        }

        const outletId = session.table.outletId

        try {
            // Transaction: lock session & customer rows, compute latest rounds/totals, deduct stock atomically
            const closed = await prisma.$transaction(async (tx) => {
                const lockedSession = await lockTableSessionForUpdate(tx, id)
                if (!lockedSession) {
                    throw new Error('Session not found')
                }
                if (lockedSession.status === 'CLOSED') {
                    throw new Error('Session already closed or being processed by another cashier')
                }

                const txSession = await tx.tableSession.findUnique({
                    where: { id },
                    include: {
                        table: true,
                        orders: {
                            orderBy: { roundNumber: 'asc' },
                            include: { items: true },
                        },
                    },
                })
                if (!txSession) throw new Error('Session not found')

                // Aggregate all items across all rounds inside transaction
                const productQtyMap = new Map<number, number>()
                for (const order of txSession.orders) {
                    for (const item of order.items) {
                        if (!item.productId) continue
                        const existing = productQtyMap.get(item.productId) || 0
                        productQtyMap.set(item.productId, existing + item.quantity)
                    }
                }

                // Batch fetch products & recipes inside transaction
                const productIds = Array.from(productQtyMap.keys())
                const products = productIds.length > 0
                    ? await tx.product.findMany({
                        where: { id: { in: productIds } },
                        include: {
                            outletProducts: { where: { outletId } },
                            recipeItems: {
                                include: {
                                    ingredient: {
                                        include: { outletProducts: { where: { outletId } } },
                                    },
                                },
                            },
                        },
                    })
                    : []
                const productMap = new Map(products.map((p) => [p.id, p]))

                const recipeMap = new Map<number, Array<{ ingredientId: number; quantity: number; unit: string }>>()
                for (const [productId, totalQty] of Array.from(productQtyMap.entries())) {
                    const product = productMap.get(productId)
                    if (!product) throw new Error(`Product #${productId} not found`)

                    const prodStock = product.outletProducts[0]?.stock ?? 0
                    if (prodStock < totalQty) {
                        throw new Error(`Insufficient stock for ${product.name} (need ${totalQty}, have ${prodStock})`)
                    }
                    for (const ri of product.recipeItems) {
                        const needed = ri.quantity * totalQty
                        const ingStock = ri.ingredient.outletProducts[0]?.stock ?? 0
                        if (ingStock < needed) {
                            throw new Error(`Not enough ${ri.ingredient.name} (need ${needed} ${ri.unit}, have ${ingStock})`)
                        }
                    }
                    if (product.recipeItems.length > 0) {
                        recipeMap.set(productId, product.recipeItems.map(ri => ({
                            ingredientId: ri.ingredientId,
                            quantity: ri.quantity,
                            unit: ri.unit,
                        })))
                    }
                }

                // Calculate totals from locked session orders
                const subtotal = txSession.orders.reduce((sum, order) => {
                    return sum + order.items.reduce((iSum, item) => iSum + item.subtotal, 0)
                }, 0)

                const discountAmt = Math.max(0, Math.min(Number(discount) || 0, subtotal))
                const grandTotal = Math.max(0, subtotal - discountAmt)
                const pointsEarned = Math.floor(grandTotal / POINTS_PER_AMOUNT)

                const paid = Math.max(0, Number(paidAmount) || 0)
                const creditAmount = Math.max(0, grandTotal - paid)

                if (creditAmount > 0) {
                    if (!txSession.customerId) {
                        throw new Error('Credit requires a linked customer')
                    }
                    const lockedCustomer = await lockCustomerForUpdate(tx, txSession.customerId)
                    if (!lockedCustomer) {
                        throw new Error('Customer not found')
                    }
                    assertCustomerCreditAvailable(lockedCustomer, creditAmount)
                }

                const closeResult = await tx.tableSession.updateMany({
                    where: { id, status: 'OPEN' },
                    data: {
                        status: 'CLOSED',
                        closedById: user.userId,
                        closedAt: new Date(),
                        totalAmount: subtotal,
                        discount: discountAmt,
                        grandTotal,
                        paidAmount: paid,
                        creditAmount,
                        creditPaid: creditAmount === 0,
                        paymentMethod: paymentMethod || 'cash',
                        note: note || txSession.note,
                    },
                })

                if (closeResult.count === 0) {
                    throw new Error('Session already closed or being processed by another cashier')
                }

                // Atomic conditional stock updates (aggregated per productId and ordered to avoid deadlocks)
                const stockDecrements = new Map<number, { qty: number; label: string }>()
                const stockLogs: { outletId: number; productId: number; type: string; quantity: number; note: string }[] = []

                const addDecrement = (productId: number, qty: number, label: string) => {
                    const existing = stockDecrements.get(productId)
                    if (existing) {
                        existing.qty += qty
                    } else {
                        stockDecrements.set(productId, { qty, label })
                    }
                }

                for (const [productId, totalQty] of Array.from(productQtyMap.entries())) {
                    const product = productMap.get(productId)
                    addDecrement(productId, totalQty, product?.name || String(productId))
                    stockLogs.push({
                        outletId,
                        productId,
                        type: 'OUT',
                        quantity: totalQty,
                        note: `Table Session #${id} (${txSession.table.name})`,
                    })

                    const recipe = recipeMap.get(productId)
                    if (recipe) {
                        for (const ri of recipe) {
                            const used = ri.quantity * totalQty
                            addDecrement(ri.ingredientId, used, `recipe ingredient #${ri.ingredientId}`)
                            stockLogs.push({
                                outletId,
                                productId: ri.ingredientId,
                                type: 'OUT',
                                quantity: used,
                                note: `Table Session #${id} (ingredient)`,
                            })
                        }
                    }
                }

                const sortedDecrements = Array.from(stockDecrements.entries()).sort(([a], [b]) => a - b)
                for (const [productId, { qty, label }] of sortedDecrements) {
                    const updatedStock = await tx.outletProduct.updateMany({
                        where: { outletId, productId, stock: { gte: qty } },
                        data: { stock: { decrement: qty } },
                    })
                    if (updatedStock.count === 0) {
                        throw new Error(`Insufficient stock for ${label} in concurrent checkout`)
                    }
                }

                if (stockLogs.length > 0) {
                    await tx.stockLog.createMany({ data: stockLogs })
                }

                if (txSession.customerId) {
                    await tx.customer.update({
                        where: { id: txSession.customerId },
                        data: {
                            points: { increment: pointsEarned },
                            creditUsed: { increment: creditAmount },
                        },
                    })
                }

                return await tx.tableSession.findUnique({
                    where: { id },
                    include: SESSION_DETAIL_INCLUDE,
                })
            }, { timeout: 15000 })

            return res.status(200).json(closed)
        } catch (err: unknown) {
            return handleMutationError(res, err, '/api/table-sessions/[id]', 'Checkout failed', ['already closed'])
        }
    }

    return res.status(405).json({ error: 'Method not allowed' })
}

export default withAuth(handler)
