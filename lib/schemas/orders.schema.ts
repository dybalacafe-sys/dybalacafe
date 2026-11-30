import { z } from 'zod'

export const ORDER_STATUSES = ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const

const orderItemSchema = z
  .object({
    productId: z.coerce.number().int().positive().nullable().optional(),
    name: z.string().trim().optional().default(''),
    quantity: z.coerce.number().positive('Item quantity must be positive'),
    price: z.coerce.number().nonnegative('Item price must be non-negative'),
  })
  .refine((item) => Boolean(item.productId) || item.name.length > 0, {
    message: 'Each item must include a name or productId',
  })

export const createOrderSchema = z.object({
  customerName: z.string().trim().min(1, 'Customer name is required'),
  customerPhone: z.string().trim().optional(),
  customerId: z.coerce.number().int().positive().nullable().optional(),
  customerCreditLimit: z.coerce.number().nonnegative('Credit limit must be non-negative').optional(),
  items: z.array(orderItemSchema).min(1, 'At least one item is required'),
  advancePaid: z.coerce.number().nonnegative('Advance paid must be non-negative').optional().default(0),
  deliveryDate: z.string().optional(),
  note: z.string().trim().max(500).optional(),
})

export const updateOrderSchema = z
  .object({
    status: z.enum(ORDER_STATUSES).optional(),
    advancePaid: z.coerce.number().nonnegative('Advance paid must be non-negative').optional(),
    deliveryDate: z.string().optional(),
    note: z.string().trim().max(500).optional(),
    items: z.array(orderItemSchema).min(1, 'At least one item is required').optional(),
  })
  .refine(
    (data) =>
      data.status !== undefined ||
      data.advancePaid !== undefined ||
      data.items !== undefined ||
      data.deliveryDate !== undefined ||
      data.note !== undefined,
    {
      message: 'At least one of status, advancePaid, deliveryDate, note, or items must be provided',
    }
  )

export type CreateOrderPayload = z.infer<typeof createOrderSchema>
export type UpdateOrderPayload = z.infer<typeof updateOrderSchema>
