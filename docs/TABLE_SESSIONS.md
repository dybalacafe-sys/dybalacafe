# Table Sessions & Cancel Feature

## Overview
Table sessions track dine-in orders from the moment a table is opened (`OPEN`) through order rounds (`TableOrder` / `TableOrderItem`) until either settlement (`CLOSED`) or administrative cancellation (`CANCELLED`).

---

## Session Status Lifecycle
`SessionStatus` enum in `prisma/schema.prisma`:
- `OPEN` — Table is currently occupied; rounds can be added via `POST /api/table-orders`.
- `CLOSED` — Bill settled via `PATCH /api/table-sessions/[id]` (`action: "checkout"`). Inventory is deducted, `StockLog` entries are created, and customer loyalty points / credit are updated.
- `CANCELLED` — Session soft-cancelled via `PATCH /api/table-sessions/[id]` (`action: "cancel"`). Table is immediately freed with **no** inventory deduction, **no** `StockLog` entries, and **no** loyalty points or customer credit changes.

---

## Cancel Table Session

### Authorization & Access Control
- **Roles Allowed:** `ADMIN` and `SUPER_ADMIN` only (enforced via `isAdminRole(user.role)` in `lib/permissions.ts`). `STAFF` users receive `403 Forbidden` on the API and do not see the **Cancel Session** button in `pages/table-orders.tsx`.
- **Outlet Scoping:** Non-`SUPER_ADMIN` users must belong to the table's outlet (`UserOutlet` check).

### API Contract
**Endpoint:** `PATCH /api/table-sessions/[id]`

**Request Body:**
```json
{
  "action": "cancel",
  "note": "Opened wrong table"
}
```
- `note` is optional. If provided and non-empty, it overwrites `TableSession.note`; otherwise the existing note is preserved.

**Responses:**
- `200 OK` — Returns the updated `TableSession` (including `table`, `openedBy`, `closedBy`, `customer`, and `orders`) with:
  - `status: "CANCELLED"`
  - `closedById`: cancelling user's ID
  - `closedAt`: timestamp
  - `totalAmount: 0`, `discount: 0`, `grandTotal: 0`, `paidAmount: 0`, `creditAmount: 0`, `creditPaid: true`
- `403 Forbidden` — User is not `ADMIN`/`SUPER_ADMIN` or lacks outlet access.
- `404 Not Found` — Session does not exist.
- `409 Conflict` — Session is already `CLOSED` or `CANCELLED`.

### Concurrency & Data Integrity
- Uses `lockTableSessionForUpdate(tx, id)` (`SELECT ... FOR UPDATE`) inside `prisma.$transaction` and an atomic `updateMany({ where: { id, status: 'OPEN' } })` guard so concurrent checkout/cancel/round-add requests cannot race.
- `POST /api/table-orders` rejects any session where `status !== 'OPEN'` with `409 Conflict`.
- Reports (`pages/api/reports.ts`), dashboard KPIs (`pages/api/dashboard.ts`), and customer credit ledgers (`pages/api/customers/[id]/ledger.ts`) filter exclusively on `status: 'CLOSED'`, so `CANCELLED` sessions never pollute revenue or credit totals.

### Session History Filtering
`GET /api/table-sessions` supports comma-separated `status` values (e.g., `status=CLOSED,CANCELLED`), allowing `pages/table-orders.tsx` to filter **All History**, **Settled Only**, or **Cancelled Only**.

---

## Database Migration
Migration `prisma/migrations/20261201110000_add_cancelled_session_status/migration.sql` updates `TableSession.status`:
```sql
ALTER TABLE `TableSession` MODIFY `status` ENUM('OPEN', 'CLOSED', 'CANCELLED') NOT NULL DEFAULT 'OPEN';
```
Apply in environments with:
```bash
npx prisma migrate deploy
```
