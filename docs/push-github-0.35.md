# Push GitHub 0.35.0 — lista exata (snapshot só-texto)

Repo `borgesrenan263-creator/typemon-online`, branch `main`, fonte
`deploy/typemon-online-repo/`. Enviar **todos** os ficheiros de texto
abaixo (UTF-8), incluindo os **SVG** — README/site só referenciam SVG,
por isso PNG/JPG locais (não listados) não quebram nada.
Sem segredos: `DATABASE_URL`/`ADMIN_TOKEN`/webhooks vivem só no painel;
**não definir** `TYPEMON_PAYMENTS_SANDBOX_MOCK` no Render (sandbox mock
só local fora de produção, dinheiro real desligado).
**Este sprint NÃO faz push** — lista preparada para o coordenador/Renan.
Depois do push: confirmar redeploy Render (`/health` → 0.35.0 +
`payments_design_sandbox_mock`, `/api/status` → `payments_design` com
catálogo BRL em breve e `payments_disabled`, `payments_enabled: false`)
e abrir `/admin` → aba Pagamentos (mock) (ordens mock vazias em
produção, reconciliação/fecho/export BRL, checklist de ativação). Se
não disparar em ~10 min, Manual Deploy e confirmar
Auto-Deploy=Yes/main/server no painel (live validado 0.34.0 a
2026-12-27 20:19 WET; TopIdle ainda sem cadastro).
Novos nesta versão: `docs/pagamentos-0.35.md`,
`docs/topidle-0.35/`, `docs/play-store-0.35/README.md`,
`server/src/payments.js`, `server/test/payments-sandbox.test.js` e esta
lista.
Moeda oficial BRL/R$; VIP R$ 10/7d e R$ 30/30d; Fundador R$ 100 sem
grátis e sem compra por Prismas; VIP 7d por 10 Prismas virtuais e
teste 1 dia/1x; dinheiro real desligado.

Total: **114 ficheiros de texto**.

```
.gitignore
CHANGELOG.md
LICENSE
README.md
assets/capa.svg
assets/icon.svg
assets/screenshots/batalha.svg
assets/screenshots/cidade.svg
assets/screenshots/login-galatico.svg
assets/screenshots/objetivos.svg
assets/screenshots/typelog.svg
docs/backend-online-0.21.md
docs/beta-publico-vivo-0.31.md
docs/beta-qualidade-0.22.md
docs/comunidade-online-0.32.md
docs/conteudo-vivo-topidle-0.28.md
docs/gm-concierge-0.33.md
docs/hospedagem-render.md
docs/lancamento-online-0.24.md
docs/lancamento-publico-0.30.md
docs/lancamento-topidle-social-0.27.md
docs/ledger-recompensas-0.34.md
docs/mundo-habitado-0.29.md
docs/online-publico-0.26.md
docs/pagamentos-0.35.md
docs/play-store-0.30/README.md
docs/play-store-0.31/README.md
docs/play-store-0.32/README.md
docs/play-store-0.33/README.md
docs/play-store-0.34/README.md
docs/play-store-0.35/README.md
docs/polimento-retencao-0.25.md
docs/privacidade-beta-0.22.md
docs/push-github-0.26.md
docs/push-github-0.27.md
docs/push-github-0.28.md
docs/push-github-0.29.md
docs/push-github-0.30.md
docs/push-github-0.31.md
docs/push-github-0.32.md
docs/push-github-0.33.md
docs/push-github-0.34.md
docs/push-github-0.35.md
docs/temporada-prisma-0.23.md
docs/topidle-0.23/README.md
docs/topidle-0.23/checklist-lancamento.md
docs/topidle-0.25/README.md
docs/topidle-0.25/checklist-lancamento.md
docs/topidle-0.26/README.md
docs/topidle-0.26/checklist-lancamento.md
docs/topidle-0.27/README.md
docs/topidle-0.27/checklist-lancamento.md
docs/topidle-0.28/README.md
docs/topidle-0.28/checklist-lancamento.md
docs/topidle-0.29/README.md
docs/topidle-0.29/checklist-lancamento.md
docs/topidle-0.30/README.md
docs/topidle-0.30/checklist-lancamento.md
docs/topidle-0.31/README.md
docs/topidle-0.31/checklist-lancamento.md
docs/topidle-0.32/README.md
docs/topidle-0.32/checklist-lancamento.md
docs/topidle-0.33/README.md
docs/topidle-0.33/checklist-lancamento.md
docs/topidle-0.34/README.md
docs/topidle-0.34/checklist-lancamento.md
docs/topidle-0.35/README.md
docs/topidle-0.35/checklist-lancamento.md
render.yaml
server/.env.example
server/.gitignore
server/README.md
server/package-lock.json
server/package.json
server/src/app.js
server/src/catalog.js
server/src/config.js
server/src/db.js
server/src/entitlements.js
server/src/gm.js
server/src/gm_page.js
server/src/index.js
server/src/ledger.js
server/src/payments.js
server/src/security.js
server/src/supremes.js
server/test/backend.test.js
server/test/beta-privacy.test.js
server/test/community-online.test.js
server/test/entitlements.test.js
server/test/gm-concierge.test.js
server/test/launch.test.js
server/test/ledger-rewards.test.js
server/test/online-economy.test.js
server/test/payments-sandbox.test.js
server/test/production-postgres.test.js
server/test/supremes-auctions.test.js
server/test/topidle.test.js
site/README.md
site/_headers
site/app.js
site/assets/icon.svg
site/assets/og-capa.svg
site/assets/shot-batalha.svg
site/assets/shot-cidade.svg
site/assets/shot-supremos.svg
site/assets/shot-temporada.svg
site/config.js
site/index.html
site/manifest.webmanifest
site/privacidade.html
site/robots.txt
site/styles.css
site/termos.html
```
