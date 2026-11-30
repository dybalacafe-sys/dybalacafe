import { prisma } from '@/lib/prisma'
import { assertCustomerCreditAvailable, lockCustomerForUpdate } from '@/lib/credit'
import { lockOrderForUpdate } from '@/lib/dbLocks'
import { ORDER_STATUSES } from '@/lib/schemas/orders.schema'

export interface OrderItemInput {
  name: string
  productId?: number
  quantity: number
  price: number
}

export interface CreateOrderInput {
  outletId: number
  userId: number
  customerName: string
  customerPhone?: string
  customerId?: number
  customerCreditLimit?: number
  deliveryDate?: string
  note?: string
  items: OrderItemInput[]
  advancePaid?: number
}

export interface UpdateOrderInput {
  status?: string
  advancePaid?: number
  deliveryDate?: string
  note?: string
  items?: OrderItemInput[]
}

export interface GetOrdersParams {
  outletId: number
  status?: string
  customerId?: number
  search?: string
  page?: number
  limit?: number
}

function normalizeOrderItems(items: OrderItemInput[]) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('At least one item is required')
  }

  let total = 0
  const orderItems = items.map((item) => {
    const qty = Number(item.quantity)
    if (isNaN(qty) || qty <= 0) {
      throw new Error('Item quantity must be a positive number')
    }
    const price = Number(item.price)
    if (isNaN(price) || price < 0) {
      throw new Error('Item price must be a non-negative number')
    }
    const name = String(item.name ?? '').trim()
    const productId = item.productId ? Number(item.productId) : null
    if (!name && !productId) {
      throw new Error('Each item must include a name or productId')
    }
    const subtotal = price * qty
    total += subtotal
    return {
      name,
      productId,
      quantity: qty,
      price,
      subtotal,
    }
  })

  return { total, orderItems }
}

export const ordersService = {
  async getOrders({ outletId, status, customerId, search, page = 1, limit = 50 }: GetOrdersParams) {
    const pageNum = Math.max(1, page)
    const limitNum = Math.min(100, Math.max(1, limit))
    const skip = (pageNum - 1) * limitNum

    const where: Record<string, unknown> = { outletId }
    if (status) where.status = status
    if (customerId) where.customerId = customerId
    if (search) {
      where.OR = [
        { customerName: { contains: search } },
        { orderNumber: { contains: search } },
      ]
    }

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: {
          items: { include: { product: true } },
          customer: true,
          user: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limitNum,
      }),
      prisma.order.count({ where }),
    ])

    return { orders, total, page: pageNum, limit: limitNum }
  },

  async getOrderById(id: number) {
    return await prisma.order.findUnique({
      where: { id },
      include: {
        items: true,
        user: { select: { name: true } },
        customer: { select: { id: true, name: true, phone: true, creditLimit: true, creditUsed: true } },
      },
    })
  },

  async createOrder({
    outletId,
    userId,
    customerName,
    customerPhone,
    customerId,
    customerCreditLimit,
    deliveryDate,
    note,
    items,
    advancePaid = 0,
  }: CreateOrderInput) {
    if (!customerName || !items || !Array.isArray(items) || items.length === 0) {
      throw new Error('Customer name and items are required')
    }

    const { total, orderItems } = normalizeOrderItems(items)

    const advance = Number(advancePaid) || 0
    if (isNaN(advance) || advance < 0) {
      throw new Error('Advance paid must be a non-negative number')
    }
    if (advance > total) {
      throw new Error('Advance paid cannot exceed the total order amount')
    }

    const requestedLimit =
      customerCreditLimit !== undefined ? Number(customerCreditLimit) : undefined
    if (requestedLimit !== undefined && (isNaN(requestedLimit) || requestedLimit < 0)) {
      throw new Error('Credit limit must be a non-negative number')
    }

    const balance = total - advance
    let paymentStatus: 'UNPAID' | 'PARTIAL' | 'PAID' = 'UNPAID'
    if (advance >= total) paymentStatus = 'PAID'
    else if (advance > 0) paymentStatus = 'PARTIAL'

    const trimmedPhone = customerPhone ? String(customerPhone).trim() : null

    if (requestedLimit !== undefined && requestedLimit > 0 && !customerId && !trimmedPhone) {
      throw new Error('Phone number or existing customer is required to allow credit')
    }

    return await prisma.$transaction(async (tx) => {
      const outlet = await tx.outlet.findUnique({ where: { id: outletId } })
      const outletCode = outlet?.code || 'ORD'

      // Fill missing item names from Product if only productId was sent
      for (const item of orderItems) {
        if (!item.name && item.productId) {
          const prod = await tx.product?.findUnique?.({
            where: { id: item.productId },
            select: { name: true },
          })
          if (!prod?.name) {
            throw new Error('Item name is required')
          }
          item.name = prod.name
        }
      }

      // Resolve customer inside transaction
      let resolvedCustomerId: number | null = customerId ? Number(customerId) : null
      let autoCreatedWithLimit = false
      if (!resolvedCustomerId && trimmedPhone) {
        const existing = await tx.customer.findFirst({ where: { phone: trimmedPhone } })
        if (existing) {
          resolvedCustomerId = existing.id
        } else {
          const initialLimit = requestedLimit !== undefined && requestedLimit > 0 ? requestedLimit : 0
          const created = await tx.customer.create({
            data: {
              name: customerName.trim(),
              phone: trimmedPhone,
              type: 'regular',
              points: 0,
              creditLimit: initialLimit,
              creditUsed: 0,
            },
          })
          resolvedCustomerId = created.id
          autoCreatedWithLimit = initialLimit > 0
        }
      }

      if (resolvedCustomerId) {
        const lockedCustomer = await lockCustomerForUpdate(tx, resolvedCustomerId)
        if (!lockedCustomer) {
          throw new Error('Customer not found')
        }
        if (
          !autoCreatedWithLimit &&
          requestedLimit !== undefined &&
          requestedLimit > 0 &&
          requestedLimit !== lockedCustomer.creditLimit
        ) {
          if (requestedLimit < lockedCustomer.creditUsed) {
            throw new Error(
              `Credit limit cannot be less than current credit used (NPR ${lockedCustomer.creditUsed.toLocaleString()})`
            )
          }
          await tx.customer.update({
            where: { id: resolvedCustomerId },
            data: { creditLimit: requestedLimit },
          })
          lockedCustomer.creditLimit = requestedLimit
        }
        if (balance > 0) {
          assertCustomerCreditAvailable(lockedCustomer, balance)
        }
      }

      // Collision-safe unique order number generation inside transaction
      const count = await tx.order.count({ where: { outletId } })
      const baseNum = String(count + 1).padStart(4, '0')
      const randomSuffix = Math.random().toString(36).substring(2, 6).toUpperCase()
      const orderNumber = `${outletCode}-${baseNum}-${randomSuffix}`

      const order = await tx.order.create({
        data: {
          orderNumber,
          outletId,
          customerName: customerName.trim(),
          customerPhone: trimmedPhone,
          customerId: resolvedCustomerId,
          userId,
          totalAmount: total,
          advancePaid: advance,
          balanceDue: balance,
          paymentStatus,
          deliveryDate: deliveryDate ? new Date(deliveryDate) : null,
          note: note ? String(note).trim() : null,
          items: { create: orderItems },
        },
        include: { items: true, user: { select: { name: true } } },
      })

      if (resolvedCustomerId && balance > 0) {
        await tx.customer.update({
          where: { id: resolvedCustomerId },
          data: { creditUsed: { increment: balance } },
        })
      }

      return order
    }, { timeout: 15000 })
  },

  async updateOrder(id: number, input: UpdateOrderInput) {
    if (
      input.status !== undefined &&
      !ORDER_STATUSES.includes(input.status as (typeof ORDER_STATUSES)[number])
    ) {
      throw new Error('Invalid order status')
    }

    const normalizedItems = input.items !== undefined ? normalizeOrderItems(input.items) : null

    return await prisma.$transaction(async (tx) => {
      const order = await lockOrderForUpdate(tx, id)
      if (!order) throw new Error('Order not found')

      if (order.status === 'CANCELLED') {
        if (input.advancePaid !== undefined && Number(input.advancePaid) !== order.advancePaid) {
          throw new Error('Cannot modify payment of a cancelled order')
        }
        if (normalizedItems !== null) {
          throw new Error('Cannot modify items of a cancelled order')
        }
        if (input.status !== undefined && input.status !== 'CANCELLED') {
          throw new Error('Cannot reopen a cancelled order')
        }
        return await tx.order.findUnique({
          where: { id },
          include: {
            items: true,
            user: { select: { name: true } },
            customer: { select: { id: true, name: true, phone: true, creditLimit: true, creditUsed: true } },
          },
        })
      }

      // Transitioning an active order to CANCELLED via PUT must reverse outstanding creditUsed
      if (input.status === 'CANCELLED') {
        if (input.advancePaid !== undefined && Number(input.advancePaid) !== order.advancePaid) {
          throw new Error('Cannot modify payment while cancelling an order')
        }
        if (normalizedItems !== null) {
          throw new Error('Cannot modify items while cancelling an order')
        }
        if (order.customerId && order.balanceDue > 0) {
          const lockedCustomer = await lockCustomerForUpdate(tx, order.customerId)
          if (!lockedCustomer) throw new Error('Customer not found')
          const decrementAmt = Math.min(lockedCustomer.creditUsed, order.balanceDue)
          if (decrementAmt > 0) {
            await tx.customer.update({
              where: { id: order.customerId },
              data: { creditUsed: { decrement: decrementAmt } },
            })
          }
        }
        return await tx.order.update({
          where: { id },
          data: { status: 'CANCELLED' },
          include: {
            items: true,
            user: { select: { name: true } },
            customer: { select: { id: true, name: true, phone: true, creditLimit: true, creditUsed: true } },
          },
        })
      }

      if (normalizedItems) {
        for (const item of normalizedItems.orderItems) {
          if (!item.name && item.productId) {
            const prod = await tx.product?.findUnique?.({
              where: { id: item.productId },
              select: { name: true },
            })
            if (!prod?.name) {
              throw new Error('Item name is required')
            }
            item.name = prod.name
          }
        }
      }

      const newTotal = normalizedItems ? normalizedItems.total : order.totalAmount
      const newAdvance = input.advancePaid !== undefined ? Number(input.advancePaid) : order.advancePaid
      if (isNaN(newAdvance) || newAdvance > newTotal || newAdvance < 0) {
        throw new Error('Advance must be between 0 and order total')
      }

      const newBalance = newTotal - newAdvance
      let paymentStatus: 'UNPAID' | 'PARTIAL' | 'PAID' = 'UNPAID'
      if (newAdvance >= newTotal) paymentStatus = 'PAID'
      else if (newAdvance > 0) paymentStatus = 'PARTIAL'

      const balanceDelta = newBalance - order.balanceDue
      if (order.customerId && balanceDelta !== 0) {
        const lockedCustomer = await lockCustomerForUpdate(tx, order.customerId)
        if (!lockedCustomer) throw new Error('Customer not found')

        if (balanceDelta > 0) {
          assertCustomerCreditAvailable(lockedCustomer, balanceDelta)
          await tx.customer.update({
            where: { id: order.customerId },
            data: { creditUsed: { increment: balanceDelta } },
          })
        } else {
          const decrementAmt = Math.min(lockedCustomer.creditUsed, Math.abs(balanceDelta))
          if (decrementAmt > 0) {
            await tx.customer.update({
              where: { id: order.customerId },
              data: { creditUsed: { decrement: decrementAmt } },
            })
          }
        }
      }

      return await tx.order.update({
        where: { id },
        data: {
          ...(input.status && { status: input.status as (typeof ORDER_STATUSES)[number] }),
          ...(input.deliveryDate !== undefined && {
            deliveryDate: input.deliveryDate ? new Date(input.deliveryDate) : null,
          }),
          ...(input.note !== undefined && { note: input.note ? String(input.note).trim() : null }),
          ...(normalizedItems && {
            totalAmount: newTotal,
            items: {
              deleteMany: {},
              create: normalizedItems.orderItems,
            },
          }),
          advancePaid: newAdvance,
          balanceDue: newBalance,
          paymentStatus,
        },
        include: {
          items: true,
          user: { select: { name: true } },
          customer: { select: { id: true, name: true, phone: true, creditLimit: true, creditUsed: true } },
        },
      })
    }, { timeout: 15000 })
  },

  async cancelOrder(id: number) {
    return await prisma.$transaction(async (tx) => {
      const order = await lockOrderForUpdate(tx, id)
      if (!order) throw new Error('Order not found')
      if (order.status === 'CANCELLED') {
        return await tx.order.findUnique({ where: { id } })
      }

      if (order.customerId && order.balanceDue > 0) {
        const lockedCustomer = await lockCustomerForUpdate(tx, order.customerId)
        const decrementAmt = lockedCustomer
          ? Math.min(lockedCustomer.creditUsed, order.balanceDue)
          : order.balanceDue
        if (decrementAmt > 0) {
          await tx.customer.update({
            where: { id: order.customerId },
            data: { creditUsed: { decrement: decrementAmt } },
          })
        }
      }

      return await tx.order.update({
        where: { id },
        data: { status: 'CANCELLED' },
      })
    }, { timeout: 15000 })
  },
}
