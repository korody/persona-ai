-- =====================================================================
-- Recarga mensal de créditos agendada no próprio Supabase (pg_cron),
-- no lugar do Vercel Cron (/api/cron/reset-credits, removido).
--
-- Roda todo dia 1 às 09:00 UTC (06:00 em Brasília) como postgres, dentro do
-- banco: sem o limite de 8 s da API (a recarga leva ~9 s com ~31,8 mil contas).
-- Pré-requisito: reset-monthly-credits-all-set-based.sql (com o ::TEXT) aplicado.
--
-- Histórico de execuções (status, erro, início e fim):
--   select status, return_message, start_time, end_time
--   from cron.job_run_details
--   where jobid = (select jobid from cron.job where jobname = 'recarga-mensal-creditos')
--   order by start_time desc;
-- =====================================================================

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

-- Com nome, cron.schedule atualiza o job se ele já existir.
select cron.schedule(
  'recarga-mensal-creditos',
  '0 9 1 * *',
  $$select public.reset_monthly_credits_all()$$
);

-- DESFAZER: select cron.unschedule('recarga-mensal-creditos');
