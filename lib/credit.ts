export interface CreditCustomer {
  id?: number
  creditLimit: number
  creditUsed: number
}

type QueryRawTx = {
  $queryRaw?: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>
  customer?: {
    findUnique: (args: {
      where: { id: number }
      select?: { id?: boolean; creditLimit?: boolean; creditUsed?: boolean }
    }) => Promise<{ id: number; creditLimit: number; creditUsed: number } | null>
  }
}

export function getAvailableCredit(customer: CreditCustomer): number {
  if (customer.creditLimit <= 0) return 0
  return Math.max(0, customer.creditLimit - customer.creditUsed)
}

export function assertCustomerCreditAvailable(
  customer: CreditCustomer,
  requestedCredit: number
): void {
  if (requestedCredit <= 0) return
  if (customer.creditLimit <= 0) {
    throw new Error(
      `Insufficient customer credit limit: credit is disabled for this customer (limit is NPR 0, requested NPR ${requestedCredit.toLocaleString()})`
    )
  }
  const available = customer.creditLimit - customer.creditUsed
  if (requestedCredit > available) {
    throw new Error(
      `Insufficient customer credit limit. Available: NPR ${Math.max(0, available).toLocaleString()}, Requested: NPR ${requestedCredit.toLocaleString()}`
    )
  }
}

export async function lockCustomerForUpdate(
  tx: unknown,
  customerId: number
): Promise<{ id: number; creditLimit: number; creditUsed: number } | null> {
  const client = tx as QueryRawTx
  if (typeof client.$queryRaw === 'function') {
    const rows = await client.$queryRaw<Array<{ id: number; creditLimit: number; creditUsed: number }>>`
      SELECT id, creditLimit, creditUsed FROM Customer WHERE id = ${customerId} FOR UPDATE
    `
    if (!rows || rows.length === 0) return null
    return {
      id: Number(rows[0].id),
      creditLimit: Number(rows[0].creditLimit),
      creditUsed: Number(rows[0].creditUsed),
    }
  }
  if (client.customer?.findUnique) {
    return await client.customer.findUnique({
      where: { id: customerId },
      select: { id: true, creditLimit: true, creditUsed: true },
    })
  }
  return null
}
