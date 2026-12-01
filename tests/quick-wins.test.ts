import { test } from 'vitest'
import assert from 'node:assert/strict'
import { escapeHtml } from '../lib/printReceipt'
import { isPrismaError, handleApiError, handleMutationError } from '../lib/apiError'

function makeMockRes() {
  const res = {
    statusCode: 0,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code
      return this
    },
    json(payload: unknown) {
      this.body = payload
      return this
    },
  }
  return res
}

test('escapeHtml neutralizes HTML tags, quotes, and special characters', () => {
  assert.equal(escapeHtml('<script>alert("xss")</script>'), '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;')
  assert.equal(escapeHtml("O'Reilly & Co"), 'O&#39;Reilly &amp; Co')
  assert.equal(escapeHtml(null), '')
  assert.equal(escapeHtml(undefined), '')
  assert.equal(escapeHtml(42), '42')
})

test('isPrismaError detects Prisma client and P-code errors', () => {
  const prismaKnown = Object.assign(new Error('Unique constraint failed on the constraint: `User_email_key`'), {
    name: 'PrismaClientKnownRequestError',
    code: 'P2002',
  })
  const prismaValidation = Object.assign(new Error('Invalid `prisma.user.findUnique()` invocation'), {
    name: 'PrismaClientValidationError',
  })
  const domainError = new Error('Insufficient stock for Milk')

  assert.equal(isPrismaError(prismaKnown), true)
  assert.equal(isPrismaError(prismaValidation), true)
  assert.equal(isPrismaError(domainError), false)
  assert.equal(isPrismaError(null), false)
})

test('handleApiError hides raw 500 and Prisma messages from clients while preserving 403', () => {
  const origError = console.error
  console.error = () => {}
  try {
    const res1 = makeMockRes()
    handleApiError(res1 as any, new Error('ECONNREFUSED 127.0.0.1:3306'), '/api/test')
    assert.equal(res1.statusCode, 500)
    assert.deepEqual(res1.body, { error: 'Internal server error' })

    const res2 = makeMockRes()
    handleApiError(res2 as any, new Error('Forbidden: You are not assigned to this outlet'), '/api/test')
    assert.equal(res2.statusCode, 403)
    assert.deepEqual(res2.body, { error: 'Forbidden: You are not assigned to this outlet' })
  } finally {
    console.error = origError
  }
})

test('handleMutationError hides Prisma errors behind 500 while surfacing domain 400/409 errors', () => {
  const origError = console.error
  console.error = () => {}
  try {
    const prismaErr = Object.assign(new Error('Foreign key constraint failed on field: `outletId`'), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2003',
    })
    const resPrisma = makeMockRes()
    handleMutationError(resPrisma as any, prismaErr, '/api/orders', 'Order failed')
    assert.equal(resPrisma.statusCode, 500)
    assert.deepEqual(resPrisma.body, { error: 'Internal server error' })

    const resDomain = makeMockRes()
    handleMutationError(resDomain as any, new Error('Insufficient credit limit'), '/api/orders', 'Order failed')
    assert.equal(resDomain.statusCode, 400)
    assert.deepEqual(resDomain.body, { error: 'Insufficient credit limit' })

    const resConflict = makeMockRes()
    handleMutationError(
      resConflict as any,
      new Error('Session is already closed'),
      '/api/table-sessions/[id]',
      'Checkout failed',
      ['already closed']
    )
    assert.equal(resConflict.statusCode, 409)
    assert.deepEqual(resConflict.body, { error: 'Session is already closed' })
  } finally {
    console.error = origError
  }
})
