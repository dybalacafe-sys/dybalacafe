type QueryRawTx = {
  $queryRaw?: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>
  order?: {
    findUnique: (args: {
      where: { id: number }
      select?: Record<string, boolean>
    }) => Promise<LockedOrder | null>
  }
  supplier?: {
    findUnique: (args: {
      where: { id: number }
      select?: Record<string, boolean>
    }) => Promise<LockedSupplier | null>
  }
  purchase?: {
    findMany: (args: {
      where: { outletId: number; supplierId: number; due: { gt: number }; deletedAt?: null }
      orderBy?: Record<string, 'asc' | 'desc'> | Array<Record<string, 'asc' | 'desc'>>
    }) => Promise<LockedPurchase[]>
  }
  table?: {
    findUnique: (args: {
      where: { id: number }
      select?: Record<string, boolean>
    }) => Promise<LockedTable | null>
  }
  tableSession?: {
    findUnique: (args: {
      where: { id: number }
      select?: Record<string, boolean>
    }) => Promise<LockedTableSession | null>
  }
}

export interface LockedOrder {
  id: number
  status: string
  totalAmount: number
  advancePaid: number
  balanceDue: number
  customerId: number | null
}

export interface LockedSupplier {
  id: number
  name: string
}

export interface LockedPurchase {
  id: number
  paid: number
  due: number
  note: string | null
  createdAt: Date
}

export interface LockedTable {
  id: number
  outletId: number
  active: boolean
}

export interface LockedTableSession {
  id: number
  tableId: number
  customerId: number | null
  status: string
  note: string | null
  creditAmount: number
}

export async function lockOrderForUpdate(tx: unknown, orderId: number): Promise<LockedOrder | null> {
  const client = tx as QueryRawTx
  if (typeof client.$queryRaw === 'function') {
    const rows = await client.$queryRaw<LockedOrder[]>`
      SELECT id, status, totalAmount, advancePaid, balanceDue, customerId
      FROM \`Order\`
      WHERE id = ${orderId}
      FOR UPDATE
    `
    if (!rows || rows.length === 0) return null
    const r = rows[0]
    return {
      id: Number(r.id),
      status: String(r.status),
      totalAmount: Number(r.totalAmount),
      advancePaid: Number(r.advancePaid),
      balanceDue: Number(r.balanceDue),
      customerId: r.customerId !== null && r.customerId !== undefined ? Number(r.customerId) : null,
    }
  }
  if (client.order?.findUnique) {
    return await client.order.findUnique({
      where: { id: orderId },
      select: { id: true, status: true, totalAmount: true, advancePaid: true, balanceDue: true, customerId: true },
    })
  }
  return null
}

export async function lockSupplierForUpdate(tx: unknown, supplierId: number): Promise<LockedSupplier | null> {
  const client = tx as QueryRawTx
  if (typeof client.$queryRaw === 'function') {
    const rows = await client.$queryRaw<LockedSupplier[]>`
      SELECT id, name FROM Supplier WHERE id = ${supplierId} FOR UPDATE
    `
    if (!rows || rows.length === 0) return null
    return { id: Number(rows[0].id), name: String(rows[0].name) }
  }
  if (client.supplier?.findUnique) {
    return await client.supplier.findUnique({
      where: { id: supplierId },
      select: { id: true, name: true },
    })
  }
  return null
}

export async function lockUnpaidPurchasesForUpdate(
  tx: unknown,
  outletId: number,
  supplierId: number
): Promise<LockedPurchase[]> {
  const client = tx as QueryRawTx
  if (typeof client.$queryRaw === 'function') {
    const rows = await client.$queryRaw<LockedPurchase[]>`
      SELECT id, paid, due, note, createdAt
      FROM Purchase
      WHERE outletId = ${outletId} AND supplierId = ${supplierId} AND due > 0 AND deletedAt IS NULL
      ORDER BY createdAt ASC, id ASC
      FOR UPDATE
    `
    return rows.map((r) => ({
      id: Number(r.id),
      paid: Number(r.paid),
      due: Number(r.due),
      note: r.note ?? null,
      createdAt: r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt),
    }))
  }
  if (client.purchase?.findMany) {
    return await client.purchase.findMany({
      where: { outletId, supplierId, due: { gt: 0 }, deletedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
  }
  return []
}

export async function lockTableForUpdate(tx: unknown, tableId: number): Promise<LockedTable | null> {
  const client = tx as QueryRawTx
  if (typeof client.$queryRaw === 'function') {
    const rows = await client.$queryRaw<LockedTable[]>`
      SELECT id, outletId, active FROM \`Table\` WHERE id = ${tableId} FOR UPDATE
    `
    if (!rows || rows.length === 0) return null
    return {
      id: Number(rows[0].id),
      outletId: Number(rows[0].outletId),
      active: Boolean(rows[0].active),
    }
  }
  if (client.table?.findUnique) {
    return await client.table.findUnique({
      where: { id: tableId },
      select: { id: true, outletId: true, active: true },
    })
  }
  return null
}

export async function lockTableSessionForUpdate(
  tx: unknown,
  sessionId: number
): Promise<LockedTableSession | null> {
  const client = tx as QueryRawTx
  if (typeof client.$queryRaw === 'function') {
    const rows = await client.$queryRaw<LockedTableSession[]>`
      SELECT id, tableId, customerId, status, note, creditAmount
      FROM TableSession
      WHERE id = ${sessionId}
      FOR UPDATE
    `
    if (!rows || rows.length === 0) return null
    const r = rows[0]
    return {
      id: Number(r.id),
      tableId: Number(r.tableId),
      customerId: r.customerId !== null && r.customerId !== undefined ? Number(r.customerId) : null,
      status: String(r.status),
      note: r.note ?? null,
      creditAmount: Number(r.creditAmount),
    }
  }
  if (client.tableSession?.findUnique) {
    return await client.tableSession.findUnique({
      where: { id: sessionId },
      select: { id: true, tableId: true, customerId: true, status: true, note: true, creditAmount: true },
    })
  }
  return null
}
