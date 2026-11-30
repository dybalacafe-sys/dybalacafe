import { NextApiRequest, NextApiResponse } from 'next'
import { withAuth, JWTPayload, getOutletIdFromRequest } from '@/lib/auth'
import { can } from '@/lib/permissions'
import { purchasesService } from '@/lib/services/purchases.service'
import { handleMutationError } from '@/lib/apiError'

async function handler(req: NextApiRequest, res: NextApiResponse, user: JWTPayload) {
  if (req.method !== 'DELETE') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  if (!can(user.permissions, user.role, 'expenses', 'delete') && !can(user.permissions, user.role, 'expenses', 'edit')) {
    return res.status(403).json({ error: 'Forbidden: Insufficient permissions to delete purchase bills' })
  }

  const purchaseId = Number(req.query.id)
  if (!purchaseId || isNaN(purchaseId)) {
    return res.status(400).json({ error: 'Invalid purchase ID' })
  }

  if (req.body?.outletId && ['ADMIN', 'SUPER_ADMIN'].includes(user.role)) {
    req.headers['x-outlet-id'] = String(req.body.outletId)
  }

  let outletId: number
  try {
    outletId = await getOutletIdFromRequest(req, user)
  } catch (err: unknown) {
    return res.status(403).json({ error: err instanceof Error ? err.message : 'Forbidden: Outlet access denied' })
  }

  const { remark } = req.body ?? {}

  try {
    const deleted = await purchasesService.deletePurchase({
      outletId,
      purchaseId,
      userId: user.userId,
      remark: typeof remark === 'string' ? remark : '',
    })

    return res.status(200).json({
      message: 'Purchase bill voided and inventory reversed',
      id: deleted.id,
      deleteRemark: deleted.deleteRemark,
    })
  } catch (err: unknown) {
    return handleMutationError(res, err, '/api/purchases/[id]', 'Failed to delete purchase bill')
  }
}

export default withAuth(handler)
