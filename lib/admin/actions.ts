'use server'

import { createAdminClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/auth/admin-check'
import { revalidatePath } from 'next/cache'

export type UsersQuery = {
  search?: string
  filter?: 'all' | 'has_credits' | 'no_credits'
  sort?: 'date' | 'name' | 'credits'
  order?: 'asc' | 'desc'
  page?: number
  pageSize?: number
}

type AdminListUsersRow = {
  id: string
  email: string
  full_name: string
  created_at: string
  last_sign_in_at: string | null
  balance: number
  bonus_balance: number
  total_messages: number
  total_count: number
}

// Busca, filtro, ordenação e paginação rodam no banco (função admin_list_users),
// sobre todas as contas. Antes vinham só as 100 primeiras do auth e a busca
// filtrava essas 100 no navegador.
export async function getUsers(query: UsersQuery = {}) {
  await requireAdmin()
  const supabase = createAdminClient()

  const filter = query.filter === 'has_credits' || query.filter === 'no_credits' ? query.filter : 'all'
  const sort = query.sort === 'name' || query.sort === 'credits' ? query.sort : 'date'
  const order = query.order === 'asc' ? 'asc' : 'desc'
  const pageSize = Math.min(Math.max(Math.floor(query.pageSize || 50), 1), 100)
  const page = Math.max(Math.floor(query.page || 1), 1)

  const { data, error } = await supabase.rpc('admin_list_users', {
    p_search: query.search?.trim() || null,
    p_filter: filter,
    p_sort: sort,
    p_order: order,
    p_limit: pageSize,
    p_offset: (page - 1) * pageSize,
  })

  if (error) {
    console.error('[getUsers] admin_list_users error:', error)
    throw new Error('Falha ao buscar usuários')
  }

  const rows = (data ?? []) as AdminListUsersRow[]

  return {
    total: rows.length > 0 ? Number(rows[0].total_count) : 0,
    users: rows.map(row => ({
      id: row.id,
      email: row.email,
      full_name: row.full_name,
      created_at: row.created_at,
      last_sign_in_at: row.last_sign_in_at,
      total_messages: Number(row.total_messages),
      // Formato de array mantido para a tabela e o modal de detalhes
      credits: [{ balance: row.balance, bonus_balance: row.bonus_balance }],
    })),
  }
}

export async function getUserDetails(userId: string) {
  await requireAdmin()
  const supabase = createAdminClient()

  // 1. Buscar dados do usuário no Auth
  const { data: { user }, error: authError } = await supabase.auth.admin.getUserById(userId)

  if (authError || !user) {
    console.error('[getUserDetails] auth error:', authError)
    throw new Error('Usuário não encontrado')
  }

  // 2. Buscar créditos detalhados
  const { data: creditsDetails } = await supabase
    .from('credits')
    .select('*')
    .eq('user_id', userId)
    .single()

  // 3. Buscar transações
  const { data: transactions } = await supabase
    .from('credit_transactions')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50)

  // 4. Montar objeto
  return {
    id: user.id,
    email: user.email,
    full_name: user.user_metadata?.full_name || user.user_metadata?.name,
    created_at: user.created_at,
    last_sign_in_at: user.last_sign_in_at,
    credits: creditsDetails ? [creditsDetails] : [],
    transactions: transactions || []
  }
}

export async function updateUserCredits(userId: string, amount: number, type: string, description: string) {
  await requireAdmin()
  const supabase = createAdminClient()
  
  if (amount > 0) {
    // Adição simples: obter saldo atual primeiro
    const { data: currentCredits } = await supabase
      .from('credits')
      .select('balance')
      .eq('user_id', userId)
      .single()

    const currentBalance = currentCredits?.balance || 0
    const newBalance = currentBalance + amount

    // Upsert para garantir que registro exista
    const { error: updateError } = await supabase
      .from('credits')
      .upsert({
        user_id: userId,
        balance: newBalance,
        // Mantemos bonus inalterado ou 0 se novo
        updated_at: new Date().toISOString()
      }, { 
        onConflict: 'user_id',
        ignoreDuplicates: false 
      })
      .select()

    if (updateError) throw updateError

    // Registrar transação
    await supabase.from('credit_transactions').insert({
      user_id: userId,
      amount: amount,
      type: type,
      description: description,
      balance_after: newBalance
    })
  } else {
    // Débito usando RPC
    const { error: debitError } = await supabase.rpc('debit_credits', {
      p_user_id: userId,
      p_amount: Math.abs(amount),
      p_type: type,
      p_description: description
    })

    if (debitError) throw debitError
  }

  revalidatePath('/admin/users')
  return { success: true }
}

export async function getUserInteractions(userId: string) {
  await requireAdmin()
  const supabase = createAdminClient()

  console.log('[getUserInteractions] Fetching for userId:', userId)

  // 1. Buscar conversas
  const { data: conversations, error: convError } = await supabase
    .from('conversations')
    .select(`
      id,
      title,
      last_message_at
    `)
    .eq('user_id', userId)
    .order('last_message_at', { ascending: false })

  if (convError) {
    console.error('[getUserInteractions] conv error:', convError)
    throw new Error('Falha ao buscar conversas')
  }

  console.log('[getUserInteractions] Conversations found:', conversations?.length)

  // 2. Buscar mensagens para todas essas conversas
  const conversationIds = conversations.map(c => c.id)
  
  if (conversationIds.length === 0) {
    return []
  }

  const { data: messages, error: msgError } = await supabase
    .from('messages')
    .select('*')
    .in('conversation_id', conversationIds)
    .order('created_at', { ascending: true })

  if (msgError) {
    console.error('[getUserInteractions] msg error:', msgError)
    throw new Error('Falha ao buscar mensagens')
  }

  // 3. Agrupar mensagens por conversa
  const conversationsWithMessages = conversations.map(conv => ({
    ...conv,
    messages: messages.filter(m => m.conversation_id === conv.id)
  }))

  return conversationsWithMessages
}
