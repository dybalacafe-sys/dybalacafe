import { NextApiRequest, NextApiResponse } from 'next'
import { withAuth, JWTPayload, getOutletIdFromRequest } from '@/lib/auth'
import { can } from '@/lib/permissions'
import { ordersService } from '@/lib/services/orders.service'
import { createOrderSchema } from '@/lib/schemas/orders.schema'
import { handleMutationError } from '@/lib/apiError'

async function handler(req: NextApiRequest, res: NextApiResponse, user: JWTPayload) {
  const outletId = await getOutletIdFromRequest(req, user)

  if (req.method === 'GET') {
    if (!can(user.permissions, user.role, 'orders', 'view')) {
      return res.status(403).json({ error: 'Forbidden: Insufficient permissions to view orders' })
    }

    const { status, customerId, page, limit, search } = req.query
    const result = await ordersService.getOrders({
      outletId,
      status: status as string | undefined,
      customerId: customerId ? Number(customerId) : undefined,
      search: search as string | undefined,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    })

    return res.status(200).json(result)
  }

  if (req.method === 'POST') {
    if (!can(user.permissions, user.role, 'orders', 'edit')) {
      return res.status(403).json({ error: 'Forbidden: Insufficient permissions to create orders' })
    }

    const parsed = createOrderSchema.safeParse(req.body ?? {})
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order payload' })
    }

    const {
      customerName,
      customerPhone,
      customerId,
      customerCreditLimit,
      deliveryDate,
      note,
      items,
      advancePaid,
    } = parsed.data

    if (customerCreditLimit !== undefined && !can(user.permissions, user.role, 'customers', 'edit')) {
      return res.status(403).json({
        error: 'Forbidden: Insufficient permissions to set customer credit limit',
      })
    }

    try {
      const order = await ordersService.createOrder({
        outletId,
        userId: user.userId,
        customerName,
        customerPhone,
        customerId: customerId ?? undefined,
        customerCreditLimit,
        deliveryDate,
        note,
        items: items.map((item) => ({
          name: item.name,
          productId: item.productId ?? undefined,
          quantity: item.quantity,
          price: item.price,
        })),
        advancePaid,
      })
      return res.status(201).json(order)
    } catch (err: unknown) {
      return handleMutationError(res, err, '/api/orders', 'Order creation failed')
    }
  }

  return res.status(405).json({ error: 'Method not allowed' })
}

export default withAuth(handler)
