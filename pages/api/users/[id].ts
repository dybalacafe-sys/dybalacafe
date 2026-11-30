// pages/api/users/[id].ts
import { NextApiRequest, NextApiResponse } from 'next'
import { withAuth, JWTPayload, hashPassword } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { parsePermissions } from '@/lib/permissions'
import { handleMutationError } from '@/lib/apiError'

function assignableRoles(requesterRole: string): string[] {
    if (requesterRole === 'SUPER_ADMIN') return ['SUPER_ADMIN', 'ADMIN', 'STAFF']
    if (requesterRole === 'ADMIN')       return ['ADMIN', 'STAFF']
    return []
}

async function getRequesterOutletIds(userId: number): Promise<number[]> {
    const rows = await prisma.userOutlet.findMany({
        where: { userId },
        select: { outletId: true },
    })
    return rows.map((r) => r.outletId)
}

async function handler(req: NextApiRequest, res: NextApiResponse, user: JWTPayload) {
    const id = Number(req.query.id)
    if (!id || !Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid user ID' })
    }

    // ── PUT: update user ─────────────────────────────────────────────────────────
    if (req.method === 'PUT') {
        if (!['SUPER_ADMIN', 'ADMIN'].includes(user.role) && user.userId !== id) {
            return res.status(403).json({ error: 'Forbidden' })
        }

        const { name, email, role, active, password, permissions, outletIds } = req.body ?? {}

        // Hardcode rejection if any user attempts to modify their own role or permissions
        if (user.userId === id && (role !== undefined || permissions !== undefined)) {
            return res.status(403).json({
                error: 'Forbidden: You cannot modify your own role or permissions',
            })
        }

        const target = await prisma.user.findUnique({
            where: { id },
            include: { outlets: { select: { outletId: true } } },
        })
        if (!target) return res.status(404).json({ error: 'User not found' })

        if (user.role === 'ADMIN' && target.role === 'SUPER_ADMIN' && user.userId !== id) {
            return res.status(403).json({ error: 'Admins cannot edit Super Admin accounts' })
        }

        let validOutletIds: number[] | null = null
        if (Array.isArray(outletIds)) {
            validOutletIds = Array.from(
                new Set(
                    outletIds
                        .map((oId: unknown) => Number(oId))
                        .filter((oId: number) => Number.isInteger(oId) && oId > 0)
                )
            )
        }

        if (user.role !== 'SUPER_ADMIN') {
            const requesterOutletIds = await getRequesterOutletIds(user.userId)
            if (user.userId !== id) {
                const targetOutletIds = target.outlets.map((o) => o.outletId)
                const intersects = targetOutletIds.some((oId) => requesterOutletIds.includes(oId))
                if (!intersects) {
                    return res.status(403).json({
                        error: 'Forbidden: Target user does not belong to your assigned outlets',
                    })
                }
            } else if (outletIds !== undefined) {
                return res.status(403).json({
                    error: 'Forbidden: You cannot modify your own outlet assignments',
                })
            }

            if (validOutletIds !== null) {
                if (validOutletIds.length === 0) {
                    return res.status(400).json({ error: 'At least one assigned outlet within your scope is required' })
                }
                const hasUnauthorizedOutlet = validOutletIds.some((oId) => !requesterOutletIds.includes(oId))
                if (hasUnauthorizedOutlet) {
                    return res.status(403).json({
                        error: 'Forbidden: You can only assign outlets that you are assigned to',
                    })
                }
            }
        }

        const data: Record<string, unknown> = {}

        if (name)     data.name     = name
        if (email)    data.email    = email
        if (password) data.password = await hashPassword(password)

        if (role !== undefined && ['SUPER_ADMIN', 'ADMIN'].includes(user.role)) {
            if (!assignableRoles(user.role).includes(role)) {
                return res.status(403).json({
                    error: `Your role (${user.role}) cannot assign the role: ${role}`,
                })
            }
            data.role = role
        }

        if (active !== undefined && ['SUPER_ADMIN', 'ADMIN'].includes(user.role)) {
            if (user.userId === id && !active) {
                return res.status(400).json({ error: 'You cannot deactivate your own account' })
            }
            data.active = active
        }

        if (permissions !== undefined && ['SUPER_ADMIN', 'ADMIN'].includes(user.role)) {
            const effectiveRole = (role ?? target.role) as string
            data.permissions = effectiveRole === 'SUPER_ADMIN' ? {} : parsePermissions(permissions)
        }

        try {
            const updated = await prisma.$transaction(async (tx) => {
                await tx.user.update({
                    where: { id },
                    data,
                })

                // Update outlet assignments if provided
                if (validOutletIds !== null && ['SUPER_ADMIN', 'ADMIN'].includes(user.role)) {
                    await tx.userOutlet.deleteMany({ where: { userId: id } })
                    if (validOutletIds.length > 0) {
                        await tx.userOutlet.createMany({
                            data: validOutletIds.map((oId) => ({
                                userId: id,
                                outletId: oId,
                            })),
                        })
                    }
                }

                return tx.user.findUnique({
                    where: { id },
                    select: {
                        id: true,
                        name: true,
                        email: true,
                        role: true,
                        active: true,
                        permissions: true,
                        outlets: {
                            select: {
                                outletId: true,
                                outlet: { select: { id: true, name: true, code: true } },
                            },
                        },
                    },
                })
            })

            return res.status(200).json(updated)
        } catch (err: unknown) {
            return handleMutationError(res, err, 'PUT /api/users/[id]', 'Failed to update user')
        }
    }

    // ── DELETE: deactivate user ──────────────────────────────────────────────────
    if (req.method === 'DELETE') {
        if (!['SUPER_ADMIN', 'ADMIN'].includes(user.role)) {
            return res.status(403).json({ error: 'Forbidden' })
        }
        if (user.userId === id) {
            return res.status(400).json({ error: 'You cannot deactivate your own account' })
        }

        const target = await prisma.user.findUnique({
            where: { id },
            include: { outlets: { select: { outletId: true } } },
        })
        if (!target) return res.status(404).json({ error: 'User not found' })

        if (user.role === 'ADMIN' && target.role === 'SUPER_ADMIN') {
            return res.status(403).json({ error: 'Admins cannot deactivate Super Admin accounts' })
        }

        if (user.role !== 'SUPER_ADMIN') {
            const requesterOutletIds = await getRequesterOutletIds(user.userId)
            const targetOutletIds = target.outlets.map((o) => o.outletId)
            const intersects = targetOutletIds.some((oId) => requesterOutletIds.includes(oId))
            if (!intersects) {
                return res.status(403).json({
                    error: 'Forbidden: Target user does not belong to your assigned outlets',
                })
            }
        }

        try {
            await prisma.user.update({
                where: { id },
                data: { active: false },
            })
            return res.status(200).json({ message: 'User deactivated' })
        } catch (err: unknown) {
            return handleMutationError(res, err, 'DELETE /api/users/[id]', 'Failed to deactivate user')
        }
    }

    return res.status(405).json({ error: 'Method not allowed' })
}

export default withAuth(handler)
