import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Layout from '@/components/Layout'
import { useAuth, apiFetch } from '@/lib/AuthContext'
import { TableSkeleton } from '@/components/Skeleton'
import Pagination from '@/components/Pagination'
import toast from 'react-hot-toast'
import { FiPlus, FiTrash2 } from 'react-icons/fi'

interface Expense {
  id: number
  category: string
  amount: number
  description?: string
  date: string
  createdAt: string
}

const EXPENSE_CATEGORIES = [
  'Rent', 'Utilities', 'Salaries', 'Supplies',
  'Equipment', 'Marketing', 'Transport', 'Miscellaneous'
]

export default function ExpensesPage() {
  const { token, can, selectedOutlet } = useAuth()
  const queryClient = useQueryClient()

  const [showModal, setShowModal] = useState(false)
  const [form, setForm] = useState({
    category: 'Rent',
    amount: '',
    description: '',
    date: new Date().toISOString().slice(0, 10),
  })
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 7) + '-01')
  const [endDate, setEndDate] = useState(new Date().toISOString().slice(0, 10))
  const [expensePage, setExpensePage] = useState(1)

  const { data: expensesData, isLoading: expensesLoading } = useQuery<{ expenses: Expense[]; total: number }>({
    queryKey: ['expenses', selectedOutlet?.id, startDate, endDate],
    queryFn: () =>
      apiFetch(
        `/api/expenses?startDate=${startDate}&endDate=${endDate}T23:59:59`,
        {},
        token!
      ) as Promise<{ expenses: Expense[]; total: number }>,
    enabled: !!token,
  })

  const expenses = expensesData?.expenses ?? []
  const total = expensesData?.total ?? 0
  const fetchExpenses = () => queryClient.invalidateQueries({ queryKey: ['expenses', selectedOutlet?.id] })

  const handleSaveExpense = async () => {
    if (!form.amount) {
      toast.error('Amount required')
      return
    }
    try {
      await apiFetch('/api/expenses', { method: 'POST', body: JSON.stringify(form) }, token)
      toast.success('Expense added')
      setShowModal(false)
      setForm({
        category: 'Rent',
        amount: '',
        description: '',
        date: new Date().toISOString().slice(0, 10),
      })
      fetchExpenses()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed')
    }
  }

  const handleDeleteExpense = async (id: number) => {
    if (!confirm('Delete this expense?')) return
    try {
      await apiFetch(`/api/expenses?id=${id}`, { method: 'DELETE' }, token)
      toast.success('Deleted')
      fetchExpenses()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed')
    }
  }

  const byCategory: Record<string, number> = {}
  expenses.forEach((e) => {
    byCategory[e.category] = (byCategory[e.category] || 0) + e.amount
  })

  return (
    <Layout>
      <>
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">Operating Expenses</h1>
              <p className="text-xs text-gray-500 mt-0.5">
                Track daily operating expenses across categories
              </p>
            </div>
            {can('expenses', 'edit') && (
              <button onClick={() => setShowModal(true)} className="btn-primary flex items-center gap-2 w-fit">
                <FiPlus /> Add Operating Expense
              </button>
            )}
          </div>

          {/* Date filter & Total */}
          <div className="card flex flex-wrap gap-4 items-end">
            <div>
              <label className="label text-xs">From</label>
              <input
                type="date"
                className="input"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value)
                  setExpensePage(1)
                }}
              />
            </div>
            <div>
              <label className="label text-xs">To</label>
              <input
                type="date"
                className="input"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value)
                  setExpensePage(1)
                }}
              />
            </div>
            <div className="flex-1">
              <p className="text-sm text-gray-500">Total Operating Expenses</p>
              <p className="text-2xl font-bold text-red-600">NPR {total.toLocaleString()}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Category Summary */}
            <div className="card">
              <h2 className="text-lg font-semibold mb-4">By Category</h2>
              <div className="space-y-2">
                {Object.entries(byCategory)
                  .sort(([, a], [, b]) => b - a)
                  .map(([cat, amt]) => (
                    <div
                      key={cat}
                      className="flex justify-between items-center py-1.5 border-b border-gray-100 last:border-0"
                    >
                      <span className="text-sm text-gray-700">{cat}</span>
                      <span className="text-sm font-semibold text-red-600">
                        NPR {amt.toLocaleString()}
                      </span>
                    </div>
                  ))}
                {Object.keys(byCategory).length === 0 && (
                  <p className="text-gray-400 text-sm">No expenses in this period</p>
                )}
              </div>
            </div>

            {/* Expenses List */}
            <div className="card lg:col-span-2">
              <h2 className="text-lg font-semibold mb-4">Expense Log</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="text-left px-3 py-2 text-gray-600">Date</th>
                      <th className="text-left px-3 py-2 text-gray-600">Category</th>
                      <th className="text-left px-3 py-2 text-gray-600">Description</th>
                      <th className="text-right px-3 py-2 text-gray-600">Amount</th>
                      <th className="px-3 py-2"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenses.slice((expensePage - 1) * 15, expensePage * 15).map((e) => (
                      <tr key={e.id} className="border-t border-gray-100 hover:bg-gray-50">
                        <td className="px-3 py-2 text-gray-500">
                          {new Date(e.date).toLocaleDateString('en-NP', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </td>
                        <td className="px-3 py-2">
                          <span className="bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full text-xs">
                            {e.category}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-gray-600">{e.description || '-'}</td>
                        <td className="px-3 py-2 text-right font-semibold text-red-600">
                          NPR {e.amount.toLocaleString()}
                        </td>
                        <td className="px-3 py-2">
                          {can('expenses', 'delete') && (
                            <button
                              onClick={() => handleDeleteExpense(e.id)}
                              className="text-red-400 hover:text-red-600"
                            >
                              <FiTrash2 size={14} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {expensesLoading ? (
                      <tr><td colSpan={5} className="p-4"><TableSkeleton rows={5} /></td></tr>
                    ) : expenses.length === 0 && (
                      <tr>
                        <td colSpan={5} className="text-center py-8 text-gray-400">
                          No expenses in this period
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={expensePage}
                pageSize={15}
                total={expenses.length}
                onPageChange={setExpensePage}
              />
            </div>
          </div>
        </div>

        {/* ADD OPERATING EXPENSE MODAL */}
        {showModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="bg-white rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
              <h2 className="text-lg font-bold text-gray-900">Add Operating Expense</h2>
              <div>
                <label className="label text-xs">Category</label>
                <select
                  className="input"
                  value={form.category}
                  onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                >
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label text-xs">Amount (NPR) <span className="text-red-500">*</span></label>
                <input
                  type="number"
                  className="input"
                  value={form.amount}
                  onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                  placeholder="e.g. 2500"
                />
              </div>
              <div>
                <label className="label text-xs">Description</label>
                <input
                  className="input"
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="e.g. Electricity bill / cleaning supplies..."
                />
              </div>
              <div>
                <label className="label text-xs">Date</label>
                <input
                  type="date"
                  className="input"
                  value={form.date}
                  onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button onClick={handleSaveExpense} className="btn-primary flex-1">
                  Save Expense
                </button>
                <button onClick={() => setShowModal(false)} className="btn-secondary flex-1">
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    </Layout>
  )
}
