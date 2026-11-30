import { NextApiRequest, NextApiResponse } from 'next'
import { withAuth, JWTPayload, getOutletIdFromRequest } from '@/lib/auth'
import { can } from '@/lib/permissions'
import { purchasesService } from '@/lib/services/purchases.service'
import { handleMutationError } from '@/lib/apiError'

async function handler(req: NextApiRequest, res: NextApiResponse, user: JWTPayload) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  if (!can(user.permissions, user.role, 'expenses', 'edit')) {
    return res.status(403).json({ error: 'Forbidden: Insufficient permissions to record supplier payments' })
  }

  if (req.body?.outletId && ['ADMIN', 'SUPER_ADMIN'].includes(user.role)) {
    req.headers['x-outlet-id'] = String(req.body.outletId)
  }

  const outletId = await getOutletIdFromRequest(req, user)
  const { supplierId, purchaseId, amount, method, note, date } = req.body

  try {
    const result = await purchasesService.allocatePayment({
      outletId,
      supplierId: Number(supplierId),
      purchaseId: purchaseId ? Number(purchaseId) : undefined,
      amount: Number(amount),
      method: typeof method === 'string' ? method : 'cash',
      recordedById: user.userId,
      note,
      date,
    })

    return res.status(200).json({
      message: 'Vendor payment recorded successfully',
      supplierId,
      paidAmount: result.paidAmount,
      newRemainingDue: result.newRemainingDue,
    })
  } catch (err: unknown) {
    return handleMutationError(res, err, '/api/purchases/payment', 'Payment allocation failed')
  }
}

export default withAuth(handler)
