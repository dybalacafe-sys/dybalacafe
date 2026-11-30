import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Layout from '@/components/Layout'
import { useAuth, apiFetch } from '@/lib/AuthContext'
import { TableSkeleton } from '@/components/Skeleton'
import Pagination from '@/components/Pagination'
import toast from 'react-hot-toast'
import {
  FiPlus, FiTrash2, FiDollarSign, FiCreditCard,
  FiTruck, FiAlertCircle, FiCheckCircle, FiUser, FiBookOpen, FiX, FiEdit2, FiPhone, FiMapPin, FiSearch
} from 'react-icons/fi'

interface Supplier {
  id: number
  name: string
  phone?: string | null
  email?: string | null
  address?: string | null
  purchaseCount: number
  totalPurchased: number
  totalPaid: number
  totalDue: number
}

interface Purchase {
  id: number
  outletId: number
  supplierId: number
  supplier: { id: number; name: string; phone?: string | null }
  total: number
  advancePaid?: number
  paid: number
  due: number
  note?: string | null
  createdAt: string
  createdBy?: { id: number; name: string } | null
  updatedAt?: string
  updatedBy?: { id: number; name: string } | null
}

interface ProductOption {
  id: number
  name: string
  costPrice: number
  unit: string
  stock: number
}

interface PurchaseLineItem {
  productId: number | null
  name: string
  quantity: string
  price: string
}

interface LedgerEntry {
  id: string
  type: 'PURCHASE' | 'PAYMENT'
  referenceId: number
  date: string
  outletId: number
  outletName: string
  description: string
  billAmount: number
  paidAmount: number
  runningBalance: number
  due?: number
  paid?: number
  advancePaid?: number
  method?: string
  recordedBy?: string | null
}

interface SupplierLedgerResponse {
  supplier: {
    id: number
    name: string
    phone?: string | null
    email?: string | null
    address?: string | null
  }
  entries: LedgerEntry[]
  summary: {
    totalPurchased: number
    totalPaid: number
    currentBalance: number
  }
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const formatAmt = (n: number) =>
  round2(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function VendorsPage() {
  const { token, user, outlets, can, selectedOutlet } = useAuth()
  const queryClient = useQueryClient()

  // Modals for Vendor
  const [showPurchaseModal, setShowPurchaseModal] = useState(false)
  const [showSupplierModal, setShowSupplierModal] = useState(false)
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [selectedSupplierForPayment, setSelectedSupplierForPayment] = useState<Supplier | null>(null)
  const [selectedPurchaseForPayment, setSelectedPurchaseForPayment] = useState<Purchase | null>(null)
  const [ledgerSupplier, setLedgerSupplier] = useState<Supplier | null>(null)
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null)
  const [purchaseToDelete, setPurchaseToDelete] = useState<Purchase | null>(null)
  const [deleteRemark, setDeleteRemark] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [itemSearch, setItemSearch] = useState('')
  const [showItemDropdown, setShowItemDropdown] = useState(false)
  const [supplierPage, setSupplierPage] = useState(1)
  const [purchasePage, setPurchasePage] = useState(1)
  const [ledgerPage, setLedgerPage] = useState(1)
  const [vendorSearch, setVendorSearch] = useState('')

  const [purchaseForm, setPurchaseForm] = useState({
    outletId: '',
    supplierId: '',
    total: '',
    paid: '',
    note: '',
    date: new Date().toISOString().slice(0, 10),
    items: [] as PurchaseLineItem[],
  })

  const [supplierForm, setSupplierForm] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
  })

  const [paymentForm, setPaymentForm] = useState({
    amount: '',
    method: 'cash',
    note: '',
    date: new Date().toISOString().slice(0, 10),
  })

  // Fetch suppliers and purchases
  const { data: vendorsData, isFetching: vendorLoading } = useQuery<{ suppliers: Supplier[]; purchases: Purchase[] }>({
    queryKey: ['vendors', selectedOutlet?.id],
    queryFn: async () => {
      const [supData, purData] = await Promise.all([
        apiFetch('/api/suppliers', {}, token!) as Promise<Supplier[]>,
        apiFetch('/api/purchases', {}, token!) as Promise<Purchase[]>,
      ])
      return {
        suppliers: Array.isArray(supData) ? supData : [],
        purchases: Array.isArray(purData) ? purData : [],
      }
    },
    enabled: !!token,
  })

  const suppliers = vendorsData?.suppliers ?? []
  const purchases = vendorsData?.purchases ?? []
  const fetchVendorsData = () => queryClient.invalidateQueries({ queryKey: ['vendors'] })

  const canSelectTargetOutlet = Boolean(user && ['ADMIN', 'SUPER_ADMIN'].includes(user.role) && outlets.length > 0)
  const targetPurchaseOutletId = Number(purchaseForm.outletId) || selectedOutlet?.id

  // Fetch products for the target outlet when Purchase Modal is open
  const { data: purchaseProducts = [] } = useQuery<ProductOption[]>({
    queryKey: ['purchase-products', targetPurchaseOutletId],
    queryFn: () =>
      apiFetch(
        '/api/products',
        { headers: targetPurchaseOutletId ? { 'x-outlet-id': String(targetPurchaseOutletId) } : {} },
        token!
      ) as Promise<ProductOption[]>,
    enabled: !!token && showPurchaseModal && !!targetPurchaseOutletId,
  })

  // Fetch chronological ledger when Ledger Modal is open (scoped to active outlet)
  const { data: ledgerData, isFetching: ledgerLoading } = useQuery<SupplierLedgerResponse>({
    queryKey: ['supplier-ledger', ledgerSupplier?.id, selectedOutlet?.id],
    queryFn: () => apiFetch(`/api/suppliers/${ledgerSupplier!.id}/ledger`, {}, token!) as Promise<SupplierLedgerResponse>,
    enabled: !!token && !!ledgerSupplier,
  })

  const openAddSupplierModal = () => {
    setEditingSupplier(null)
    setSupplierForm({ name: '', phone: '', email: '', address: '' })
    setShowSupplierModal(true)
  }

  const openEditSupplierModal = (supplier: Supplier) => {
    setEditingSupplier(supplier)
    setSupplierForm({
      name: supplier.name,
      phone: supplier.phone || '',
      email: supplier.email || '',
      address: supplier.address || '',
    })
    setShowSupplierModal(true)
  }

  const handleSaveSupplier = async () => {
    if (isSubmitting) return
    if (!supplierForm.name.trim()) {
      toast.error('Vendor name is required')
      return
    }
    setIsSubmitting(true)
    try {
      if (editingSupplier) {
        await apiFetch(`/api/suppliers/${editingSupplier.id}`, {
          method: 'PUT',
          body: JSON.stringify(supplierForm),
        }, token)
        toast.success('Vendor updated successfully')
      } else {
        await apiFetch('/api/suppliers', { method: 'POST', body: JSON.stringify(supplierForm) }, token)
        toast.success('Vendor added successfully')
      }
      setShowSupplierModal(false)
      setEditingSupplier(null)
      setSupplierForm({ name: '', phone: '', email: '', address: '' })
      fetchVendorsData()
      queryClient.invalidateQueries({ queryKey: ['supplier-ledger'] })
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to save vendor')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDeleteSupplier = async (supplier: Supplier) => {
    if (!confirm(`Delete vendor "${supplier.name}"? This cannot be undone.`)) return
    try {
      await apiFetch(`/api/suppliers/${supplier.id}`, { method: 'DELETE' }, token)
      toast.success('Vendor deleted successfully')
      fetchVendorsData()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete vendor')
    }
  }

  const openPurchaseModal = (supplierId = '') => {
    setItemSearch('')
    setShowItemDropdown(false)
    setPurchaseForm({
      outletId: selectedOutlet?.id ? String(selectedOutlet.id) : '',
      supplierId,
      total: '',
      paid: '',
      note: '',
      date: new Date().toISOString().slice(0, 10),
      items: [],
    })
    setShowPurchaseModal(true)
  }

  const syncItemsTotal = (items: PurchaseLineItem[]) => {
    if (items.length === 0) return ''
    const sum = round2(items.reduce((acc, it) => acc + (Number(it.quantity) || 0) * (Number(it.price) || 0), 0))
    return sum > 0 ? sum.toFixed(2) : ''
  }

  const filteredCatalogProducts = purchaseProducts.filter((p) =>
    p.name.toLowerCase().includes(itemSearch.trim().toLowerCase())
  )

  const handleSelectCatalogProduct = (prod: ProductOption) => {
    setPurchaseForm((f) => {
      const nextItems = [
        ...f.items,
        {
          productId: prod.id,
          name: prod.name,
          quantity: '1',
          price: round2(prod.costPrice || 0).toFixed(2),
        },
      ]
      return { ...f, items: nextItems, total: syncItemsTotal(nextItems) || f.total }
    })
    setItemSearch('')
    setShowItemDropdown(false)
  }

  const handleAddSearchOrCustomItem = () => {
    const query = itemSearch.trim()
    if (!query) return

    const exactMatch = purchaseProducts.find((p) => p.name.toLowerCase() === query.toLowerCase())
    if (exactMatch) {
      handleSelectCatalogProduct(exactMatch)
      return
    }

    if (filteredCatalogProducts.length === 1) {
      handleSelectCatalogProduct(filteredCatalogProducts[0])
      return
    }

    setPurchaseForm((f) => ({
      ...f,
      items: [...f.items, { productId: null, name: query, quantity: '1', price: '0.00' }],
    }))
    setItemSearch('')
    setShowItemDropdown(false)
  }

  const handleUpdatePurchaseItem = (idx: number, field: keyof PurchaseLineItem, value: string) => {
    setPurchaseForm((f) => {
      const nextItems = f.items.map((it, i) => (i === idx ? { ...it, [field]: value } : it))
      return { ...f, items: nextItems, total: syncItemsTotal(nextItems) || f.total }
    })
  }

  const handleRemovePurchaseItem = (idx: number) => {
    setPurchaseForm((f) => {
      const nextItems = f.items.filter((_, i) => i !== idx)
      return {
        ...f,
        items: nextItems,
        total: nextItems.length > 0 ? syncItemsTotal(nextItems) : f.total,
      }
    })
  }

  const handleSavePurchase = async () => {
    if (isSubmitting) return
    if (!purchaseForm.supplierId) {
      toast.error('Please select a vendor')
      return
    }
    if (!purchaseForm.total || Number(purchaseForm.total) <= 0) {
      toast.error('Valid bill total is required')
      return
    }
    const preparedItems = purchaseForm.items
      .filter((it) => it.name.trim() && Number(it.quantity) > 0)
      .map((it) => {
        const qty = Number(it.quantity)
        const price = round2(Number(it.price) || 0)
        return {
          productId: it.productId ?? undefined,
          name: it.name.trim(),
          quantity: qty,
          price,
          subtotal: round2(qty * price),
        }
      })

    setIsSubmitting(true)
    try {
      await apiFetch('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          ...(canSelectTargetOutlet && purchaseForm.outletId ? { outletId: Number(purchaseForm.outletId) } : {}),
          supplierId: Number(purchaseForm.supplierId),
          total: Number(purchaseForm.total),
          paid: Number(purchaseForm.paid) || 0,
          note: purchaseForm.note,
          date: purchaseForm.date,
          items: preparedItems,
        }),
      }, token)
      toast.success('Vendor purchase recorded & inventory updated')
      setShowPurchaseModal(false)
      setPurchaseForm({
        outletId: '',
        supplierId: '',
        total: '',
        paid: '',
        note: '',
        date: new Date().toISOString().slice(0, 10),
        items: [],
      })
      fetchVendorsData()
      queryClient.invalidateQueries({ queryKey: ['expenses'] })
      queryClient.invalidateQueries({ queryKey: ['products'] })
      queryClient.invalidateQueries({ queryKey: ['purchase-products'] })
      queryClient.invalidateQueries({ queryKey: ['supplier-ledger'] })
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to record purchase')
    } finally {
      setIsSubmitting(false)
    }
  }

  const openPaymentModal = (supplier: Supplier, defaultDue?: number) => {
    setSelectedPurchaseForPayment(null)
    setSelectedSupplierForPayment(supplier)
    setPaymentForm({
      amount: round2(defaultDue ?? supplier.totalDue).toFixed(2),
      method: 'cash',
      note: '',
      date: new Date().toISOString().slice(0, 10),
    })
    setShowPaymentModal(true)
  }

  const openBillPaymentModal = (purchase: Purchase) => {
    const matchedSupplier = suppliers.find((s) => s.id === purchase.supplierId) ?? {
      id: purchase.supplierId,
      name: purchase.supplier?.name || 'Vendor',
      purchaseCount: 1,
      totalPurchased: purchase.total,
      totalPaid: purchase.paid,
      totalDue: purchase.due,
    }
    setSelectedPurchaseForPayment(purchase)
    setSelectedSupplierForPayment(matchedSupplier)
    setPaymentForm({
      amount: round2(purchase.due).toFixed(2),
      method: 'cash',
      note: '',
      date: new Date().toISOString().slice(0, 10),
    })
    setShowPaymentModal(true)
  }

  const handleRecordVendorPayment = async () => {
    if (isSubmitting || !selectedSupplierForPayment) return
    const num = Number(paymentForm.amount)
    if (!num || num <= 0) {
      toast.error('Please enter a valid payment amount')
      return
    }
    setIsSubmitting(true)
    try {
      await apiFetch('/api/purchases/payment', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: selectedSupplierForPayment.id,
          ...(selectedPurchaseForPayment ? { purchaseId: selectedPurchaseForPayment.id, outletId: selectedPurchaseForPayment.outletId } : {}),
          amount: num,
          method: paymentForm.method,
          note: paymentForm.note,
          date: paymentForm.date,
        }),
      }, token)
      toast.success(`Payment of NPR ${formatAmt(num)} recorded for ${selectedSupplierForPayment.name}`)
      setShowPaymentModal(false)
      setSelectedSupplierForPayment(null)
      setSelectedPurchaseForPayment(null)
      fetchVendorsData()
      queryClient.invalidateQueries({ queryKey: ['expenses'] })
      queryClient.invalidateQueries({ queryKey: ['supplier-ledger'] })
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to record payment')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDeletePurchase = async () => {
    if (isSubmitting || !purchaseToDelete) return
    if (!deleteRemark.trim()) {
      toast.error('Please enter a remark explaining why this bill is being deleted')
      return
    }
    setIsSubmitting(true)
    try {
      await apiFetch(`/api/purchases/${purchaseToDelete.id}`, {
        method: 'DELETE',
        body: JSON.stringify({
          remark: deleteRemark.trim(),
          outletId: purchaseToDelete.outletId,
        }),
      }, token)
      toast.success(`Purchase Bill #${purchaseToDelete.id} deleted and inventory reversed`)
      setPurchaseToDelete(null)
      setDeleteRemark('')
      fetchVendorsData()
      queryClient.invalidateQueries({ queryKey: ['expenses'] })
      queryClient.invalidateQueries({ queryKey: ['products'] })
      queryClient.invalidateQueries({ queryKey: ['purchase-products'] })
      queryClient.invalidateQueries({ queryKey: ['supplier-ledger'] })
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete purchase bill')
    } finally {
      setIsSubmitting(false)
    }
  }

  const filteredSuppliers = suppliers.filter((s) => {
    const q = vendorSearch.trim().toLowerCase()
    if (!q) return true
    return (
      s.name.toLowerCase().includes(q) ||
      (s.phone && s.phone.toLowerCase().includes(q)) ||
      (s.address && s.address.toLowerCase().includes(q))
    )
  })

  const totalVendorPurchased = round2(suppliers.reduce((s, sup) => s + sup.totalPurchased, 0))
  const totalVendorPaid = round2(suppliers.reduce((s, sup) => s + sup.totalPaid, 0))
  const totalVendorDue = round2(suppliers.reduce((s, sup) => s + sup.totalDue, 0))

  const newPurchaseTotal = round2(Number(purchaseForm.total) || 0)
  const newPurchasePaid = round2(Number(purchaseForm.paid) || 0)
  const newPurchaseDue = round2(Math.max(0, newPurchaseTotal - newPurchasePaid))

  return (
    <Layout>
      <>
        <div className="space-y-6">
          {/* Header & Action Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">Vendors &amp; Purchases</h1>
              <p className="text-xs text-gray-500 mt-0.5">
                {selectedOutlet ? (
                  <>
                    Payables &amp; restocks for:{' '}
                    <span className="font-semibold text-blue-600">
                      {selectedOutlet.name} ({selectedOutlet.code})
                    </span>
                  </>
                ) : (
                  'Track supplier purchases, inventory restocks, and payable credit ledgers'
                )}
              </p>
            </div>
            {can('expenses', 'edit') && (
              <div className="flex items-center gap-2">
                <button
                  onClick={openAddSupplierModal}
                  className="btn-secondary flex items-center gap-2"
                >
                  <FiUser size={15} /> Add Vendor
                </button>
                <button
                  onClick={() => openPurchaseModal()}
                  className="btn-primary flex items-center gap-2"
                >
                  <FiPlus size={16} /> Record Purchase Bill
                </button>
              </div>
            )}
          </div>

          {/* Vendor Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="card bg-blue-50/40 border border-blue-100">
              <p className="text-xs font-medium text-blue-700 uppercase tracking-wider">
                Total Purchases (Outlet)
              </p>
              <p className="text-2xl font-bold text-gray-900 mt-1">
                NPR {formatAmt(totalVendorPurchased)}
              </p>
              <p className="text-xs text-gray-500 mt-1">Supplies &amp; stock bills</p>
            </div>

            <div className="card bg-green-50/40 border border-green-100">
              <p className="text-xs font-medium text-green-700 uppercase tracking-wider">
                Total Paid to Vendors
              </p>
              <p className="text-2xl font-bold text-green-700 mt-1">
                NPR {formatAmt(totalVendorPaid)}
              </p>
              <p className="text-xs text-gray-500 mt-1">Settled payments</p>
            </div>

            <div className={`card ${totalVendorDue > 0 ? 'bg-red-50/60 border border-red-200' : 'bg-gray-50 border border-gray-100'}`}>
              <p className={`text-xs font-medium uppercase tracking-wider ${totalVendorDue > 0 ? 'text-red-700 font-bold' : 'text-gray-500'}`}>
                Due Amount
              </p>
              <p className={`text-2xl font-bold mt-1 ${totalVendorDue > 0 ? 'text-red-600' : 'text-gray-700'}`}>
                NPR {formatAmt(totalVendorDue)}
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {totalVendorDue > 0 ? 'Payable balance to suppliers' : 'All vendor bills clear'}
              </p>
            </div>
          </div>

          {/* Vendor Directory & Outstanding Khata Table */}
          <div className="card space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
                <FiTruck className="text-blue-600" /> Vendors
              </h2>
              <span className="text-xs text-gray-500 font-medium">
                {filteredSuppliers.length} vendor{filteredSuppliers.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="relative">
              <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                placeholder="Search vendors by name, phone, or address..."
                value={vendorSearch}
                onChange={(e) => {
                  setVendorSearch(e.target.value)
                  setSupplierPage(1)
                }}
                className="input pl-10"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="text-left px-3 py-3 text-gray-600 font-medium">Vendor / Supplier</th>
                    <th className="text-left px-3 py-3 text-gray-600 font-medium">Contact / Address</th>
                    <th className="text-right px-3 py-3 text-gray-600 font-medium">Total Purchases</th>
                    <th className="text-right px-3 py-3 text-gray-600 font-medium">Total Paid</th>
                    <th className="text-right px-3 py-3 text-gray-600 font-medium">Outstanding Due</th>
                    <th className="text-center px-3 py-3 text-gray-600 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {!vendorLoading && filteredSuppliers.slice((supplierPage - 1) * 10, supplierPage * 10).map((s) => (
                    <tr key={s.id} className="border-t border-gray-100 hover:bg-gray-50 transition-colors">
                      <td className="px-3 py-3">
                        <p className="font-semibold text-gray-900">{s.name}</p>
                        <p className="text-xs text-gray-400">{s.purchaseCount} bill(s) recorded</p>
                      </td>
                      <td className="px-3 py-3 text-xs text-gray-600 space-y-0.5">
                        {s.phone && (
                          <p className="flex items-center gap-1.5">
                            <FiPhone size={11} className="shrink-0 text-gray-400" />
                            <span>{s.phone}</span>
                          </p>
                        )}
                        {s.address && (
                          <p className="flex items-center gap-1.5 text-gray-400">
                            <FiMapPin size={11} className="shrink-0" />
                            <span>{s.address}</span>
                          </p>
                        )}
                        {!s.phone && !s.address && <span className="text-gray-400">-</span>}
                      </td>
                      <td className="px-3 py-3 text-right text-gray-700 font-medium">
                        NPR {formatAmt(s.totalPurchased)}
                      </td>
                      <td className="px-3 py-3 text-right text-green-700 font-medium">
                        NPR {formatAmt(s.totalPaid)}
                      </td>
                      <td className="px-3 py-3 text-right">
                        {s.totalDue > 0 ? (
                          <span className="font-bold text-red-600 bg-red-50 border border-red-200 px-2.5 py-1 rounded-full text-xs inline-flex items-center gap-1">
                            <FiAlertCircle size={11} /> NPR {formatAmt(s.totalDue)}
                          </span>
                        ) : (
                          <span className="font-medium text-green-700 bg-green-50 px-2 py-0.5 rounded-full text-xs inline-flex items-center gap-1">
                            <FiCheckCircle size={11} /> Clear
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => {
                              setLedgerPage(1)
                              setLedgerSupplier(s)
                            }}
                            title="View Ledger"
                            aria-label="View Ledger"
                            className="bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs p-1.5 rounded-lg transition-colors"
                          >
                            <FiBookOpen size={13} />
                          </button>
                          {can('expenses', 'edit') && (
                            <>
                              <button
                                onClick={() => openEditSupplierModal(s)}
                                title="Edit Vendor"
                                aria-label="Edit Vendor"
                                className="bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs p-1.5 rounded-lg transition-colors"
                              >
                                <FiEdit2 size={13} />
                              </button>
                              <button
                                onClick={() => handleDeleteSupplier(s)}
                                title="Delete Vendor"
                                aria-label="Delete Vendor"
                                className="bg-red-50 hover:bg-red-100 text-red-600 text-xs p-1.5 rounded-lg transition-colors"
                              >
                                <FiTrash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}

                  {vendorLoading ? (
                    <tr>
                      <td colSpan={6} className="p-4">
                        <TableSkeleton rows={5} />
                      </td>
                    </tr>
                  ) : filteredSuppliers.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-center py-8 text-gray-400">
                        {vendorSearch
                          ? 'No vendors found matching your search.'
                          : 'No suppliers recorded yet. Click "Add Vendor" to add your suppliers.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {!vendorLoading && (
              <Pagination
                page={supplierPage}
                pageSize={10}
                total={filteredSuppliers.length}
                onPageChange={setSupplierPage}
              />
            )}
          </div>

          {/* Purchase Bills History (Read-Only) */}
          <div className="card space-y-4">
            <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
              <FiCreditCard className="text-indigo-600" /> Recent Purchase Bills
            </h2>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="text-left px-3 py-3 text-gray-600 font-medium">Date / Bill #</th>
                    <th className="text-left px-3 py-3 text-gray-600 font-medium">Vendor</th>
                    <th className="text-left px-3 py-3 text-gray-600 font-medium">Note / Remarks</th>
                    <th className="text-right px-3 py-3 text-gray-600 font-medium">Bill Total</th>
                    <th className="text-right px-3 py-3 text-gray-600 font-medium">Paid</th>
                    <th className="text-right px-3 py-3 text-gray-600 font-medium">Balance Due</th>
                  </tr>
                </thead>
                <tbody>
                  {!vendorLoading && purchases.slice((purchasePage - 1) * 5, purchasePage * 5).map((p) => (
                    <tr key={p.id} className="border-t border-gray-100 hover:bg-gray-50">
                      <td className="px-3 py-2.5 text-xs text-gray-500">
                        <p className="font-medium text-gray-700">#{p.id}</p>
                        <p>
                          {new Date(p.createdAt).toLocaleDateString('en-NP', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-gray-800">{p.supplier?.name || 'Unknown Vendor'}</p>
                        {p.createdBy?.name && (
                          <p className="text-[11px] text-gray-400">By {p.createdBy.name}</p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-gray-600 max-w-xs truncate">
                        {p.note || '-'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-gray-900">
                        NPR {formatAmt(p.total)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium text-green-700">
                        NPR {formatAmt(p.paid)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {p.due > 0 ? (
                          <span className="text-red-600 font-bold text-xs bg-red-50 border border-red-200 px-2 py-0.5 rounded-full">
                            NPR {formatAmt(p.due)} Due
                          </span>
                        ) : (
                          <span className="text-green-700 text-xs font-medium bg-green-50 px-2 py-0.5 rounded-full">
                            Paid
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}

                  {vendorLoading ? (
                    <tr>
                      <td colSpan={6} className="p-4">
                        <TableSkeleton rows={5} />
                      </td>
                    </tr>
                  ) : purchases.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-center py-8 text-gray-400">
                        No purchase bills recorded yet
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {!vendorLoading && (
              <Pagination
                page={purchasePage}
                pageSize={5}
                total={purchases.length}
                onPageChange={setPurchasePage}
              />
            )}
          </div>
        </div>

        {/* ADD / EDIT VENDOR MODAL */}
        {showSupplierModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="bg-white rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-gray-900">
                  {editingSupplier ? 'Edit Supplier / Vendor' : 'Add New Supplier / Vendor'}
                </h2>
                <button
                  onClick={() => {
                    setShowSupplierModal(false)
                    setEditingSupplier(null)
                  }}
                  className="text-gray-400 hover:text-gray-600"
                >
                  <FiX size={18} />
                </button>
              </div>
              <div>
                <label className="label">Supplier / Vendor Name <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  className="input"
                  value={supplierForm.name}
                  onChange={(e) => setSupplierForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. Himalayan Fresh Dairy"
                />
              </div>
              <div>
                <label className="label text-xs">Phone Number</label>
                <input
                  type="text"
                  className="input"
                  value={supplierForm.phone}
                  onChange={(e) => setSupplierForm((f) => ({ ...f, phone: e.target.value }))}
                  placeholder="e.g. 9841000000"
                />
              </div>
              <div>
                <label className="label text-xs">Email</label>
                <input
                  type="email"
                  className="input"
                  value={supplierForm.email}
                  onChange={(e) => setSupplierForm((f) => ({ ...f, email: e.target.value }))}
                  placeholder="e.g. vendor@example.com"
                />
              </div>
              <div>
                <label className="label text-xs">Address / Location</label>
                <input
                  type="text"
                  className="input"
                  value={supplierForm.address}
                  onChange={(e) => setSupplierForm((f) => ({ ...f, address: e.target.value }))}
                  placeholder="e.g. Kalimati / Balkhu"
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button onClick={handleSaveSupplier} disabled={isSubmitting} className="btn-primary flex-1 disabled:opacity-50">
                  {isSubmitting ? 'Saving...' : editingSupplier ? 'Update Vendor' : 'Save Vendor'}
                </button>
                <button
                  onClick={() => {
                    setShowSupplierModal(false)
                    setEditingSupplier(null)
                  }}
                  className="btn-secondary flex-1"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* RECORD PURCHASE BILL MODAL */}
        {showPurchaseModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="bg-white rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-xl">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-gray-900">Record Vendor Purchase Bill</h2>
                <button onClick={() => setShowPurchaseModal(false)} className="text-gray-400 hover:text-gray-600">
                  <FiX size={18} />
                </button>
              </div>

              {canSelectTargetOutlet && (
                <div>
                  <label className="label text-xs">Target Outlet / Branch</label>
                  <select
                    className="input"
                    value={purchaseForm.outletId}
                    onChange={(e) =>
                      setPurchaseForm((f) => ({ ...f, outletId: e.target.value, items: [], total: '' }))
                    }
                  >
                    {outlets.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} ({o.code})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="label text-xs">Vendor / Supplier <span className="text-red-500">*</span></label>
                <select
                  className="input"
                  value={purchaseForm.supplierId}
                  onChange={(e) => setPurchaseForm((f) => ({ ...f, supplierId: e.target.value }))}
                >
                  <option value="">-- Select Vendor --</option>
                  {suppliers.slice((supplierPage - 1) * 10, supplierPage * 10).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Itemized Inventory Restock Section */}
              <div className="border border-gray-200 rounded-lg p-3 space-y-2.5 bg-gray-50/50">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-700">
                    Bill Items (Catalog items auto-restock outlet inventory)
                  </span>
                  {purchaseForm.items.length > 0 && (
                    <span className="text-[11px] text-gray-500">
                      {purchaseForm.items.length} item{purchaseForm.items.length === 1 ? '' : 's'}
                    </span>
                  )}
                </div>

                {/* Single Search + Enter/Add Bar */}
                <div className="relative flex gap-2">
                  <div className="relative flex-1">
                    <FiSearch size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      className="input text-xs py-1.5 pl-8"
                      placeholder="Search catalog product or type custom item & press Enter..."
                      value={itemSearch}
                      onFocus={() => setShowItemDropdown(true)}
                      onBlur={() => setTimeout(() => setShowItemDropdown(false), 150)}
                      onChange={(e) => {
                        setItemSearch(e.target.value)
                        setShowItemDropdown(true)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          handleAddSearchOrCustomItem()
                        }
                      }}
                    />

                    {showItemDropdown && itemSearch.trim() !== '' && (
                      <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-20 max-h-40 overflow-y-auto">
                        {filteredCatalogProducts.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault()
                              handleSelectCatalogProduct(p)
                            }}
                            className="w-full text-left px-3 py-2 text-xs hover:bg-blue-50 flex items-center justify-between border-b border-gray-100 last:border-0"
                          >
                            <span className="font-medium text-gray-900">
                              {p.name}
                              <span className="ml-1.5 text-[10px] text-green-700 bg-green-50 px-1.5 py-0.5 rounded">
                                Restock
                              </span>
                            </span>
                            <span className="text-gray-500">
                              Stock: {p.stock} {p.unit} · NPR {formatAmt(p.costPrice)}
                            </span>
                          </button>
                        ))}
                        {filteredCatalogProducts.length === 0 && (
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault()
                              handleAddSearchOrCustomItem()
                            }}
                            className="w-full text-left px-3 py-2 text-xs text-blue-600 hover:bg-blue-50 font-medium"
                          >
                            + Add &quot;{itemSearch.trim()}&quot; as custom item
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleAddSearchOrCustomItem}
                    disabled={!itemSearch.trim()}
                    className="btn-primary text-xs py-1.5 px-3 whitespace-nowrap disabled:opacity-50"
                  >
                    + Add
                  </button>
                </div>

                {/* Compact 3-Row Scrollable Items List */}
                {purchaseForm.items.length > 0 && (
                  <div className="border border-gray-200 rounded-lg bg-white overflow-hidden">
                    <div className="grid grid-cols-12 gap-2 px-2 py-1.5 bg-gray-100 border-b border-gray-200 text-[11px] font-semibold text-gray-600">
                      <div className="col-span-5">Item</div>
                      <div className="col-span-2">Qty</div>
                      <div className="col-span-2">Price</div>
                      <div className="col-span-2 text-right">Subtotal</div>
                      <div className="col-span-1"></div>
                    </div>
                    <div className="max-h-[138px] overflow-y-auto divide-y divide-gray-100">
                      {purchaseForm.items.map((item, idx) => {
                        const sub = round2((Number(item.quantity) || 0) * (Number(item.price) || 0))
                        return (
                          <div key={idx} className="grid grid-cols-12 gap-2 items-center px-2 py-1.5">
                            <div className="col-span-5">
                              {item.productId ? (
                                <div className="text-xs font-medium text-gray-900 truncate" title={item.name}>
                                  {item.name}
                                  <span className="ml-1.5 text-[10px] text-green-700 bg-green-50 px-1.5 py-0.5 rounded">
                                    Restock
                                  </span>
                                </div>
                              ) : (
                                <input
                                  type="text"
                                  className="input text-xs py-1"
                                  placeholder="Item name"
                                  value={item.name}
                                  onChange={(e) => handleUpdatePurchaseItem(idx, 'name', e.target.value)}
                                />
                              )}
                            </div>
                            <div className="col-span-2">
                              <input
                                type="number"
                                min="0.01"
                                step="any"
                                className="input text-xs py-1"
                                placeholder="Qty"
                                value={item.quantity}
                                onChange={(e) => handleUpdatePurchaseItem(idx, 'quantity', e.target.value)}
                              />
                            </div>
                            <div className="col-span-2">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                className="input text-xs py-1"
                                placeholder="Price"
                                value={item.price}
                                onChange={(e) => handleUpdatePurchaseItem(idx, 'price', e.target.value)}
                              />
                            </div>
                            <div className="col-span-2 text-right text-xs font-semibold text-gray-700">
                              {formatAmt(sub)}
                            </div>
                            <div className="col-span-1 text-right">
                              <button
                                type="button"
                                onClick={() => handleRemovePurchaseItem(idx)}
                                className="text-red-500 hover:text-red-700 p-1"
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

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label text-xs">Total Bill Amount (NPR) <span className="text-red-500">*</span></label>
                  <input
                    type="number"
                    step="0.01"
                    className="input"
                    value={purchaseForm.total}
                    onChange={(e) => setPurchaseForm((f) => ({ ...f, total: e.target.value }))}
                    placeholder="e.g. 5000.00"
                  />
                </div>
                <div>
                  <label className="label text-xs">Advance Paid Amount (NPR)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="input"
                    value={purchaseForm.paid}
                    onChange={(e) => setPurchaseForm((f) => ({ ...f, paid: e.target.value }))}
                    placeholder="0.00 if fully on credit"
                  />
                </div>
              </div>

              <div className="p-3 bg-gray-50 rounded-lg border border-gray-200 text-xs flex justify-between items-center">
                <span className="text-gray-500 font-medium">Remaining Due on Credit:</span>
                <span className={`font-bold ${newPurchaseDue > 0 ? 'text-red-600' : 'text-green-700'}`}>
                  NPR {formatAmt(newPurchaseDue)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="label text-xs">Note / Remarks</label>
                  <input
                    className="input"
                    value={purchaseForm.note}
                    onChange={(e) => setPurchaseForm((f) => ({ ...f, note: e.target.value }))}
                    placeholder="e.g. Monthly stock delivery..."
                  />
                </div>
                <div>
                  <label className="label text-xs">Date</label>
                  <input
                    type="date"
                    className="input"
                    value={purchaseForm.date}
                    onChange={(e) => setPurchaseForm((f) => ({ ...f, date: e.target.value }))}
                  />
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button onClick={handleSavePurchase} disabled={isSubmitting} className="btn-primary flex-1 disabled:opacity-50">
                  {isSubmitting ? 'Saving...' : 'Save Purchase Bill'}
                </button>
                <button onClick={() => setShowPurchaseModal(false)} className="btn-secondary flex-1">
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* RECORD PAYMENT TO VENDOR MODAL */}
        {showPaymentModal && selectedSupplierForPayment && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="bg-white rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">
                    {selectedPurchaseForPayment
                      ? `Pay Bill #${selectedPurchaseForPayment.id}`
                      : 'Record Vendor Payment'}
                  </h2>
                  <p className="text-xs text-gray-500">
                    Paying supplier: <strong>{selectedSupplierForPayment.name}</strong>
                  </p>
                </div>
                <button
                  onClick={() => {
                    setShowPaymentModal(false)
                    setSelectedPurchaseForPayment(null)
                  }}
                  className="text-gray-400 hover:text-gray-600"
                >
                  <FiX size={18} />
                </button>
              </div>

              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs flex justify-between items-center">
                <span className="text-red-800 font-medium">
                  {selectedPurchaseForPayment ? 'Bill Balance Due:' : 'Current Outstanding Due:'}
                </span>
                <span className="text-red-700 font-bold text-sm">
                  NPR {formatAmt(selectedPurchaseForPayment ? selectedPurchaseForPayment.due : selectedSupplierForPayment.totalDue)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label text-xs">Payment Amount (NPR) <span className="text-red-500">*</span></label>
                  <input
                    type="number"
                    className="input font-semibold text-gray-900"
                    value={paymentForm.amount}
                    onChange={(e) => setPaymentForm((f) => ({ ...f, amount: e.target.value }))}
                    placeholder="Amount to pay..."
                  />
                </div>
                <div>
                  <label className="label text-xs">Payment Method</label>
                  <select
                    className="input"
                    value={paymentForm.method}
                    onChange={(e) => setPaymentForm((f) => ({ ...f, method: e.target.value }))}
                  >
                    <option value="cash">Cash</option>
                    <option value="bank">Bank Transfer</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="label text-xs">Payment Remarks / Note</label>
                <input
                  className="input"
                  value={paymentForm.note}
                  onChange={(e) => setPaymentForm((f) => ({ ...f, note: e.target.value }))}
                  placeholder="e.g. Partial cash clearance / Cheque / eSewa"
                />
              </div>

              <div>
                <label className="label text-xs">Payment Date</label>
                <input
                  type="date"
                  className="input"
                  value={paymentForm.date}
                  onChange={(e) => setPaymentForm((f) => ({ ...f, date: e.target.value }))}
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button onClick={handleRecordVendorPayment} disabled={isSubmitting} className="btn-primary flex-1 disabled:opacity-50">
                  {isSubmitting ? 'Processing...' : 'Confirm Payment'}
                </button>
                <button
                  onClick={() => {
                    setShowPaymentModal(false)
                    setSelectedPurchaseForPayment(null)
                  }}
                  className="btn-secondary flex-1"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* DELETE PURCHASE BILL MODAL (WITH MANDATORY REMARK) */}
        {purchaseToDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="bg-white rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-lg font-bold text-red-600">Delete Purchase Bill #{purchaseToDelete.id}</h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Vendor: <strong>{purchaseToDelete.supplier?.name || 'Unknown'}</strong> · Bill Total:{' '}
                    <strong>NPR {formatAmt(purchaseToDelete.total)}</strong>
                  </p>
                </div>
                <button
                  onClick={() => {
                    setPurchaseToDelete(null)
                    setDeleteRemark('')
                  }}
                  className="text-gray-400 hover:text-gray-600"
                >
                  <FiX size={18} />
                </button>
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                This will void the bill, reverse any restocked outlet inventory, and keep your remark in the audit log.
              </div>

              <div>
                <label className="label text-xs">Deletion Remark <span className="text-red-500">*</span></label>
                <textarea
                  rows={3}
                  className="input text-xs"
                  value={deleteRemark}
                  onChange={(e) => setDeleteRemark(e.target.value)}
                  placeholder="e.g. Duplicate entry — accidentally clicked save twice"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  onClick={handleDeletePurchase}
                  disabled={isSubmitting || !deleteRemark.trim()}
                  className="bg-red-600 hover:bg-red-700 text-white font-semibold py-2 px-4 rounded-lg text-sm flex-1 disabled:opacity-50 transition-colors"
                >
                  {isSubmitting ? 'Deleting...' : 'Confirm Delete'}
                </button>
                <button
                  onClick={() => {
                    setPurchaseToDelete(null)
                    setDeleteRemark('')
                  }}
                  className="btn-secondary flex-1"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* VENDOR LEDGER MODAL */}
        {ledgerSupplier && (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4">
            <div className="bg-white rounded-xl w-full max-w-5xl max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between bg-gray-50">
                <div>
                  <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                    <FiBookOpen className="text-blue-600" /> {ledgerSupplier.name} — Vendor Ledger
                  </h2>
                  <p className="text-xs text-gray-500">
                    Chronological statement of bills, advance payments, and standalone settlements
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {(ledgerData?.summary.currentBalance ?? ledgerSupplier.totalDue) > 0 && (
                    <button
                      onClick={() =>
                        openPaymentModal(
                          ledgerSupplier,
                          ledgerData?.summary.currentBalance ?? ledgerSupplier.totalDue
                        )
                      }
                      className="btn-primary text-xs flex items-center gap-1.5"
                    >
                      <FiDollarSign size={13} /> Record Payment
                    </button>
                  )}
                  <button
                    onClick={() => setLedgerSupplier(null)}
                    className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg"
                  >
                    <FiX size={18} />
                  </button>
                </div>
              </div>

              <div className="p-6 overflow-y-auto space-y-4">
                {ledgerData && (
                  <div className="grid grid-cols-3 gap-3">
                    <div className="p-3 rounded-lg bg-blue-50 border border-blue-100">
                      <p className="text-[11px] font-medium text-blue-700 uppercase">Total Billed</p>
                      <p className="text-lg font-bold text-gray-900">
                        NPR {formatAmt(ledgerData.summary.totalPurchased)}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-green-50 border border-green-100">
                      <p className="text-[11px] font-medium text-green-700 uppercase">Total Paid</p>
                      <p className="text-lg font-bold text-green-700">
                        NPR {formatAmt(ledgerData.summary.totalPaid)}
                      </p>
                    </div>
                    <div
                      className={`p-3 rounded-lg border ${
                        ledgerData.summary.currentBalance > 0
                          ? 'bg-red-50 border-red-200'
                          : 'bg-gray-50 border-gray-200'
                      }`}
                    >
                      <p className="text-[11px] font-medium text-gray-600 uppercase">Current Balance</p>
                      <p
                        className={`text-lg font-bold ${
                          ledgerData.summary.currentBalance > 0 ? 'text-red-600' : 'text-green-700'
                        }`}
                      >
                        NPR {formatAmt(ledgerData.summary.currentBalance)}
                      </p>
                    </div>
                  </div>
                )}

                {ledgerLoading ? (
                  <TableSkeleton rows={5} />
                ) : (
                  <div className="overflow-x-auto border border-gray-200 rounded-lg">
                    <table className="w-full text-sm">
                      <thead className="bg-gray-50">
                        <tr>
                          <th className="text-left px-3 py-3 text-gray-600 font-medium whitespace-nowrap">Date</th>
                          <th className="text-left px-3 py-3 text-gray-600 font-medium whitespace-nowrap">Outlet</th>
                          <th className="text-left px-3 py-3 text-gray-600 font-medium">Description</th>
                          <th className="text-right px-3 py-3 text-gray-600 font-medium whitespace-nowrap">Bill Amount</th>
                          <th className="text-right px-3 py-3 text-gray-600 font-medium whitespace-nowrap">Paid Amount</th>
                          <th className="text-right px-3 py-3 text-gray-600 font-medium whitespace-nowrap">Balance</th>
                          <th className="text-center px-3 py-3 text-gray-600 font-medium whitespace-nowrap">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {(ledgerData?.entries ?? [])
                          .slice((ledgerPage - 1) * 10, ledgerPage * 10)
                          .map((entry) => {
                          const billDue = entry.due ?? 0
                          const ledgerPurchase: Purchase | null =
                            entry.type === 'PURCHASE'
                              ? {
                                  id: entry.referenceId,
                                  outletId: entry.outletId,
                                  supplierId: ledgerSupplier.id,
                                  supplier: {
                                    id: ledgerSupplier.id,
                                    name: ledgerSupplier.name,
                                    phone: ledgerSupplier.phone,
                                  },
                                  total: entry.billAmount,
                                  advancePaid: entry.advancePaid ?? entry.paidAmount,
                                  paid: entry.paid ?? entry.paidAmount,
                                  due: billDue,
                                  createdAt: entry.date,
                                }
                              : null

                          return (
                            <tr
                              key={entry.id}
                              className={entry.type === 'PAYMENT' ? 'bg-green-50/30' : 'hover:bg-gray-50'}
                            >
                              <td className="px-3 py-2.5 text-xs text-gray-600 whitespace-nowrap">
                                {new Date(entry.date).toLocaleDateString('en-NP', {
                                  month: 'short',
                                  day: 'numeric',
                                  year: 'numeric',
                                })}
                              </td>
                              <td className="px-3 py-2.5 text-xs font-medium text-gray-700 whitespace-nowrap">
                                {entry.outletName}
                              </td>
                              <td className="px-3 py-2.5 text-xs text-gray-700">
                                {entry.description}
                                {entry.recordedBy && (
                                  <span className="text-gray-400 ml-1">({entry.recordedBy})</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right font-medium text-gray-900 whitespace-nowrap">
                                {entry.billAmount > 0 ? `NPR ${formatAmt(entry.billAmount)}` : '-'}
                              </td>
                              <td className="px-3 py-2.5 text-right font-medium text-green-700 whitespace-nowrap">
                                {entry.paidAmount > 0 ? `NPR ${formatAmt(entry.paidAmount)}` : '-'}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-right font-bold whitespace-nowrap ${
                                  entry.runningBalance > 0 ? 'text-red-600' : 'text-green-700'
                                }`}
                              >
                                NPR {formatAmt(entry.runningBalance)}
                              </td>
                              <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                {ledgerPurchase ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    {billDue > 0 && can('expenses', 'edit') ? (
                                      <button
                                        onClick={() => openBillPaymentModal(ledgerPurchase)}
                                        title={`Pay / Update Bill #${ledgerPurchase.id} (Due: NPR ${formatAmt(billDue)})`}
                                        aria-label={`Pay Bill #${ledgerPurchase.id}`}
                                        className="w-7 h-7 flex items-center justify-center bg-blue-50 hover:bg-blue-100 text-blue-600 rounded-lg transition-colors"
                                      >
                                        <FiEdit2 size={13} />
                                      </button>
                                    ) : (
                                      <span
                                        title="Paid"
                                        className="w-7 h-7 flex items-center justify-center text-green-600 bg-green-50 rounded-lg"
                                      >
                                        <FiCheckCircle size={13} />
                                      </span>
                                    )}
                                    {(can('expenses', 'delete') || can('expenses', 'edit')) && (
                                      <button
                                        onClick={() => {
                                          setPurchaseToDelete(ledgerPurchase)
                                          setDeleteRemark('')
                                        }}
                                        title={`Delete Bill #${ledgerPurchase.id}`}
                                        aria-label={`Delete Bill #${ledgerPurchase.id}`}
                                        className="w-7 h-7 flex items-center justify-center bg-red-50 hover:bg-red-100 text-red-600 rounded-lg transition-colors"
                                      >
                                        <FiTrash2 size={13} />
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-gray-300 text-xs">-</span>
                                )}
                              </td>
                            </tr>
                          )
                        })}

                        {(ledgerData?.entries ?? []).length === 0 && (
                          <tr>
                            <td colSpan={7} className="text-center py-8 text-gray-400 text-xs">
                              No transactions recorded for this vendor yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
                {!ledgerLoading && (
                  <Pagination
                    page={ledgerPage}
                    pageSize={10}
                    total={(ledgerData?.entries ?? []).length}
                    onPageChange={setLedgerPage}
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </>
    </Layout>
  )
}
