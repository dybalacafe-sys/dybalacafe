export function CardGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="bg-white border border-gray-200 rounded-xl p-3 space-y-2 animate-pulse">
          <div className="h-4 bg-gray-200 rounded w-3/4" />
          <div className="h-3 bg-gray-100 rounded w-1/2" />
          <div className="h-5 bg-gray-200 rounded w-1/3 mt-2" />
        </div>
      ))}
    </div>
  )
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-3 py-2 animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center justify-between gap-4 py-2 border-b border-gray-100">
          <div className="h-4 bg-gray-200 rounded w-1/3" />
          <div className="h-4 bg-gray-100 rounded w-1/4" />
          <div className="h-4 bg-gray-200 rounded w-1/6" />
        </div>
      ))}
    </div>
  )
}

export function AppShellSkeleton({ sidebarCollapsed = false }: { sidebarCollapsed?: boolean }) {
  return (
    <div className="flex h-screen bg-gray-50" aria-busy="true" aria-label="Loading application">
      {/* Sidebar skeleton */}
      <aside
        className={`hidden lg:flex ${sidebarCollapsed ? 'w-20' : 'w-64'} bg-gray-900 text-white flex-col justify-between shrink-0`}
      >
        <div>
          <div className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'justify-between'} p-4 border-b border-gray-700`}>
            {!sidebarCollapsed && (
              <div className="space-y-1.5 animate-pulse">
                <div className="h-5 w-28 bg-gray-700 rounded" />
                <div className="h-3 w-36 bg-gray-800 rounded" />
              </div>
            )}
            <div className="h-7 w-7 bg-gray-800 rounded-lg animate-pulse" />
          </div>

          <div className="p-4 space-y-2 animate-pulse">
            {Array.from({ length: 7 }).map((_, i) => (
              <div
                key={i}
                className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'gap-3'} px-3 py-2.5 rounded-lg`}
              >
                <div className="h-5 w-5 bg-gray-800 rounded shrink-0" />
                {!sidebarCollapsed && <div className="h-4 bg-gray-800 rounded w-32" />}
              </div>
            ))}
          </div>
        </div>

        <div className="p-4 border-t border-gray-700 animate-pulse">
          <div className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'gap-3'} mb-3`}>
            <div className="w-8 h-8 bg-gray-800 rounded-full shrink-0" />
            {!sidebarCollapsed && (
              <div className="space-y-1.5 flex-1">
                <div className="h-3.5 bg-gray-700 rounded w-24" />
                <div className="h-3 bg-gray-800 rounded w-16" />
              </div>
            )}
          </div>
          <div className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'gap-2'}`}>
            <div className="h-4 w-4 bg-gray-800 rounded" />
            {!sidebarCollapsed && <div className="h-3.5 bg-gray-800 rounded w-16" />}
          </div>
        </div>
      </aside>

      {/* Main area skeleton */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <header className="bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between animate-pulse">
          <div className="flex items-center gap-3">
            <div className="lg:hidden h-6 w-6 bg-gray-200 rounded" />
            <div className="hidden sm:block h-4 w-28 bg-gray-200 rounded" />
          </div>
          <div className="flex items-center gap-3">
            <div className="h-8 w-36 bg-gray-100 rounded-lg" />
            <div className="h-7 w-32 bg-blue-50 border border-blue-100 rounded-full" />
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="space-y-2 animate-pulse">
            <div className="h-7 w-48 bg-gray-200 rounded" />
            <div className="h-4 w-64 bg-gray-100 rounded" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 animate-pulse">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="bg-white rounded-xl border border-gray-200 p-6 flex items-center gap-4">
                <div className="w-12 h-12 rounded-xl bg-gray-200 shrink-0" />
                <div className="space-y-2 flex-1">
                  <div className="h-3 bg-gray-100 rounded w-20" />
                  <div className="h-6 bg-gray-200 rounded w-24" />
                </div>
              </div>
            ))}
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <TableSkeleton rows={6} />
          </div>
        </main>
      </div>
    </div>
  )
}

export function AuthCardSkeleton() {
  return (
    <div
      className="min-h-screen bg-gradient-to-br from-blue-900 to-blue-700 flex items-center justify-center p-4"
      aria-busy="true"
      aria-label="Checking authentication"
    >
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-8 space-y-6 animate-pulse">
        <div className="flex flex-col items-center space-y-3">
          <div className="w-16 h-16 bg-blue-100 rounded-2xl" />
          <div className="h-6 w-36 bg-gray-200 rounded" />
          <div className="h-4 w-48 bg-gray-100 rounded" />
        </div>
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="h-4 w-24 bg-gray-200 rounded" />
            <div className="h-10 w-full bg-gray-100 rounded-lg" />
          </div>
          <div className="space-y-2">
            <div className="h-4 w-20 bg-gray-200 rounded" />
            <div className="h-10 w-full bg-gray-100 rounded-lg" />
          </div>
          <div className="h-12 w-full bg-blue-200 rounded-lg mt-2" />
        </div>
      </div>
    </div>
  )
}

export function DashboardSkeleton() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading dashboard">
      <div className="space-y-2">
        <div className="h-7 w-48 bg-gray-200 rounded" />
        <div className="h-4 w-64 bg-gray-100 rounded" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="bg-white rounded-xl border border-gray-200 p-6 flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-gray-200 shrink-0" />
            <div className="space-y-2 flex-1">
              <div className="h-3.5 bg-gray-200 rounded w-24" />
              <div className="h-6 bg-gray-300 rounded w-20" />
              <div className="h-3 bg-gray-100 rounded w-28" />
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="bg-white rounded-xl border border-gray-200 p-6 space-y-4">
            <div className="h-5 bg-gray-200 rounded w-40" />
            <TableSkeleton rows={5} />
          </div>
        ))}
      </div>
    </div>
  )
}
