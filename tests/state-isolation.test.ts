import { test } from 'vitest'
import assert from 'node:assert/strict'
import { usePosStore, type PosCartItem } from '../lib/stores/posStore'
import { resetClientCaches } from '../lib/AuthContext'

const sampleItem: PosCartItem = {
  id: 42,
  name: 'Butter Croissant',
  price: 180,
  stock: 15,
  unit: 'pcs',
  quantity: 2,
  subtotal: 360,
}

function seedDirtyPosState() {
  const store = usePosStore.getState()
  store.setCart([sampleItem])
  store.setDiscount(50)
  store.setPaymentMethod('card')
  store.setCustomerPhone('9800000001')
  store.setCustomerName('Alice')
}

test('usePosStore resetCheckout and resetAll clear all fields including paymentMethod back to cash', () => {
  seedDirtyPosState()

  let state = usePosStore.getState()
  assert.equal(state.cart.length, 1)
  assert.equal(state.discount, 50)
  assert.equal(state.paymentMethod, 'card')
  assert.equal(state.customerPhone, '9800000001')
  assert.equal(state.customerName, 'Alice')

  state.resetCheckout()
  state = usePosStore.getState()
  assert.deepEqual(state.cart, [])
  assert.equal(state.discount, 0)
  assert.equal(state.paymentMethod, 'cash')
  assert.equal(state.customerPhone, '')
  assert.equal(state.customerName, '')

  seedDirtyPosState()
  usePosStore.getState().resetAll()
  state = usePosStore.getState()
  assert.deepEqual(state.cart, [])
  assert.equal(state.discount, 0)
  assert.equal(state.paymentMethod, 'cash')
  assert.equal(state.customerPhone, '')
  assert.equal(state.customerName, '')
})

test('resetClientCaches(queryClient, "auth") resets POS store and calls queryClient.clear()', () => {
  seedDirtyPosState()

  const calls: string[] = []
  const mockQueryClient = {
    clear: () => {
      calls.push('clear')
    },
    removeQueries: () => {
      calls.push('removeQueries')
    },
    invalidateQueries: async () => {
      calls.push('invalidateQueries')
    },
  }

  resetClientCaches(mockQueryClient, 'auth')

  const state = usePosStore.getState()
  assert.deepEqual(state.cart, [])
  assert.equal(state.paymentMethod, 'cash')
  assert.equal(state.customerPhone, '')
  assert.deepEqual(calls, ['clear'])
})

test('resetClientCaches(queryClient, "outlet") resets POS store, removes inactive queries, and invalidates active queries without clear()', () => {
  seedDirtyPosState()

  const calls: Array<{ method: string; arg?: unknown }> = []
  const mockQueryClient = {
    clear: () => {
      calls.push({ method: 'clear' })
    },
    removeQueries: (filters?: unknown) => {
      calls.push({ method: 'removeQueries', arg: filters })
    },
    invalidateQueries: async () => {
      calls.push({ method: 'invalidateQueries' })
    },
  }

  resetClientCaches(mockQueryClient, 'outlet')

  const state = usePosStore.getState()
  assert.deepEqual(state.cart, [])
  assert.equal(state.discount, 0)
  assert.equal(state.paymentMethod, 'cash')
  assert.deepEqual(calls, [
    { method: 'removeQueries', arg: { type: 'inactive' } },
    { method: 'invalidateQueries' },
  ])
})
