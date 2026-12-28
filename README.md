# SW Places Dashboard

## Deploy no Vercel (gratuito)

1. Vai a https://vercel.com e cria conta com o teu GitHub
2. Clica em "Add New Project"
3. Faz upload desta pasta ou liga ao GitHub
4. Vercel deteta Vite automaticamente — clica Deploy
5. Em 1 minuto está online

## Credenciais de teste

- Daniel (admin): daniel@swplaces.com / daniel2026
- Gustavo: gustavo@swplaces.com / guga2026

## Mudar passwords
Edita o ficheiro src/Login.jsx, array USERS

## Notificações de novos leads (email via Resend)

Envia um email sempre que um lead passa a ter contacto (telefone ou email).
Ativado por cliente pela flag `notifications` em `api/_config.js`
(swplaces: `true`, brandon: `false`). Env vars (definir no Vercel, server-only):

| Var | Obrigatória | Descrição |
|---|---|---|
| `RESEND_API_KEY` | sim | API key do Resend |
| `NOTIFY_EMAILS` | sim | destinatários, separados por vírgula (ex: `gustavo@…,daniel@…`) |
| `NOTIFY_FROM_EMAIL` | não | remetente, ex: `SW Places Leads <leads@teu-dominio.com>` (domínio verificado no Resend). Sem isto usa o remetente de teste do Resend (`onboarding@resend.dev`), que só entrega ao dono da conta Resend |
| `NOTIFY_DASHBOARD_URL` | não | URL base do dashboard para o link no email (por defeito o URL de produção do cliente) |

Sem `RESEND_API_KEY` ou `NOTIFY_EMAILS` o envio é ignorado em silêncio (nunca
parte o fluxo). Disparos: lead convertido manualmente (`convert-lead`) e lead
criado à mão com contacto (`leads` POST). O disparo no fluxo da Ana
(`ai-reply.js`, ficheiro congelado) está pendente de decisão.

## Sign-in and protected data

- `POST /api/brandon-store?resource=session` checks the email and password on the server and
  returns a signed token (30 days, `api/_session.js`). The browser keeps it and sends it as
  `Authorization: Bearer …` on every API call (`apiFetch` in `src/session.js`).
- Every read and write needs that token, for both clients: start a new function's handler with
  `if (!allowRequest(req, res)) return;`. `brandon-store` does it once for all its resources.
  A test fails if a function is neither protected nor on the exempt list.
- Not behind it: `unsubscribe` (its own link token), `meta-pull` and `admin-backfill-usernames`
  (their own secrets), `ai-reply` and `log-flow-message` (called by ManyChat), the Apps
  Script's `templates` read (`WA_TEMPLATES_TOKEN`) and `ads-insights` (ad figures only).
- On swplaces the landing pages (guia-jovem, t2-portimao-landing) add leads with a `POST
  /api/leads` without an Authorization header: contact fields only, nothing read back.
- Env, on each Vercel project: `DASHBOARD_USERS` and `DASHBOARD_SESSION_SECRET`, both made by
  `node scripts/dashboard-users.mjs`. Without them nobody can sign in, read or save. Never put a
  password in the code: this repository and the browser bundle are public.
