import { test } from 'vitest'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime'
import type { NextRouter } from 'next/router'
import {
  AuthContext,
  AuthContextType,
  AuthUser,
  Outlet,
  resolveSelectedOutlet,
} from '../lib/AuthContext'
import { FULL_PERMISSIONS } from '../lib/permissions'
import { AppShellGate } from '../components/AppShellGate'
import Layout from '../components/Layout'

const sampleOutlet: Outlet = {
  id: 2,
  name: 'Dybala Cafe',
  code: 'CAF',
  typeId: 2,
  posEnabled: false,
  hasTables: true,
  usesRecipes: true,
  active: true,
  type: { id: 2, name: 'Cafe', code: 'CAFE' },
  terminals: [{ id: 10, name: 'Counter 1', active: true }],
}

const sampleUser: AuthUser = {
  userId: 1,
  name: 'Admin User',
  email: 'admin@dybala.com',
  role: 'SUPER_ADMIN',
  permissions: FULL_PERMISSIONS,
}

function makeMockRouter(pathname = '/dashboard'): NextRouter {
  return {
    basePath: '',
    pathname,
    route: pathname,
    asPath: pathname,
    query: {},
    push: async () => true,
    replace: async () => true,
    reload: () => {},
    back: () => {},
    forward: () => {},
    prefetch: async () => {},
    beforePopState: () => {},
    events: { on: () => {}, off: () => {}, emit: () => {} },
    isFallback: false,
    isLocaleDomain: false,
    isReady: true,
    isPreview: false,
  }
}

function makeAuthValue(overrides: Partial<AuthContextType> = {}): AuthContextType {
  return {
    user: null,
    token: null,
    outlets: [],
    selectedOutlet: null,
    setSelectedOutlet: () => {},
    refreshOutlets: async () => {},
    login: async () => {},
    logout: () => {},
    loading: false,
    sidebarCollapsed: false,
    toggleSidebarCollapsed: () => {},
    can: () => false,
    ...overrides,
  }
}

function renderWithContexts(
  node: React.ReactElement,
  authOverrides: Partial<AuthContextType> = {},
  pathname = '/dashboard'
) {
  return renderToStaticMarkup(
    React.createElement(
      RouterContext.Provider,
      { value: makeMockRouter(pathname) },
      React.createElement(
        AuthContext.Provider,
        { value: makeAuthValue(authOverrides) },
        node
      )
    )
  )
}

function ProtectedPageStub() {
  return React.createElement('div', { 'data-testid': 'protected-ui' }, 'SECRET_DASHBOARD_UI')
}

function LoginPageStub() {
  return React.createElement('div', { 'data-testid': 'login-ui' }, 'LOGIN_FORM_UI')
}

test('resolveSelectedOutlet picks saved outlet when present and falls back to first outlet', () => {
  const outlets: Outlet[] = [
    { ...sampleOutlet, id: 1, name: 'Main Bakery', code: 'BAK' },
    sampleOutlet,
  ]

  assert.equal(resolveSelectedOutlet(outlets, '2')?.id, 2)
  assert.equal(resolveSelectedOutlet(outlets, '999')?.id, 1)
  assert.equal(resolveSelectedOutlet(outlets, null)?.id, 1)
  assert.equal(resolveSelectedOutlet([], '1'), null)
})

test('AppShellGate renders AppShellSkeleton and hides protected UI while auth/config are loading', () => {
  const html = renderWithContexts(
    React.createElement(AppShellGate, {
      Component: ProtectedPageStub,
      pageProps: {},
    }),
    { loading: true, sidebarCollapsed: true },
    '/dashboard'
  )

  assert.match(html, /aria-label="Loading application"/)
  assert.match(html, /\bw-20\b/) // respects persisted collapsed sidebar setting in skeleton
  assert.doesNotMatch(html, /SECRET_DASHBOARD_UI/)
})

test('AppShellGate keeps showing AppShellSkeleton when unauthenticated on protected routes', () => {
  const html = renderWithContexts(
    React.createElement(AppShellGate, {
      Component: ProtectedPageStub,
      pageProps: {},
    }),
    { loading: false, user: null, token: null },
    '/pos'
  )

  assert.match(html, /aria-label="Loading application"/)
  assert.doesNotMatch(html, /SECRET_DASHBOARD_UI/)
})

test('AppShellGate renders full Layout and page UI once auth and outlet config are loaded', () => {
  const html = renderWithContexts(
    React.createElement(AppShellGate, {
      Component: ProtectedPageStub,
      pageProps: {},
    }),
    {
      loading: false,
      user: sampleUser,
      token: 'valid-jwt-token',
      outlets: [sampleOutlet],
      selectedOutlet: sampleOutlet,
      can: () => true,
    },
    '/dashboard'
  )

  assert.match(html, /SECRET_DASHBOARD_UI/)
  assert.match(html, /Hi, Admin User/)
  assert.match(html, /Dybala Cafe/)
  assert.match(html, /Cafe &amp; Bakery Suite/)
  assert.doesNotMatch(html, /aria-label="Loading application"/)
})

test('AppShellGate renders AuthCardSkeleton on /login while loading or already authenticated, and Login UI when logged out', () => {
  const loadingHtml = renderWithContexts(
    React.createElement(AppShellGate, {
      Component: LoginPageStub,
      pageProps: {},
    }),
    { loading: true },
    '/login'
  )
  assert.match(loadingHtml, /aria-label="Checking authentication"/)
  assert.doesNotMatch(loadingHtml, /LOGIN_FORM_UI/)

  const authedHtml = renderWithContexts(
    React.createElement(AppShellGate, {
      Component: LoginPageStub,
      pageProps: {},
    }),
    { loading: false, user: sampleUser, token: 'valid-jwt-token' },
    '/login'
  )
  assert.match(authedHtml, /aria-label="Checking authentication"/)
  assert.doesNotMatch(authedHtml, /LOGIN_FORM_UI/)

  const loggedOutHtml = renderWithContexts(
    React.createElement(AppShellGate, {
      Component: LoginPageStub,
      pageProps: {},
    }),
    { loading: false, user: null, token: null },
    '/login'
  )
  assert.match(loggedOutHtml, /LOGIN_FORM_UI/)
})

test('Layout renders AppShellSkeleton directly if auth is still loading or user is missing', () => {
  const html = renderWithContexts(
    React.createElement(Layout, null, React.createElement(ProtectedPageStub)),
    { loading: true, user: null },
    '/dashboard'
  )

  assert.match(html, /aria-label="Loading application"/)
  assert.doesNotMatch(html, /SECRET_DASHBOARD_UI/)
})
