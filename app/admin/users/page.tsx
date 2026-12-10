'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import { ArrowLeft, Users, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { UserTable, type FilterType, type SortField, type SortOrder } from '@/components/admin/user-table'
import { UserDetailModal } from '@/components/admin/user-detail-modal'
import { getUsers } from '@/lib/admin/actions'

const PAGE_SIZE = 50

type Query = {
  search: string
  filter: FilterType
  sort: SortField
  order: SortOrder
  page: number
}

export default function UsersPage() {
  const [users, setUsers] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadedOnce, setLoadedOnce] = useState(false)
  const [selectedUser, setSelectedUser] = useState<any>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)

  // O texto digitado só vira busca depois de uma pausa, para não consultar a cada tecla
  const [searchInput, setSearchInput] = useState('')
  const [query, setQuery] = useState<Query>({
    search: '',
    filter: 'all',
    sort: 'date',
    order: 'desc',
    page: 1,
  })

  // Ignora respostas antigas quando a busca muda antes da anterior voltar
  const requestId = useRef(0)

  useEffect(() => {
    const timer = setTimeout(() => {
      const search = searchInput.trim()
      setQuery(q => (q.search === search ? q : { ...q, search, page: 1 }))
    }, 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const loadUsers = useCallback(async () => {
    const id = ++requestId.current
    setLoading(true)
    try {
      const data = await getUsers({ ...query, pageSize: PAGE_SIZE })
      if (id !== requestId.current) return
      setUsers(data.users)
      setTotal(data.total)
    } catch (error) {
      console.error('Failed to load users:', error)
    } finally {
      if (id === requestId.current) {
        setLoading(false)
        setLoadedOnce(true)
      }
    }
  }, [query])

  useEffect(() => {
    loadUsers()
  }, [loadUsers])

  const handleOpenModal = (user: any) => {
    setSelectedUser(user)
    setIsModalOpen(true)
  }

  const handleCloseModal = () => {
    setIsModalOpen(false)
    setSelectedUser(null)
    loadUsers() // Reload to get updated credits
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 w-full flex-1">
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-4">
            <Link href="/admin">
              <Button variant="ghost" size="icon">
                <ArrowLeft className="h-5 w-5" />
              </Button>
            </Link>
            <div className="flex items-center gap-3">
              <Users className="h-8 w-8 text-blue-500" />
              <div>
                <h1 className="text-2xl font-bold">Gestão de Usuários</h1>
                <p className="text-muted-foreground">Visualize e gerencie os usuários da plataforma.</p>
              </div>
            </div>
          </div>

          <Button onClick={loadUsers} variant="outline" disabled={loading}>
             {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
             Atualizar Lista
          </Button>
        </div>

        {!loadedOnce ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        ) : (
          <UserTable
            users={users}
            total={total}
            loading={loading}
            search={searchInput}
            onSearchChange={setSearchInput}
            filterType={query.filter}
            onFilterChange={filter => setQuery(q => ({ ...q, filter, page: 1 }))}
            sortField={query.sort}
            sortOrder={query.order}
            onSortChange={(sort, order) => setQuery(q => ({ ...q, sort, order, page: 1 }))}
            page={query.page}
            pageSize={PAGE_SIZE}
            onPageChange={page => setQuery(q => ({ ...q, page }))}
            onViewDetails={handleOpenModal}
          />
        )}

        <UserDetailModal
          user={selectedUser}
          isOpen={isModalOpen}
          onClose={handleCloseModal}
        />
      </main>
    </div>
  )
}
