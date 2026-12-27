# Typemon Online — backend (servidor Galático)

Backend Node.js do Typemon Online: contas, personagens, inventário, carteira
de Prismas virtuais, Supremos limitados, leilão com escrow, entitlements
VIP/Fundador em pré-lançamento (pagamentos reais desativados).

- Deploy gratuito no Render: ver `docs/hospedagem-render.md`.
- Blueprint: `render.yaml` na raiz (Web Service Node Free, `rootDir: server`,
  healthcheck `/health`).
- Produção exige Postgres persistente via `DATABASE_URL` (ex.: Neon Free);
  sem ela, em produção o servidor recusa arrancar. Local/dev usa SQLite.
- Sem segredos neste repositório: `DATABASE_URL` e `ADMIN_TOKEN` vivem só no
  painel do Render.

```sh
cd server
npm ci
npm test
npm start   # local: http://127.0.0.1:8787
```
