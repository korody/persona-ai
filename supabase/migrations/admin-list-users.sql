-- =====================================================================
-- Lista de usuários do admin (/admin/users) com busca, filtro, ordenação e
-- paginação feitos no banco, sobre todas as contas.
--
-- Antes a tela pedia só a 1ª página do auth.admin.listUsers (100 contas) e a
-- busca filtrava essas 100 no navegador: e-mail fora delas nunca aparecia.
--
-- Só a chave secreta (service_role) pode chamar; a server action confere se
-- quem pediu é admin antes. Leva poucos ms com ~32 mil contas.
-- =====================================================================

create or replace function public.admin_list_users(
  p_search text default null,
  p_filter text default 'all',   -- all | has_credits | no_credits
  p_sort   text default 'date',  -- date | name | credits
  p_order  text default 'desc',  -- asc | desc
  p_limit  int  default 50,
  p_offset int  default 0
)
returns table (
  id uuid,
  email text,
  full_name text,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  balance int,
  bonus_balance int,
  total_messages bigint,
  total_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with params as (
    select
      -- escapa % e _ para a busca ser por texto literal
      nullif(replace(replace(replace(trim(coalesce(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_'), '') as termo,
      least(greatest(coalesce(p_limit, 50), 1), 100) as lim,
      greatest(coalesce(p_offset, 0), 0) as off
  ),
  base as (
    select
      u.id,
      u.email::text as email,
      coalesce(nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(trim(u.raw_user_meta_data ->> 'name'), ''), 'Usuário') as full_name,
      u.created_at,
      u.last_sign_in_at,
      coalesce(c.balance, 0)::int as balance,
      coalesce(c.bonus_balance, 0)::int as bonus_balance
    from auth.users u
    left join public.credits c on c.user_id = u.id
    cross join params pr
    where pr.termo is null
       or u.email ilike '%' || pr.termo || '%'
       or coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '') ilike '%' || pr.termo || '%'
  ),
  filtrado as (
    select * from base b
    where case p_filter
            when 'has_credits' then b.balance + b.bonus_balance > 0
            when 'no_credits'  then b.balance + b.bonus_balance = 0
            else true
          end
  ),
  ordenado as (
    select
      f.*,
      row_number() over (
        order by
          case when p_sort = 'name'    and p_order = 'asc'  then lower(f.full_name) end asc,
          case when p_sort = 'name'    and p_order = 'desc' then lower(f.full_name) end desc,
          case when p_sort = 'credits' and p_order = 'asc'  then f.balance + f.bonus_balance end asc,
          case when p_sort = 'credits' and p_order = 'desc' then f.balance + f.bonus_balance end desc,
          case when p_order = 'asc' then f.created_at end asc,
          f.created_at desc,
          f.id
      ) as rn,
      count(*) over () as total_count
    from filtrado f
  )
  select
    o.id, o.email, o.full_name, o.created_at, o.last_sign_in_at, o.balance, o.bonus_balance,
    (select count(*)
       from public.messages m
       join public.conversations cv on cv.id = m.conversation_id
      where cv.user_id = o.id and m.role = 'user') as total_messages,
    o.total_count
  from ordenado o, params pr
  where o.rn > pr.off and o.rn <= pr.off + pr.lim
  order by o.rn;
$$;

revoke execute on function public.admin_list_users(text, text, text, text, int, int) from public, anon, authenticated;
grant execute on function public.admin_list_users(text, text, text, text, int, int) to service_role;

notify pgrst, 'reload schema';

-- DESFAZER: drop function if exists public.admin_list_users(text, text, text, text, int, int);
