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

// Tipo aceito pelo check de credit_transactions.type para ajustes do admin.
// ('admin_adjustment', usado antes, era recusado: o débito falhava inteiro e a
// adição mudava o saldo sem registrar nada no histórico.)
const ADMIN_TRANSACTION_TYPE = 'admin_grant'

type UpdateCreditsResult = { success: true } | { success: false; error: string }

// amount > 0 soma ao balance (que a recarga mensal substitui); amount < 0 debita
// do balance e depois do bônus. Devolve o erro em vez de lançar, para a tela mostrar.
export async function updateUserCredits(
  userId: string,
  amount: number,
  description: string
): Promise<UpdateCreditsResult> {
  await requireAdmin()
  const supabase = createAdminClient()

  if (!Number.isInteger(amount) || amount === 0) {
    return { success: false, error: 'Informe um número inteiro diferente de zero.' }
  }
  const reason = description?.trim() || 'Ajuste administrativo'

  if (amount > 0) {
    const { data: current, error: readError } = await supabase
      .from('credits')
      .select('balance')
      .eq('user_id', userId)
      .maybeSingle()

    if (readError) {
      console.error('[updateUserCredits] read error:', readError)
      return { success: false, error: 'Erro ao ler o saldo atual.' }
    }

    let newBalance: number
    if (!current) {
      newBalance = amount
      const { error: insertError } = await supabase
        .from('credits')
        .insert({ user_id: userId, balance: newBalance, bonus_balance: 0 })
      if (insertError) {
        console.error('[updateUserCredits] insert credits error:', insertError)
        return { success: false, error: 'Erro ao criar o saldo do usuário.' }
      }
    } else {
      newBalance = current.balance + amount
      // Só grava se o saldo ainda for o que foi lido (o chat pode ter debitado no meio)
      const { data: updated, error: updateError } = await supabase
        .from('credits')
        .update({ balance: newBalance, updated_at: new Date().toISOString() })
        .eq('user_id', userId)
        .eq('balance', current.balance)
        .select('user_id')
      if (updateError) {
        console.error('[updateUserCredits] update error:', updateError)
        return { success: false, error: 'Erro ao atualizar o saldo.' }
      }
      if (!updated || updated.length === 0) {
        return { success: false, error: 'O saldo mudou durante o ajuste. Tente de novo.' }
      }
    }

    const { error: txError } = await supabase.from('credit_transactions').insert({
      user_id: userId,
      amount,
      type: ADMIN_TRANSACTION_TYPE,
      description: reason,
      balance_after: newBalance,
    })
    if (txError) {
      console.error('[updateUserCredits] transaction error:', txError)
      return { success: false, error: 'O saldo foi atualizado, mas o lançamento não entrou no histórico.' }
    }
  } else {
    // debit_credits trava a linha, debita e registra a transação numa vez só
    const { error: debitError } = await supabase.rpc('debit_credits', {
      p_user_id: userId,
      p_amount: Math.abs(amount),
      p_type: ADMIN_TRANSACTION_TYPE,
      p_description: reason,
    })

    if (debitError) {
      console.error('[updateUserCredits] debit error:', debitError)
      if (debitError.message?.includes('Insufficient credits')) {
        return { success: false, error: 'O usuário não tem créditos suficientes para remover essa quantidade.' }
      }
      return { success: false, error: 'Erro ao remover créditos.' }
    }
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
