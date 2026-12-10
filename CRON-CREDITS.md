# Recarga Mensal de Créditos

Job do **pg_cron no Supabase** que roda **todo dia 1 do mês às 09:00 UTC** (06:00 em Brasília) e reseta o `balance` de todas as contas.

Até dezembro de 2026 isso era um Vercel Cron chamando `/api/cron/reset-credits`. Saiu porque a chamada passava pela API do Supabase, que corta comandos em 8 s, e a recarga leva cerca de 10 s com ~31,8 mil contas. No pg_cron ela roda dentro do banco, como `postgres`, sem esse limite.

## Como funciona

| Plano | Slug | Créditos por mês |
|-------|------|------------------|
| FREE | `free` | 20 |
| Aprendiz | `aprendiz` | 50 |
| Discípulo | `discipulo` | 250 |
| Mestre | `mestre` | 600 |

- Conta com `user_subscriptions.status = 'active'` recebe o `credits_monthly` do plano (se tiver mais de uma, o maior).
- Conta sem assinatura ativa recebe 20 (FREE).
- O `balance` é **substituído** pelo valor do plano (modelo "use ou perca").
- O `bonus_balance` (boas-vindas, promoções) **não é alterado**.
- Cada conta ganha uma linha em `credit_transactions` com `type = 'monthly_reset'`, e `credits.last_reset_at` é atualizado.
- É tudo um comando só: se algo falhar, nada é gravado.

## Arquivos envolvidos

- [supabase/migrations/reset-monthly-credits-all-set-based.sql](supabase/migrations/reset-monthly-credits-all-set-based.sql): a função `reset_monthly_credits_all()`.
- [supabase/migrations/agendar-recarga-mensal-pg-cron.sql](supabase/migrations/agendar-recarga-mensal-pg-cron.sql): liga o pg_cron e agenda o job `recarga-mensal-creditos`.

Para recriar do zero, rode os dois no SQL Editor do Supabase, nessa ordem.

## Conferir

### O job está agendado?

```sql
SELECT jobid, jobname, schedule, command, active FROM cron.job;
```

### Como foram as últimas execuções?

```sql
SELECT status, return_message, start_time, end_time
FROM cron.job_run_details
WHERE jobid = (SELECT jobid FROM cron.job WHERE jobname = 'recarga-mensal-creditos')
ORDER BY start_time DESC
LIMIT 5;
```

`status = 'failed'` traz o erro em `return_message`. O pg_cron **não avisa** quando falha: confira no dia 1.

### A recarga do mês foi gravada?

```sql
SELECT created_at::date AS dia, COUNT(*)
FROM credit_transactions
WHERE type = 'monthly_reset'
GROUP BY 1 ORDER BY 1 DESC
LIMIT 3;
```

## Rodar à mão

Pelo SQL Editor do Supabase (não pela API, que corta em 8 s):

```sql
SELECT * FROM reset_monthly_credits_all();
```

Lembre que isso **substitui** o saldo de todas as contas.

## Pausar ou remover

```sql
SELECT cron.alter_job((SELECT jobid FROM cron.job WHERE jobname = 'recarga-mensal-creditos'), active := false);  -- pausar
SELECT cron.unschedule('recarga-mensal-creditos');                                                             -- remover
```

## Quero que o saldo acumule em vez de ser substituído

Em `reset-monthly-credits-all-set-based.sql`, trocar `SET balance = COALESCE(p.credits_monthly, 20)` por `SET balance = c.balance + COALESCE(p.credits_monthly, 20)` e rodar o arquivo de novo.
