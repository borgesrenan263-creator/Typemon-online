# Lançamento Online Pronto — Typemon Online 0.24.0

Tema do sprint: pôr o jogo **pronto para lançar online e na TopIdle**,
sem publicar, sem criar contas, sem pagar e sem dinheiro real. Tudo o
que depende de contas/endereço real continua do Renan, com checklist.

## O que mudou

### Captura no mundo ligada ao servidor (anti-forja)

Antes, a captura no mundo era 100% local mesmo com conta online — um
Typemon "online" nunca nascia verificado pela caça. Agora:

1. **Online (conta Galático ligada):** ao entrar no terreno de caça, o
   cliente pede `POST /api/characters/:id/encounters` (bioma + dica de
   nível + origem manual/auto). O **servidor rola** espécie, rank, shiny
   e nível; o prompt mostra `● ENCONTRO OFICIAL (Galático)`.
2. **Cada Catchboll** é uma tentativa rolada pelo servidor
   (`capture_attempt` com ball, HP/status limitados e chave de
   idempotência). A Catchboll **só é gasta quando o servidor responde**;
   erro de rede não gasta nada e a caça automática para. Máx. 20
   tentativas por encontro; repetir a mesma chave devolve o mesmo
   resultado sem rolar outra vez.
3. **Capturado = verificado** (`origin: official_encounter`), entra em
   Market/trocas/leilão. **Supremo oficial:** o serial global é
   reclamado atomicamente pelo servidor na mesma transação (regra do
   jogo: SSS+shiny de qualquer classe, mítico/galáctico sempre; limites
   3/5/10/15/25). Esgotado = capturado verificado sem serial, dito na UI.
4. **Fallback honesto:** sem servidor/sessão ou com erro, o encontro é
   **local e dito não verificado** no prompt, no toast e na legenda.
   A caça automática **para** se o servidor não confirmar — nunca gasta
   Catchboll num encontro fingido.
5. Bónus locais (isca de tipo, Brilho Prisma, VIP) valem no modo local;
   online vale a taxa oficial igual para todos (senão o cliente forjava
   shiny/tipo). Fugir/afastar-se/KO fecha o encontro no servidor.
6. Save **v14 aditivo** com contadores de captura oficial; página nova
   **Social → 🚀 Lançamento online** (uma mão) com modo, contadores,
   estado do servidor e checklist.

### Página oficial web local (`site/`)

Landing pronta para hospedar, sem build: hero com capa original,
botões Jogar/APK/Votar **configuráveis** (`site/config.js`, vazios =
desativados com explicação, nenhum URL inventado), estado ao vivo via
`GET /api/status`, capturas, como jogar, privacidade/termos (rascunho
de pré-lançamento), SEO/Open Graph/Twitter/JSON-LD, manifest, robots e
headers. Acessível: skip link, foco visível, alvos ≥44px, contraste,
`prefers-reduced-motion`, sem rastreio/cookies. Validar com
`python3 tools/check_site.py`.

### Backend de lançamento

- `GET /api/status` público sem segredos (versão, online, manutenção,
  `public_site_url` só se configurada, TopIdle configurado sim/não).
- `GET /api/admin/metrics` só com `ADMIN_TOKEN` (pedidos/erros/latência
  por rota-modelo, encontros/tentativas/capturas/Supremos oficiais).
- `MAINTENANCE_MODE=true` pausa mutações de jogadores com 503 claro;
  health/status/admin/webhook continuam.
- Headers: CSP `frame-ancestors 'none'`, Permissions-Policy (sem
  pagamento), CORP, HSTS em produção; CORS por `ALLOWED_ORIGINS`;
  rate limit global por IP + limites próprios (login/registo/chat/
  encontros 120/h, tentativas 300/h).
- Carga local moderada (`node tools/load_test.mjs 12 4`): 216 pedidos,
  0 erros 5xx, ~322 req/s, p50 8 ms, p95 257 ms (fila serializada +
  scrypt de registo; SQLite local — Neon/Render serão diferentes).

## Checklist do Renan (grátis, por ordem)

1. **Neon:** criar projeto Postgres grátis (Europa), copiar a connection
   string com `?sslmode=require`. Nunca colar no código/chat público.
2. **GitHub:** publicar `deploy/typemon-online-repo/` (backend + site +
   docs + `render.yaml`, sem segredos) num repositório do Renan.
3. **Render:** Blueprint a partir do `render.yaml` (backend Node Free +
   site estático Free). Preencher `DATABASE_URL` (Neon), guardar o
   `ADMIN_TOKEN` gerado num gestor de senhas.
4. **Confirmar:** `GET /health` → `version: 0.24.0`,
   `payments_enabled: false`; `GET /api/status` → `status: ok`.
5. **Endereço oficial:** definir o URL do jogo (site e/ou build web) em
   HTTPS; preencher `site/config.js` (`gameUrl`, `apiUrl`), `og:url`/
   canonical/`sitemap.xml` absolutos, `PUBLIC_SITE_URL` e
   `ALLOWED_ORIGINS` no Render. Se o TopIdle exigir domínio próprio
   para verificar, registar domínio é decisão/custo do Renan.
6. **Build web:** publicar `build/web/` no alojamento escolhido e testar
   login Galático + captura oficial no navegador.
7. **TopIdle:** criar conta, cadastrar o jogo com o endereço oficial,
   colar textos/capa/screenshots de `docs/topidle-0.23/`, verificar o
   domínio. **Não pagar plano** nesta fase.
8. **Recompensa por voto:** modo identificador do jogador; copiar o
   segredo do webhook para `TOPIDLE_WEBHOOK_SECRET` e o id para
   `TOPIDLE_GAME_ID` no Render; registar o webhook
   `https://<dominio-ou-subdominio>/api/webhooks/topidle` (HTTPS 443,
   sem query/redirects); enviar `vote.test`; votar e reclamar no jogo.
9. **Anunciar** só depois dos testes acima, deixando claro: gratuito,
   sem dinheiro real, voto é bónus virtual.

## Runbook de operação

- **Saúde:** `GET /health` (Render healthcheck) e `GET /api/status`.
  Render Free dorme após ~15 min; primeiro pedido pode demorar ~1 min.
- **Métricas:** `GET /api/admin/metrics` com header `X-Admin-Token`
  (nunca partilhar o token; contadores reiniciam a cada deploy).
- **Logs:** Render → serviço → Logs (JSON sem segredos: método/rota/
  status/ms). Procurar `error` e picos de 429/5xx.
- **Manutenção:** `MAINTENANCE_MODE=true` no Render → redeploy; jogadores
  veem 503 claro e o modo local continua. Voltar a `false` no fim.
- **Backup:** Neon → branches/backups do painel antes de migrações;
  exportar também pelo jogo (Conta → Beta → Os meus dados). Testar
  restauro numa branch antes de precisar dele.
- **Incidente de economia:** banir/flag via admin (`/api/admin/users/:id/
  ban|flag`), rever `/api/admin/audit` e `/api/admin/flags`; carteira é
  ledger (nunca editar saldo à mão).
- **TopIdle sem entregar:** painel de entregas do TopIdle (reentrega até
  24h em 429/5xx); confirmar segredo/id no Render e domínio do webhook.
- **Rollback:** Render → Deploys → redeploy da versão anterior; schema é
  aditivo (colunas novas não partem a versão anterior).

## Limites honestos

- Sem deploy do Renan não há online público, endereço oficial nem
  cadastro TopIdle — nada disso foi fingido no jogo, no site ou aqui.
- Postgres real (Neon) continua por testar com `TEST_DATABASE_URL`;
  SQLite local e paridade de schema estão testados.
- Playtest em aparelho real e teste da build web hospedada continuam
  pendentes. Pagamentos reais desativados; VIP/Fundador pré-lançamento.
