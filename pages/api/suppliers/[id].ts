import { NextApiRequest, NextApiResponse } from 'next'
import { withAuth, JWTPayload } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { can } from '@/lib/permissions'
import { handleApiError } from '@/lib/apiError'

async function handler(req: NextApiRequest, res: NextApiResponse, user: JWTPayload) {
  const id = Number(req.query.id)
  if (!id || isNaN(id)) {
    return res.status(400).json({ error: 'Invalid supplier ID' })
  }

  if (req.method === 'PUT') {
    if (!can(user.permissions, user.role, 'expenses', 'edit')) {
      return res.status(403).json({ error: 'Forbidden: Insufficient permissions to edit suppliers' })
    }

    try {
      const existing = await prisma.supplier.findUnique({ where: { id } })
      if (!existing) {
        return res.status(404).json({ error: 'Supplier not found' })
      }

      const { name, phone, email, address } = req.body ?? {}
      if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
        return res.status(400).json({ error: 'Vendor name is required' })
      }

      const updated = await prisma.supplier.update({
        where: { id },
        data: {
          ...(name !== undefined && { name: name.trim() }),
          ...(phone !== undefined && { phone: phone ? String(phone).trim() : null }),
          ...(email !== undefined && { email: email ? String(email).trim() : null }),
          ...(address !== undefined && { address: address ? String(address).trim() : null }),
          updatedById: user.userId,
        },
      })

      return res.status(200).json(updated)
    } catch (err) {
      return handleApiError(res, err, '/api/suppliers/[id]')
    }
  }

  if (req.method === 'DELETE') {
    if (!can(user.permissions, user.role, 'expenses', 'edit')) {
      return res.status(403).json({ error: 'Forbidden: Insufficient permissions to delete suppliers' })
    }

    try {
      const existing = await prisma.supplier.findUnique({ where: { id } })
      if (!existing) {
        return res.status(404).json({ error: 'Supplier not found' })
      }

      const [purchaseCount, paymentCount] = await Promise.all([
        prisma.purchase.count({ where: { supplierId: id } }),
        prisma.supplierPayment.count({ where: { supplierId: id } }),
      ])

      if (purchaseCount > 0 || paymentCount > 0) {
        return res.status(400).json({
          error: 'Cannot delete supplier with existing purchase bills or payments',
        })
      }

      await prisma.$transaction(async (tx) => {
        await tx.outletProductSupplier.deleteMany({ where: { supplierId: id } })
        await tx.supplier.delete({ where: { id } })
      })

      return res.status(200).json({ message: 'Supplier deleted successfully' })
    } catch (err) {
      return handleApiError(res, err, '/api/suppliers/[id]')
    }
  }

  return res.status(405).json({ error: 'Method not allowed' })
}

export default withAuth(handler)
