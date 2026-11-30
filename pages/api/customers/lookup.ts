import { NextApiRequest, NextApiResponse } from 'next'
import { withAuth, JWTPayload } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { handleApiError } from '@/lib/apiError'

async function handler(req: NextApiRequest, res: NextApiResponse, _user: JWTPayload) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })

  try {
    const phone = typeof req.query.phone === 'string' ? req.query.phone.trim() : ''
    if (!phone) return res.status(400).json({ error: 'Phone number required' })

    const customer = await prisma.customer.findFirst({
      where: { phone },
      select: {
        id: true,
        name: true,
        phone: true,
        points: true,
        type: true,
        creditLimit: true,
        creditUsed: true,
      },
    })

    return res.status(200).json(customer ?? null)
  } catch (err) {
    return handleApiError(res, err, '/api/customers/lookup')
  }
}

export default withAuth(handler)
