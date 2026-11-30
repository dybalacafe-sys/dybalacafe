import { useEffect, useState, useCallback, useRef } from 'react'
import Layout from '@/components/Layout'
import { useAuth, apiFetch } from '@/lib/AuthContext'
import { TableSkeleton } from '@/components/Skeleton'
import { printReceiptHtml, escapeHtml } from '@/lib/printReceipt'
import {
  FiPlus, FiSearch, FiEdit2, FiEye, FiTrash2, FiUser, FiStar, FiAlertCircle, FiX, FiPrinter,
} from 'react-icons/fi'
import toast from 'react-hot-toast'

interface Product {
  id: number
  name: string
  price: number
}

interface FoundCustomer {
  id: number
  name: string
  phone: string
  points: number
  type: string
  creditLimit?: number
  creditUsed?: number
}

interface NewOrderItemRow {
  productId?: number
  name: string
  quantity: string
  price: string
}

interface OrderItemDetail {
  id?: number
  productId?: number | null
  name: string
  quantity: number
  price: number
  subtotal?: number
}

interface Order {
  id: number; orderNumber: string; customerName: string; customerPhone?: string;
  status: string; paymentStatus: string; totalAmount: number; advancePaid: number;
  balanceDue: number; deliveryDate?: string; note?: string | null; createdAt: string;
  customer?: { id: number; name: string; creditLimit: number; creditUsed: number } | null;
  user: { name: string }; items: OrderItemDetail[]
}

const STATUS_COLORS: Record<string, string> = {
  PENDING: 'badge-pending', IN_PROGRESS: 'badge-in_progress',
  COMPLETED: 'badge-completed', CANCELLED: 'badge-cancelled',
}

const EMPTY_NEW_ORDER_FORM = {
  customerName: '',
  customerPhone: '',
  deliveryDate: '',
  advancePaid: '0',
  note: '',
}

const EMPTY_NEW_ORDER_ITEM: NewOrderItemRow = {
  name: '',
  quantity: '1',
  price: '0',
}

function printOrderBill(order: Order, outletName?: string) {
  const itemsHtml = order.items
    .map((item) => {
      const sub = item.subtotal ?? item.price * item.quantity
      return `<tr>
        <td>${escapeHtml(item.name)} × ${item.quantity}</td>
        <td class="right">NPR ${sub.toLocaleString()}</td>
      </tr>`
    })
    .join('')

  const html = `
    ${outletName ? `<div class="center bold">${escapeHtml(outletName)}</div>` : ''}
    <div class="center bold large">ORDER BILL</div>
    <div class="center small">${escapeHtml(order.orderNumber)}</div>
    <div class="center small muted">${escapeHtml(new Date(order.createdAt).toLocaleString('en-NP'))}</div>
    <div class="divider"></div>
    <div class="small">Customer: <strong>${escapeHtml(order.customerName)}</strong></div>
    ${order.customerPhone ? `<div class="small">Phone: ${escapeHtml(order.customerPhone)}</div>` : ''}
    ${order.deliveryDate ? `<div class="small">Delivery: ${escapeHtml(new Date(order.deliveryDate).toLocaleDateString())}</div>` : ''}
    <div class="small">Status: ${escapeHtml(order.status.replace('_', ' '))}</div>
    ${order.note ? `<div class="note-box">Note: ${escapeHtml(order.note)}</div>` : ''}
    <div class="divider"></div>
    <table>
      <thead><tr><th>Item</th><th class="right">Amt</th></tr></thead>
      <tbody>${itemsHtml}</tbody>
    </table>
    <div class="divider-solid"></div>
    <div class="row-bold large"><span>TOTAL</span><span>NPR ${order.totalAmount.toLocaleString()}</span></div>
    <div class="row small"><span>Advance Paid</span><span>NPR ${order.advancePaid.toLocaleString()}</span></div>
    <div class="row-bold"><span>Balance Due</span><span>NPR ${order.balanceDue.toLocaleString()}</span></div>
    <div class="divider"></div>
    <div class="center small muted">Thank you for your order!</div>
  `
  printReceiptHtml(html)
}

export default function OrdersPage() {
  const { token, can, selectedOutlet } = useAuth()
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [total, setTotal] = useState(0)
  const [statusFilter, setStatusFilter] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [viewOrder, setViewOrder] = useState<Order | null>(null)
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null)
  const [showUpdateModal, setShowUpdateModal] = useState(false)
  const [updatingOrder, setUpdatingOrder] = useState(false)
  const [updateData, setUpdateData] = useState({ status: '', advancePaid: '', deliveryDate: '', note: '' })
  const [editOrderItems, setEditOrderItems] = useState<NewOrderItemRow[]>([])
  const [orderItemSearch, setOrderItemSearch] = useState('')
  const [showOrderItemDropdown, setShowOrderItemDropdown] = useState(false)
  const [showNewModal, setShowNewModal] = useState(false)
  const [creatingOrder, setCreatingOrder] = useState(false)
  const [newOrderForm, setNewOrderForm] = useState(EMPTY_NEW_ORDER_FORM)
  const [newOrderItems, setNewOrderItems] = useState<NewOrderItemRow[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [productsLoading, setProductsLoading] = useState(false)
  const [foundCustomer, setFoundCustomer] = useState<FoundCustomer | null>(null)
  const [lookingUpCustomer, setLookingUpCustomer] = useState(false)
  const [allowCredit, setAllowCredit] = useState(false)
  const [customerCreditLimit, setCustomerCreditLimit] = useState('')
  const lookupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const fetchOrders = useCallback(async () => {
    if (!token) return
    const params = new URLSearchParams({ page: page.toString(), limit: '15' })
    if (statusFilter) params.set('status', statusFilter)
    if (search) params.set('search', search)
    setLoading(true)
    try {
      const data = await apiFetch('/api/orders?' + params, {}, token)
      const list = Array.isArray(data) ? data : ((data && typeof data === 'object' && Array.isArray((data as any).orders)) ? (data as any).orders : [])
      setOrders(list)
      setTotal((data as any)?.total ?? list.length)
    } catch (e) {
      console.error(e)
      setOrders([])
    } finally {
      setLoading(false)
    }
  }, [token, statusFilter, search, page, selectedOutlet?.id])

  useEffect(() => { fetchOrders() }, [fetchOrders])

  const fetchProducts = useCallback(async () => {
    if (!token || !selectedOutlet?.id) return
    setProductsLoading(true)
    try {
      const data = await apiFetch('/api/products?type=finished', {}, token)
      setProducts(Array.isArray(data) ? (data as Product[]) : [])
    } catch {
      // Fallback gracefully to custom items if products cannot be loaded
      setProducts([])
    } finally {
      setProductsLoading(false)
    }
  }, [token, selectedOutlet?.id])

  // Clear outlet-scoped products and modal state on outlet change
  useEffect(() => {
    setProducts([])
    setShowNewModal(false)
    setShowUpdateModal(false)
    setViewOrder(null)
    setSelectedOrder(null)
    setEditOrderItems([])
    setFoundCustomer(null)
    setAllowCredit(false)
    setCustomerCreditLimit('')
    setNewOrderForm(EMPTY_NEW_ORDER_FORM)
    setNewOrderItems([{ ...EMPTY_NEW_ORDER_ITEM }])
  }, [selectedOutlet?.id])

  useEffect(() => {
    return () => {
      if (lookupTimerRef.current) clearTimeout(lookupTimerRef.current)
    }
  }, [])

  const resetNewOrderModal = () => {
    if (lookupTimerRef.current) clearTimeout(lookupTimerRef.current)
    setNewOrderForm(EMPTY_NEW_ORDER_FORM)
    setNewOrderItems([{ ...EMPTY_NEW_ORDER_ITEM }])
    setFoundCustomer(null)
    setLookingUpCustomer(false)
    setAllowCredit(false)
    setCustomerCreditLimit('')
  }

  const filteredOrderProducts = products.filter(p =>
    p.name.toLowerCase().includes(orderItemSearch.trim().toLowerCase())
  )

  const addCatalogProductToOrder = (
    setter: React.Dispatch<React.SetStateAction<NewOrderItemRow[]>>,
    product: Product
  ) => {
    setter(prev => [
      ...prev,
      {
        productId: product.id,
        name: product.name,
        quantity: '1',
        price: String(product.price),
      },
    ])
    setOrderItemSearch('')
    setShowOrderItemDropdown(false)
  }

  const addSearchOrCustomOrderItem = (
    setter: React.Dispatch<React.SetStateAction<NewOrderItemRow[]>>
  ) => {
    const query = orderItemSearch.trim()
    if (!query) return
    const exactMatch = products.find(p => p.name.toLowerCase() === query.toLowerCase())
    if (exactMatch) {
      addCatalogProductToOrder(setter, exactMatch)
      return
    }
    if (filteredOrderProducts.length === 1) {
      addCatalogProductToOrder(setter, filteredOrderProducts[0])
      return
    }
    setter(prev => [...prev, { name: query, quantity: '1', price: '0' }])
    setOrderItemSearch('')
    setShowOrderItemDropdown(false)
  }

  const openNewOrderModal = () => {
    resetNewOrderModal()
    setNewOrderItems([])
    setOrderItemSearch('')
    setShowOrderItemDropdown(false)
    setShowNewModal(true)
    fetchProducts()
  }

  const closeNewOrderModal = () => {
    setShowNewModal(false)
    resetNewOrderModal()
  }

  const handlePhoneChange = (phone: string) => {
    setNewOrderForm(f => ({ ...f, customerPhone: phone }))
    setFoundCustomer(null)
    setAllowCredit(false)
    setCustomerCreditLimit('')
    if (lookupTimerRef.current) clearTimeout(lookupTimerRef.current)

    const trimmed = phone.trim()
    if (trimmed.length >= 7 && token) {
      setLookingUpCustomer(true)
      lookupTimerRef.current = setTimeout(async () => {
        try {
          const data = await apiFetch(`/api/customers/lookup?phone=${encodeURIComponent(trimmed)}`, {}, token)
          const customer = data as FoundCustomer | null
          if (customer) {
            setFoundCustomer(customer)
            setNewOrderForm(f => ({ ...f, customerName: customer.name }))
          } else {
            setFoundCustomer(null)
          }
        } catch {
          setFoundCustomer(null)
        } finally {
          setLookingUpCustomer(false)
        }
      }, 400)
    } else {
      setLookingUpCustomer(false)
    }
  }

  const selectProductInList = (
    setter: React.Dispatch<React.SetStateAction<NewOrderItemRow[]>>,
    idx: number,
    rawValue: string
  ) => {
    setter(prev => {
      const next = [...prev]
      if (!rawValue) {
        next[idx] = { productId: undefined, name: '', quantity: next[idx].quantity || '1', price: '0' }
        return next
      }
      const productId = Number(rawValue)
      const product = products.find(p => p.id === productId)
      if (product) {
        next[idx] = {
          ...next[idx],
          productId: product.id,
          name: product.name,
          price: String(product.price),
        }
      }
      return next
    })
  }

  const newOrderTotal = newOrderItems.reduce((sum, item) => {
    const qty = Number(item.quantity) || 0
    const price = Number(item.price) || 0
    return sum + Math.max(0, qty) * Math.max(0, price)
  }, 0)
  const newOrderAdvance = Number(newOrderForm.advancePaid) || 0
  const newOrderBalance = Math.max(0, newOrderTotal - newOrderAdvance)
  const availableCredit =
    foundCustomer && (foundCustomer.creditLimit ?? 0) > 0
      ? Math.max(0, (foundCustomer.creditLimit ?? 0) - (foundCustomer.creditUsed ?? 0))
      : 0
  const hasCustomerIdentifier = Boolean(foundCustomer) || newOrderForm.customerPhone.trim().length >= 7
  const creditInsufficient =
    hasCustomerIdentifier &&
    newOrderBalance > 0 &&
    (!foundCustomer || (foundCustomer.creditLimit ?? 0) <= 0 || newOrderBalance > availableCredit)
  const canEditCustomers = can('customers', 'edit')

  const handleToggleAllowCredit = (checked: boolean) => {
    setAllowCredit(checked)
    if (checked) {
      const neededLimit = (foundCustomer?.creditUsed ?? 0) + newOrderBalance
      const existingLimit = foundCustomer?.creditLimit ?? 0
      const suggested = Math.max(neededLimit, existingLimit, 0)
      setCustomerCreditLimit(suggested > 0 ? String(suggested) : '1000')
    } else {
      setCustomerCreditLimit('')
    }
  }

  const toDatetimeLocal = (iso?: string | null) => {
    if (!iso) return ''
    const d = new Date(iso)
    if (isNaN(d.getTime())) return ''
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  }

  const openUpdate = (order: Order) => {
    setSelectedOrder(order)
    setOrderItemSearch('')
    setShowOrderItemDropdown(false)
    setUpdateData({
      status: order.status,
      advancePaid: order.advancePaid.toString(),
      deliveryDate: toDatetimeLocal(order.deliveryDate),
      note: order.note || '',
    })
    setEditOrderItems(
      order.items.length > 0
        ? order.items.map(item => ({
            ...(item.productId ? { productId: item.productId } : {}),
            name: item.name,
            quantity: String(item.quantity),
            price: String(item.price),
          }))
        : []
    )
    setShowUpdateModal(true)
    fetchProducts()
  }

  const editOrderTotal = editOrderItems.reduce((sum, item) => {
    const qty = Number(item.quantity) || 0
    const price = Number(item.price) || 0
    return sum + Math.max(0, qty) * Math.max(0, price)
  }, 0)
  const editOrderAdvance = Number(updateData.advancePaid) || 0
  const editOrderBalance = Math.max(0, editOrderTotal - editOrderAdvance)
  const editLocked =
    selectedOrder?.status === 'CANCELLED' || updateData.status === 'CANCELLED'

  const handleUpdate = async () => {
    if (!selectedOrder) return

    if (updateData.status === 'CANCELLED') {
      setUpdatingOrder(true)
      try {
        await apiFetch(`/api/orders/${selectedOrder.id}`, {
          method: 'PUT',
          body: JSON.stringify({ status: 'CANCELLED' }),
        }, token)
        toast.success('Order cancelled')
        setShowUpdateModal(false)
        fetchOrders()
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : 'Failed')
      } finally {
        setUpdatingOrder(false)
      }
      return
    }

    const hasInvalidRow = editOrderItems.some(i => {
      const qty = Number(i.quantity)
      const price = Number(i.price)
      return !i.name.trim() || isNaN(qty) || qty <= 0 || isNaN(price) || price < 0
    })
    if (editOrderItems.length === 0 || hasInvalidRow) {
      toast.error('Please complete all item names, positive quantities, and prices')
      return
    }

    const advance = Number(updateData.advancePaid) || 0
    if (isNaN(advance) || advance < 0 || advance > editOrderTotal) {
      toast.error('Advance paid must be between 0 and order total')
      return
    }

    const payloadItems = editOrderItems.map(i => ({
      ...(i.productId ? { productId: i.productId } : {}),
      name: i.name.trim(),
      quantity: Number(i.quantity),
      price: Number(i.price),
    }))

    setUpdatingOrder(true)
    try {
      await apiFetch(`/api/orders/${selectedOrder.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          status: updateData.status,
          advancePaid: advance,
          deliveryDate: updateData.deliveryDate,
          note: updateData.note,
          items: payloadItems,
        }),
      }, token)
      toast.success('Order updated')
      setShowUpdateModal(false)
      fetchOrders()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed')
    } finally {
      setUpdatingOrder(false)
    }
  }

  const submitNewOrder = async (printAfterCreate: boolean) => {
    const customerName = newOrderForm.customerName.trim()
    if (!customerName) {
      toast.error('Customer name is required')
      return
    }
    const hasInvalidRow = newOrderItems.some(i => {
      const qty = Number(i.quantity)
      const price = Number(i.price)
      return !i.name.trim() || isNaN(qty) || qty <= 0 || isNaN(price) || price < 0
    })
    if (newOrderItems.length === 0 || hasInvalidRow) {
      toast.error('Please complete all item names, positive quantities, and prices')
      return
    }
    const advance = Number(newOrderForm.advancePaid) || 0
    if (advance < 0 || advance > newOrderTotal) {
      toast.error('Advance paid must be between 0 and order total')
      return
    }
    const parsedLimit = Number(customerCreditLimit)
    if (allowCredit && (isNaN(parsedLimit) || parsedLimit <= 0)) {
      toast.error('Please enter a positive Credit Limit (NPR)')
      return
    }

    const payloadItems = newOrderItems.map(i => ({
      ...(i.productId ? { productId: i.productId } : {}),
      name: i.name.trim(),
      quantity: Number(i.quantity),
      price: Number(i.price),
    }))

    setCreatingOrder(true)
    try {
      const created = await apiFetch('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          customerName,
          customerPhone: newOrderForm.customerPhone.trim() || undefined,
          ...(foundCustomer ? { customerId: foundCustomer.id } : {}),
          ...(allowCredit ? { customerCreditLimit: parsedLimit } : {}),
          deliveryDate: newOrderForm.deliveryDate || undefined,
          advancePaid: advance,
          note: newOrderForm.note.trim() || undefined,
          items: payloadItems,
        }),
      }, token)
      toast.success('Order created!')
      closeNewOrderModal()
      fetchOrders()
      if (printAfterCreate && created && typeof created === 'object') {
        printOrderBill(created as Order, selectedOutlet?.name)
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to create order')
    } finally {
      setCreatingOrder(false)
    }
  }

  return (
    <Layout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-gray-900">Orders</h1>
          {can('orders', 'edit') && (
            <button
              type="button"
              onClick={openNewOrderModal}
              className="btn-primary flex items-center gap-2"
            >
              <FiPlus /> New Order
            </button>
          )}
        </div>

        <div className="card">
          <div className="flex flex-col sm:flex-row gap-3 mb-4">
            <div className="relative flex-1">
              <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input placeholder="Search by customer..." value={search} onChange={e => { setSearch(e.target.value); setPage(1) }} className="input pl-10" />
            </div>
            <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1) }} className="input w-auto">
              <option value="">All Status</option>
              <option value="PENDING">Pending</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="COMPLETED">Completed</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  {['Order #', 'Customer', 'Items', 'Total', 'Paid', 'Balance Due', 'Status', 'Delivery', 'Actions'].map(h => (
                    <th key={h} className="text-left px-3 py-3 text-gray-600 font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(orders || []).map(order => (
                  <tr key={order.id} className="border-t border-gray-100 hover:bg-gray-50">
                    <td className="px-3 py-3 font-mono text-xs text-gray-600">{order.orderNumber}</td>
                    <td className="px-3 py-3">
                      <p className="font-medium text-gray-800">{order.customerName}</p>
                      {order.customerPhone && <p className="text-xs text-gray-400">{order.customerPhone}</p>}
                    </td>
                    <td className="px-3 py-3 text-gray-700 max-w-xs">
                      {order.items.length === 0 ? (
                        <span className="text-xs text-gray-400">No items</span>
                      ) : (
                        <div className="space-y-0.5">
                          {order.items.slice(0, 2).map((item, idx) => (
                            <p key={item.id ?? idx} className="text-xs truncate">
                              {item.name} × {item.quantity}
                            </p>
                          ))}
                          {order.items.length > 2 && (
                            <button
                              type="button"
                              onClick={() => setViewOrder(order)}
                              className="text-[11px] text-blue-600 hover:underline font-medium"
                            >
                              +{order.items.length - 2} more item(s)
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 font-semibold whitespace-nowrap">NPR {order.totalAmount.toLocaleString()}</td>
                    <td className="px-3 py-3 text-green-700 font-medium whitespace-nowrap">NPR {order.advancePaid.toLocaleString()}</td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {order.status === 'CANCELLED' ? (
                        <span className="text-gray-400 text-xs">Cancelled</span>
                      ) : order.balanceDue > 0 ? (
                        <span className="text-red-600 font-bold text-xs bg-red-50 border border-red-200 px-2 py-0.5 rounded-full">
                          NPR {order.balanceDue.toLocaleString()} Due
                        </span>
                      ) : (
                        <span className="text-green-700 text-xs font-medium bg-green-50 px-2 py-0.5 rounded-full">
                          Paid
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <span className={STATUS_COLORS[order.status] || 'badge-pending'}>
                        {order.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-gray-500 whitespace-nowrap text-xs">
                      {order.deliveryDate
                        ? new Date(order.deliveryDate).toLocaleString('en-NP', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '-'}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex gap-2.5 items-center">
                        <button
                          type="button"
                          onClick={() => setViewOrder(order)}
                          className="text-gray-500 hover:text-gray-800"
                          title="View order items"
                          aria-label="View order items"
                        >
                          <FiEye size={16} />
                        </button>
                        <button
                          type="button"
                          onClick={() => printOrderBill(order, selectedOutlet?.name)}
                          className="text-gray-500 hover:text-green-700"
                          title="Print order bill"
                          aria-label="Print order bill"
                        >
                          <FiPrinter size={16} />
                        </button>
                        {can('orders', 'edit') && (
                          <button
                            type="button"
                            onClick={() => openUpdate(order)}
                            className="text-blue-600 hover:text-blue-800"
                            title="Edit order & items"
                            aria-label="Edit order & items"
                          >
                            <FiEdit2 size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {loading ? (
              <div className="p-4"><TableSkeleton rows={5} /></div>
            ) : orders.length === 0 && (
              <p className="text-center py-8 text-gray-400">No orders found</p>
            )}
          </div>

          {total > 15 && (
            <div className="flex justify-between items-center mt-4">
              <p className="text-sm text-gray-500">Showing {orders.length} of {total}</p>
              <div className="flex gap-2">
                <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="btn-secondary py-1 px-3 text-sm disabled:opacity-50">Prev</button>
                <button onClick={() => setPage(p => p + 1)} disabled={page * 15 >= total} className="btn-secondary py-1 px-3 text-sm disabled:opacity-50">Next</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {viewOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-gray-900">Order Details</h2>
                <p className="text-xs font-mono text-gray-500 mt-0.5">{viewOrder.orderNumber}</p>
              </div>
              <button
                type="button"
                onClick={() => setViewOrder(null)}
                className="text-gray-400 hover:text-gray-600"
                aria-label="Close"
              >
                <FiX size={20} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs bg-gray-50 rounded-lg p-3 border border-gray-200">
              <div>
                <p className="text-gray-500">Customer</p>
                <p className="font-semibold text-gray-900">{viewOrder.customerName}</p>
                {viewOrder.customerPhone && <p className="text-gray-500">{viewOrder.customerPhone}</p>}
              </div>
              <div>
                <p className="text-gray-500">Status</p>
                <span className={`${STATUS_COLORS[viewOrder.status] || 'badge-pending'} inline-block mt-0.5`}>
                  {viewOrder.status.replace('_', ' ')}
                </span>
              </div>
              <div>
                <p className="text-gray-500">Delivery Date</p>
                <p className="font-medium text-gray-800">
                  {viewOrder.deliveryDate ? new Date(viewOrder.deliveryDate).toLocaleDateString() : '—'}
                </p>
              </div>
              <div>
                <p className="text-gray-500">Created By</p>
                <p className="font-medium text-gray-800">{viewOrder.user?.name || '—'}</p>
              </div>
              {viewOrder.note && (
                <div className="col-span-2">
                  <p className="text-gray-500">Note</p>
                  <p className="font-medium text-gray-800">{viewOrder.note}</p>
                </div>
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
                Order Items ({viewOrder.items.length})
              </h3>
              <div className="border border-gray-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 text-gray-600">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium">Item</th>
                      <th className="text-right px-3 py-2 font-medium">Qty</th>
                      <th className="text-right px-3 py-2 font-medium">Price</th>
                      <th className="text-right px-3 py-2 font-medium">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewOrder.items.map((item, idx) => {
                      const sub = item.subtotal ?? item.price * item.quantity
                      return (
                        <tr key={item.id ?? idx} className="border-t border-gray-100">
                          <td className="px-3 py-2 font-medium text-gray-800">{item.name}</td>
                          <td className="px-3 py-2 text-right text-gray-600">{item.quantity}</td>
                          <td className="px-3 py-2 text-right text-gray-600">NPR {item.price.toLocaleString()}</td>
                          <td className="px-3 py-2 text-right font-semibold text-gray-900">NPR {sub.toLocaleString()}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-gray-50 rounded-lg p-3 border border-gray-200 space-y-1.5 text-sm">
              <div className="flex justify-between font-bold text-gray-900">
                <span>Order Total</span>
                <span>NPR {viewOrder.totalAmount.toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-green-700 text-xs">
                <span>Advance Paid</span>
                <span>NPR {viewOrder.advancePaid.toLocaleString()}</span>
              </div>
              <div className={`flex justify-between font-semibold text-xs pt-1 border-t border-gray-200 ${viewOrder.balanceDue > 0 ? 'text-red-600' : 'text-green-600'}`}>
                <span>Balance Due</span>
                <span>NPR {viewOrder.balanceDue.toLocaleString()}</span>
              </div>
            </div>

            <div className="flex justify-end gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => printOrderBill(viewOrder, selectedOutlet?.name)}
                className="btn-secondary flex items-center gap-1.5"
              >
                <FiPrinter size={15} /> Print Bill
              </button>
              {can('orders', 'edit') && viewOrder.status !== 'CANCELLED' && (
                <button
                  type="button"
                  onClick={() => {
                    const ord = viewOrder
                    setViewOrder(null)
                    openUpdate(ord)
                  }}
                  className="btn-primary"
                >
                  Edit Order & Items
                </button>
              )}
              <button type="button" onClick={() => setViewOrder(null)} className="btn-secondary">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {showUpdateModal && selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">Edit Order: {selectedOrder.orderNumber}</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Customer: <span className="font-medium text-gray-800">{selectedOrder.customerName}</span>
                  {selectedOrder.customerPhone ? ` · ${selectedOrder.customerPhone}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowUpdateModal(false)}
                className="text-gray-400 hover:text-gray-600"
                aria-label="Close"
              >
                <FiX size={20} />
              </button>
            </div>

            {/* Order Items (Search + Add/Enter & 3-row scroll) */}
            <div className="border border-gray-200 rounded-lg p-3 space-y-2.5 bg-gray-50/50">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-gray-700">Order Items <span className="text-red-500">*</span></label>
                {editOrderItems.length > 0 && (
                  <span className="text-[11px] text-gray-500">
                    {editOrderItems.length} item{editOrderItems.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>

              {!editLocked && (
                <div className="relative flex gap-2">
                  <div className="relative flex-1">
                    <FiSearch size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      disabled={productsLoading}
                      className="input text-xs py-1.5 pl-8"
                      placeholder="Search product or type custom item & press Enter..."
                      value={orderItemSearch}
                      onFocus={() => setShowOrderItemDropdown(true)}
                      onBlur={() => setTimeout(() => setShowOrderItemDropdown(false), 150)}
                      onChange={e => {
                        setOrderItemSearch(e.target.value)
                        setShowOrderItemDropdown(true)
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          addSearchOrCustomOrderItem(setEditOrderItems)
                        }
                      }}
                    />
                    {showOrderItemDropdown && orderItemSearch.trim() !== '' && (
                      <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-20 max-h-40 overflow-y-auto">
                        {filteredOrderProducts.map(p => (
                          <button
                            key={p.id}
                            type="button"
                            onMouseDown={e => {
                              e.preventDefault()
                              addCatalogProductToOrder(setEditOrderItems, p)
                            }}
                            className="w-full text-left px-3 py-2 text-xs hover:bg-blue-50 flex items-center justify-between border-b border-gray-100 last:border-0"
                          >
                            <span className="font-medium text-gray-900">{p.name}</span>
                            <span className="text-gray-500">NPR {p.price.toLocaleString()}</span>
                          </button>
                        ))}
                        {filteredOrderProducts.length === 0 && (
                          <button
                            type="button"
                            onMouseDown={e => {
                              e.preventDefault()
                              addSearchOrCustomOrderItem(setEditOrderItems)
                            }}
                            className="w-full text-left px-3 py-2 text-xs text-blue-600 hover:bg-blue-50 font-medium"
                          >
                            + Add &quot;{orderItemSearch.trim()}&quot; as custom item
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => addSearchOrCustomOrderItem(setEditOrderItems)}
                    disabled={!orderItemSearch.trim()}
                    className="btn-primary text-xs py-1.5 px-3 whitespace-nowrap disabled:opacity-50"
                  >
                    + Add
                  </button>
                </div>
              )}

              {editOrderItems.length > 0 && (
                <div className="border border-gray-200 rounded-lg bg-white overflow-hidden">
                  <div className="grid grid-cols-12 gap-2 px-2 py-1.5 bg-gray-100 border-b border-gray-200 text-[11px] font-semibold text-gray-600">
                    <div className="col-span-5">Item</div>
                    <div className="col-span-2">Qty</div>
                    <div className="col-span-2">Unit Price</div>
                    <div className="col-span-2 text-right">Subtotal</div>
                    <div className="col-span-1"></div>
                  </div>
                  <div className="max-h-[138px] overflow-y-auto divide-y divide-gray-100">
                    {editOrderItems.map((item, idx) => {
                      const lineTotal = Math.max(0, Number(item.quantity) || 0) * Math.max(0, Number(item.price) || 0)
                      const isCatalog = Boolean(item.productId && products.some(p => p.id === item.productId))
                      return (
                        <div key={idx} className="grid grid-cols-12 gap-2 items-center px-2 py-1.5">
                          <div className="col-span-5">
                            {isCatalog ? (
                              <div className="text-xs font-medium text-gray-900 truncate" title={item.name}>
                                {item.name}
                              </div>
                            ) : (
                              <input
                                type="text"
                                disabled={editLocked}
                                value={item.name}
                                onChange={e => {
                                  const next = [...editOrderItems]
                                  next[idx] = { ...next[idx], name: e.target.value }
                                  setEditOrderItems(next)
                                }}
                                placeholder="Item name"
                                className="input text-xs py-1 disabled:bg-gray-100"
                              />
                            )}
                          </div>
                          <div className="col-span-2">
                            <input
                              type="number"
                              min="1"
                              step="any"
                              disabled={editLocked}
                              value={item.quantity}
                              onChange={e => {
                                const next = [...editOrderItems]
                                next[idx] = { ...next[idx], quantity: e.target.value }
                                setEditOrderItems(next)
                              }}
                              className="input text-xs py-1 disabled:bg-gray-100"
                            />
                          </div>
                          <div className="col-span-2">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              disabled={editLocked}
                              value={item.price}
                              onChange={e => {
                                const next = [...editOrderItems]
                                next[idx] = { ...next[idx], price: e.target.value }
                                setEditOrderItems(next)
                              }}
                              className="input text-xs py-1 disabled:bg-gray-100"
                            />
                          </div>
                          <div className="col-span-2 text-right text-xs font-semibold text-gray-700">
                            NPR {lineTotal.toLocaleString()}
                          </div>
                          <div className="col-span-1 text-right">
                            {!editLocked && editOrderItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setEditOrderItems(editOrderItems.filter((_, i) => i !== idx))}
                                className="text-red-400 hover:text-red-600 p-1"
                                aria-label="Remove item"
                              >
                                <FiTrash2 size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label text-xs">Status</label>
                <select
                  className="input text-sm disabled:bg-gray-100"
                  disabled={selectedOrder.status === 'CANCELLED'}
                  value={updateData.status}
                  onChange={e => {
                    const nextStatus = e.target.value
                    setUpdateData(d => ({
                      ...d,
                      status: nextStatus,
                      advancePaid: nextStatus === 'CANCELLED' ? selectedOrder.advancePaid.toString() : d.advancePaid,
                    }))
                  }}
                >
                  <option value="PENDING">Pending</option>
                  <option value="IN_PROGRESS">In Progress</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-gray-700">Paid Amount (NPR)</label>
                  {!editLocked && editOrderTotal > 0 && editOrderAdvance < editOrderTotal && (
                    <button
                      type="button"
                      onClick={() => setUpdateData(d => ({ ...d, advancePaid: String(editOrderTotal) }))}
                      className="text-[11px] text-blue-600 hover:underline font-medium"
                    >
                      Pay Full (NPR {editOrderTotal.toLocaleString()})
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  min="0"
                  max={editOrderTotal}
                  className="input text-sm text-right disabled:bg-gray-100 disabled:text-gray-400"
                  disabled={editLocked}
                  value={updateData.advancePaid}
                  onChange={e => setUpdateData(d => ({ ...d, advancePaid: e.target.value }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label text-xs">Delivery Date &amp; Time</label>
                <input
                  type="datetime-local"
                  disabled={selectedOrder.status === 'CANCELLED'}
                  value={updateData.deliveryDate}
                  onChange={e => setUpdateData(d => ({ ...d, deliveryDate: e.target.value }))}
                  className="input text-sm disabled:bg-gray-100"
                />
              </div>
              <div>
                <label className="label text-xs">Custom Note / Remarks</label>
                <input
                  type="text"
                  disabled={selectedOrder.status === 'CANCELLED'}
                  value={updateData.note}
                  onChange={e => setUpdateData(d => ({ ...d, note: e.target.value }))}
                  placeholder="e.g. Happy Birthday Prabin on cake..."
                  className="input text-sm disabled:bg-gray-100"
                />
              </div>
            </div>

            <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-1 text-sm">
              <div className="flex justify-between font-bold text-gray-900">
                <span>Order Total</span>
                <span>NPR {editOrderTotal.toLocaleString()}</span>
              </div>
              <div className={`flex justify-between text-xs font-semibold pt-1 border-t border-gray-200 ${editOrderBalance > 0 ? 'text-red-600' : 'text-green-600'}`}>
                <span>Balance Due</span>
                <span>NPR {editOrderBalance.toLocaleString()}</span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setShowUpdateModal(false)} className="btn-secondary">
                Cancel
              </button>
              {selectedOrder.status !== 'CANCELLED' && (
                <button
                  type="button"
                  disabled={updatingOrder}
                  onClick={handleUpdate}
                  className="btn-primary disabled:opacity-50"
                >
                  {updatingOrder ? 'Saving...' : 'Save Changes'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-gray-900">New Order</h3>
              {selectedOutlet && (
                <span className="text-xs font-medium text-blue-600 bg-blue-50 px-2.5 py-1 rounded-full">
                  {selectedOutlet.name}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Phone</label>
                <input
                  type="text"
                  value={newOrderForm.customerPhone}
                  onChange={e => handlePhoneChange(e.target.value)}
                  className="input"
                  placeholder="Phone number (auto-lookup)"
                />
                {lookingUpCustomer && (
                  <p className="text-xs text-gray-400 mt-1">Looking up customer...</p>
                )}
                {!lookingUpCustomer && foundCustomer && (
                  <div className="mt-1.5 p-2 bg-green-50 border border-green-200 rounded-lg text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-green-800 flex items-center gap-1">
                        <FiUser size={12} /> {foundCustomer.name}
                      </span>
                      <span className="text-amber-600 flex items-center gap-1">
                        <FiStar size={11} className="fill-amber-400 text-amber-400" />
                        {foundCustomer.points} pts
                      </span>
                    </div>
                    <p className={`mt-0.5 ${(foundCustomer.creditLimit ?? 0) > 0 ? 'text-green-700' : 'text-amber-700'}`}>
                      {(foundCustomer.creditLimit ?? 0) > 0
                        ? `Credit available: NPR ${availableCredit.toLocaleString()} / ${(foundCustomer.creditLimit ?? 0).toLocaleString()}`
                        : 'Credit disabled (limit NPR 0)'}
                    </p>
                  </div>
                )}
                {!lookingUpCustomer && !foundCustomer && newOrderForm.customerPhone.trim().length >= 7 && (
                  <p className="text-xs text-blue-600 mt-1">
                    New customer — defaults to NPR 0 credit limit unless allowed below
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Customer Name <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  value={newOrderForm.customerName}
                  onChange={e => setNewOrderForm({ ...newOrderForm, customerName: e.target.value })}
                  className="input"
                  placeholder="Customer name"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Delivery Date &amp; Time</label>
                <input
                  type="datetime-local"
                  value={newOrderForm.deliveryDate}
                  onChange={e => setNewOrderForm({ ...newOrderForm, deliveryDate: e.target.value })}
                  className="input"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Note</label>
                <input
                  type="text"
                  value={newOrderForm.note}
                  onChange={e => setNewOrderForm({ ...newOrderForm, note: e.target.value })}
                  className="input"
                  placeholder="Optional note"
                />
              </div>
            </div>

            {/* Order Items (Search + Add/Enter & 3-row scroll) */}
            <div className="border border-gray-200 rounded-lg p-3 space-y-2.5 bg-gray-50/50">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-gray-700">Order Items <span className="text-red-500">*</span></label>
                {newOrderItems.length > 0 && (
                  <span className="text-[11px] text-gray-500">
                    {newOrderItems.length} item{newOrderItems.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>

              <div className="relative flex gap-2">
                <div className="relative flex-1">
                  <FiSearch size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text"
                    disabled={productsLoading}
                    className="input text-xs py-1.5 pl-8"
                    placeholder="Search product or type custom item & press Enter..."
                    value={orderItemSearch}
                    onFocus={() => setShowOrderItemDropdown(true)}
                    onBlur={() => setTimeout(() => setShowOrderItemDropdown(false), 150)}
                    onChange={e => {
                      setOrderItemSearch(e.target.value)
                      setShowOrderItemDropdown(true)
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addSearchOrCustomOrderItem(setNewOrderItems)
                      }
                    }}
                  />
                  {showOrderItemDropdown && orderItemSearch.trim() !== '' && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-20 max-h-40 overflow-y-auto">
                      {filteredOrderProducts.map(p => (
                        <button
                          key={p.id}
                          type="button"
                          onMouseDown={e => {
                            e.preventDefault()
                            addCatalogProductToOrder(setNewOrderItems, p)
                          }}
                          className="w-full text-left px-3 py-2 text-xs hover:bg-blue-50 flex items-center justify-between border-b border-gray-100 last:border-0"
                        >
                          <span className="font-medium text-gray-900">{p.name}</span>
                          <span className="text-gray-500">NPR {p.price.toLocaleString()}</span>
                        </button>
                      ))}
                      {filteredOrderProducts.length === 0 && (
                        <button
                          type="button"
                          onMouseDown={e => {
                            e.preventDefault()
                            addSearchOrCustomOrderItem(setNewOrderItems)
                          }}
                          className="w-full text-left px-3 py-2 text-xs text-blue-600 hover:bg-blue-50 font-medium"
                        >
                          + Add &quot;{orderItemSearch.trim()}&quot; as custom item
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => addSearchOrCustomOrderItem(setNewOrderItems)}
                  disabled={!orderItemSearch.trim()}
                  className="btn-primary text-xs py-1.5 px-3 whitespace-nowrap disabled:opacity-50"
                >
                  + Add
                </button>
              </div>

              {newOrderItems.length > 0 && (
                <div className="border border-gray-200 rounded-lg bg-white overflow-hidden">
                  <div className="grid grid-cols-12 gap-2 px-2 py-1.5 bg-gray-100 border-b border-gray-200 text-[11px] font-semibold text-gray-600">
                    <div className="col-span-5">Item</div>
                    <div className="col-span-2">Qty</div>
                    <div className="col-span-2">Unit Price</div>
                    <div className="col-span-2 text-right">Subtotal</div>
                    <div className="col-span-1"></div>
                  </div>
                  <div className="max-h-[138px] overflow-y-auto divide-y divide-gray-100">
                    {newOrderItems.map((item, idx) => {
                      const lineTotal = Math.max(0, Number(item.quantity) || 0) * Math.max(0, Number(item.price) || 0)
                      const isCatalog = Boolean(item.productId && products.some(p => p.id === item.productId))
                      return (
                        <div key={idx} className="grid grid-cols-12 gap-2 items-center px-2 py-1.5">
                          <div className="col-span-5">
                            {isCatalog ? (
                              <div className="text-xs font-medium text-gray-900 truncate" title={item.name}>
                                {item.name}
                              </div>
                            ) : (
                              <input
                                type="text"
                                value={item.name}
                                onChange={e => {
                                  const next = [...newOrderItems]
                                  next[idx] = { ...next[idx], name: e.target.value }
                                  setNewOrderItems(next)
                                }}
                                placeholder="Custom item name"
                                className="input text-xs py-1"
                              />
                            )}
                          </div>
                          <div className="col-span-2">
                            <input
                              type="number"
                              min="1"
                              step="any"
                              value={item.quantity}
                              onChange={e => {
                                const next = [...newOrderItems]
                                next[idx] = { ...next[idx], quantity: e.target.value }
                                setNewOrderItems(next)
                              }}
                              placeholder="Qty"
                              className="input text-xs py-1"
                            />
                          </div>
                          <div className="col-span-2">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.price}
                              onChange={e => {
                                const next = [...newOrderItems]
                                next[idx] = { ...next[idx], price: e.target.value }
                                setNewOrderItems(next)
                              }}
                              placeholder="Price"
                              className="input text-xs py-1"
                            />
                          </div>
                          <div className="col-span-2 text-right text-xs font-semibold text-gray-700">
                            NPR {lineTotal.toLocaleString()}
                          </div>
                          <div className="col-span-1 text-right">
                            <button
                              type="button"
                              onClick={() => setNewOrderItems(newOrderItems.filter((_, i) => i !== idx))}
                              className="text-red-400 hover:text-red-600 p-1"
                              aria-label="Remove item"
                            >
                              <FiTrash2 size={13} />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-2.5">
              <div className="flex justify-between text-sm font-bold text-gray-900">
                <span>Order Total</span>
                <span>NPR {newOrderTotal.toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-xs font-medium text-gray-700">Paid Amount (NPR)</label>
                <div className="flex items-center gap-2">
                  {newOrderTotal > 0 && newOrderAdvance < newOrderTotal && (
                    <button
                      type="button"
                      onClick={() => setNewOrderForm(f => ({ ...f, advancePaid: String(newOrderTotal) }))}
                      className="text-xs text-blue-600 hover:text-blue-800 border border-blue-200 bg-blue-50 hover:bg-blue-100 rounded-md px-2.5 py-1 font-medium transition-colors"
                    >
                      Pay Full (NPR {newOrderTotal.toLocaleString()})
                    </button>
                  )}
                  <input
                    type="number"
                    min="0"
                    max={newOrderTotal}
                    value={newOrderForm.advancePaid}
                    onChange={e => setNewOrderForm({ ...newOrderForm, advancePaid: e.target.value })}
                    className="input w-32 text-right text-sm"
                  />
                </div>
              </div>
              <div className={`flex justify-between text-xs font-semibold pt-1 border-t border-gray-200 ${newOrderBalance > 0 ? 'text-red-600' : 'text-green-600'}`}>
                <span>Balance Due</span>
                <span>NPR {newOrderBalance.toLocaleString()}</span>
              </div>

              {canEditCustomers && hasCustomerIdentifier && ((foundCustomer?.creditLimit ?? 0) <= 0 || creditInsufficient || allowCredit) && (
                <div className="pt-2 border-t border-gray-200 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-medium text-gray-800 cursor-pointer">
                    <input
                      type="checkbox"
                      className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      checked={allowCredit}
                      onChange={e => handleToggleAllowCredit(e.target.checked)}
                    />
                    <span>
                      {foundCustomer && (foundCustomer.creditLimit ?? 0) > 0
                        ? 'Increase customer credit limit for this order'
                        : 'Allow credit for this customer'}
                    </span>
                  </label>
                  {allowCredit && (
                    <div className="flex items-center justify-between gap-3 pl-5">
                      <label className="text-xs text-gray-600">Credit Limit (NPR) <span className="text-red-500">*</span></label>
                      <input
                        type="number"
                        min={Math.max(1, (foundCustomer?.creditUsed ?? 0) + newOrderBalance)}
                        value={customerCreditLimit}
                        onChange={e => setCustomerCreditLimit(e.target.value)}
                        placeholder="e.g. 5000"
                        className="input w-36 text-right text-xs"
                      />
                    </div>
                  )}
                </div>
              )}

              {creditInsufficient && !allowCredit && (
                <p className="text-[11px] text-amber-700 flex items-center gap-1">
                  <FiAlertCircle size={12} className="shrink-0" />
                  <span>
                    {foundCustomer && (foundCustomer.creditLimit ?? 0) > 0
                      ? `Balance exceeds available credit (NPR ${availableCredit.toLocaleString()}). Click Pay Full${canEditCustomers ? ' or increase credit limit' : ''}.`
                      : `Credit is disabled (limit NPR 0). Click Pay Full${canEditCustomers ? ' or check "Allow credit for this customer"' : ''}.`}
                  </span>
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 flex-wrap">
              <button type="button" onClick={closeNewOrderModal} className="btn-secondary">
                Cancel
              </button>
              <button
                type="button"
                disabled={creatingOrder}
                onClick={() => submitNewOrder(false)}
                className="btn-secondary"
              >
                {creatingOrder ? 'Creating...' : 'Create Order'}
              </button>
              <button
                type="button"
                disabled={creatingOrder}
                onClick={() => submitNewOrder(true)}
                className="btn-primary flex items-center gap-1.5"
              >
                <FiPrinter size={15} />
                {creatingOrder ? 'Creating...' : 'Create & Print Bill'}
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  )
}
