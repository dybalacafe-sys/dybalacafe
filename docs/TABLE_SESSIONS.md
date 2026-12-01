# Table Sessions & Cancel Feature

## Overview
Table sessions track dine-in orders from the moment a table is opened (`OPEN`) through order rounds (`TableOrder` / `TableOrderItem`) until either settlement (`CLOSED`) or administrative cancellation (`CANCELLED`).

Business logic and shared transaction helpers live in `lib/services/tables.service.ts` (`SESSION_DETAIL_INCLUDE`, `assertOutletAccess`, `cancelEmptyTableSession`, `updateOrRemoveTableOrderItem`).

---

## Session Status Lifecycle
`SessionStatus` enum in `prisma/schema.prisma`:
- `OPEN` — Table is currently occupied; rounds can be added via `POST /api/table-orders`, and items can be reduced/removed via `PATCH` / `DELETE /api/table-orders/items/[id]`.
- `CLOSED` — Bill settled via `PATCH /api/table-sessions/[id]` (`action: "checkout"`). Inventory is deducted, `StockLog` entries are created, and customer loyalty points / credit are updated.
- `CANCELLED` — Empty session soft-cancelled via `PATCH /api/table-sessions/[id]` (`action: "cancel"`). Table is immediately freed with **no** inventory deduction, **no** `StockLog` entries, and **no** loyalty points or customer credit changes.

---

## Remove / Reduce Ordered Items (`OPEN` Sessions)

### Authorization & Access Control
- **Roles Allowed:** `ADMIN` and `SUPER_ADMIN` only (`isAdminRole(user.role)` in `lib/permissions.ts`).
- **Outlet Scoping:** Enforced via `assertOutletAccess(user, outletId)`.

### API Contract
**Endpoint:** `PATCH /api/table-orders/items/[id]` or `DELETE /api/table-orders/items/[id]`

- **`PATCH` Request Body:**
  ```json
  { "quantity": 2 }
  ```
  - `quantity` must be a non-negative integer `<= existing.quantity`.
  - If `quantity === 0`, behaves identically to `DELETE`.
  - Otherwise updates `quantity` and `subtotal` (`price * quantity`).
- **`DELETE`**:
  - Deletes the `TableOrderItem`.
  - If no items remain in the parent `TableOrder` round, automatically deletes the empty `TableOrder` round.
- **Responses:**
  - `200 OK` — `{ deleted, roundDeleted, itemId, sessionId, item? }`
  - `403 Forbidden` — User is not `ADMIN`/`SUPER_ADMIN` or lacks outlet access.
  - `404 Not Found` — Order item not found.
  - `409 Conflict` — Parent session is not `OPEN`.

---

## Cancel Empty Table Session

### Authorization & Access Control
- **Roles Allowed:** `ADMIN` and `SUPER_ADMIN` only (`isAdminRole(user.role)`). `STAFF` users receive `403 Forbidden`.
- **Empty-Session Rule:** A session can only be cancelled if it has **0** remaining `TableOrderItem`s. If items exist, they must be removed first (`409 Conflict` otherwise).
- **Outlet Scoping:** Enforced via `assertOutletAccess(user, outletId)`.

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
- `200 OK` — Returns the updated `TableSession` with `status: "CANCELLED"`, `closedById`, `closedAt`, and zeroed financial totals.
- `403 Forbidden` — User is not `ADMIN`/`SUPER_ADMIN` or lacks outlet access.
- `404 Not Found` — Session does not exist.
- `409 Conflict` — Session is not `OPEN`, or still has ordered items.

### Concurrency & Data Integrity
- Uses `lockTableSessionForUpdate(tx, id)` (`SELECT ... FOR UPDATE`) inside `prisma.$transaction` and an atomic `updateMany({ where: { id, status: 'OPEN' } })` guard.
- `POST /api/table-orders` rejects any session where `status !== 'OPEN'` with `409 Conflict`.
- Reports (`pages/api/reports.ts`), dashboard KPIs (`pages/api/dashboard.ts`), and customer credit ledgers (`pages/api/customers/[id]/ledger.ts`) filter exclusively on `status: 'CLOSED'`.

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
