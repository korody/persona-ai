-- =====================================================================
-- Inclui equipe@persona.cx na lista de admins usada pelas políticas de RLS
-- (is_persona_admin, criada em fechar-acesso-publico-rls.sql).
-- Mesma lista de lib/auth/admin-check.ts e middleware.ts.
--
-- Só recria a função: as políticas que a chamam continuam as mesmas.
-- Rodar no SQL Editor do Supabase.
-- =====================================================================

create or replace function public.is_persona_admin()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(lower(auth.jwt() ->> 'email'), '') in (
    'marko@persona.cx', 'admin@qigongbrasil.com', 'yexin828@hotmail.com',
    'equipe@persona.cx'
  );
$$;

-- DESFAZER: rodar de novo sem 'equipe@persona.cx' na lista.
