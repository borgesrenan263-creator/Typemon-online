# Backend/Online + Economia segura — 0.21.0 (Fases 5/6 executáveis)

Sprint contínuo 7. Tudo o que não depende de login/hosting do Renan está
implementado e testado localmente; nada foi publicado, nenhuma conta externa
criada, nenhuma URL inventada, nenhum pagamento ativado. Prismas virtuais.

## O que o servidor passou a garantir (autoritativo)

- **Contas/token/personagem** (existente, reforçado): scrypt, token opaco
  com hash no banco, logout/logout-all/change-password, ban revoga sessões,
  rate limits, auditoria sem segredos, headers de segurança, CORS configurável.
- **Catálogo oficial anti-forja** (`server/src/catalog.js`, gerado de
  `catalog_data.gd` por `tools/generate_server_catalog.py`): 180 espécies,
  bioma/estágio/classe, ranks D–SSS com as probabilidades do jogo.
  Espécie fora do catálogo não entra; `data` forjado (stats) é ignorado;
  PATCH nunca muda espécie/rank/shiny; salto de nível >5 é recusado+flag.
- **Encontros oficiais**: `POST /api/characters/:id/encounters` — o servidor
  rola espécie (peso por estágio/bioma), rank, shiny (1/1500) e nível (banda
  do bioma). Capturar consome o encontro uma vez e cria Typemon
  **verificado** (`origin=official_encounter`). Reportado pelo cliente ou
  importado fica **não verificado**: jogável, fora da economia online.
- **Carteira ledger anti-forja**: cliente só **debita** (loja). Crédito só
  nasce no servidor (recompensa, leilão, Market, troca, importação única,
  admin) com ledger append-only + idempotência. Tentativa de crédito do
  cliente: 403 `wallet_credit_forbidden` + flag. Inventário idem
  (`inventory_credit_forbidden`).
- **Importação do save local** (`POST /api/characters/:id/import-local`):
  uma vez por personagem, idempotency-key obrigatória, tetos (5.000 Prismas
  virtuais, 50.000 moedas, 120 Typemon, 999/item), rank SS/SSS capado a S,
  espécie inválida ignorada, resumo + flag de revisão + notificação.
- **Presença Galático**: heartbeat 30s no cliente, TTL 90s, localização
  grosseira validada (cidade/biomas, sem coordenadas), bloqueados escondidos.
  `/health` e `/api/servers` mostram online real do Galático e `online:null`
  nos planetas "em breve" (sem população fictícia).
- **Chat moderado** (canal `galatico`): 280 chars, links recusados,
  palavrões mascarados, anti-spam/duplicado, rate limit 12/min, denúncia,
  bloqueio/desbloqueio, mute/unmute e apagar mensagem (admin), relatórios.
- **PvP amigável autoritativo**: desafio/aceite/recusa/cancelamento/expiração
  24h; servidor simula com os 3 Typemon registados mais fortes de cada lado
  (poder por estágio/nível/rank/shiny), log de turnos, rating ±16 com
  anti-farm (máx. 3 jogos com rating/dia por par). **Sem Prismas em jogo.**
- **Trocas com dupla confirmação**: proposta → aceite do alvo → confirmação
  dos dois (Prismas em escrow em cada confirmação) → execução atómica
  (Typemon verificados + Prismas). Cancelar/recusar/expirar reembolsa escrow.
  Limites: 5 trocas ativas, 1.000.000 Prismas/lado, idempotência.
- **Market entre jogadores** (preço fixo): escrow de item/Typemon verificado,
  taxa **5%** para a Tesouraria (`treasury_ledger`, razão `market_fee`),
  compra idempotente e concorrência segura (só um comprador vence),
  cancelar/expirar devolve, limites de anúncios/preço, notificações.
- **Leilão reforçado**: só Typemon verificados, limite de anúncios ativos,
  **anti-snipe** (lance nos últimos 120s estende o fim, máx. 10 extensões),
  escrow/taxa 5%/notificações já existentes mantidos.
- **Notificações gerais**: `GET /api/notifications` (+`?unread=1`),
  marcar uma/todas lidas; `GET /api/me/online` resume presença/pendências.
- **Admin**: ban/unban/flag/recompensas/entitlements (existentes) +
  chat (relatórios/apagar/mute), verificar Typemon após revisão,
  `GET /api/admin/treasury`. Pagamentos continuam 501 `payments_disabled`.
- **Postgres/SQLite paridade**: mesmo schema (tradução SQL testada),
  migrações aditivas idempotentes nos dois motores (colunas
  rank/origin/verified, extensions, listing_id + 11 tabelas novas).
  Concorrência: fila de pedidos + transações (advisory lock no Postgres).

## Cliente Godot

- `api_client.gd` reescrito: **fila** de pedidos (fim do erro "busy"),
  estados `offline/conectando/online/erro` com latência, erros do servidor
  normalizados (`{error:{code,message}}` → campos planos — corrige mensagens
  de login recusado), chaves de idempotência, timeout 15s.
- **Menu Social → Online Galático** (uma-mão, botões grandes, Voltar/Fechar
  e categorias no rodapé como o resto): hub com estado/contagens/carteira
  ledger/importação; Presença (desafiar/propor troca), Chat (enviar,
  denunciar, bloquear), PvP (aceitar/recusar/cancelar, log, rating),
  Trocas (propor com valores/Typemon verificado, aceitar, confirmar,
  cancelar), Market (comprar/cancelar/anunciar verificado), Notificações.
- Estados **offline/conectando/erro/vazio** distintos e explicados em cada
  página; offline nunca mostra jogadores/preços fictícios e aponta o guia
  de deploy. Ícone+texto+cor em cada estado (acessibilidade), legendas
  sonoras nos avisos online, heartbeat de presença a cada 30s quando ligado.
- Save local continua a fonte offline; importação é opcional e única.
  Contas Galático, menu uma-mão, leilão local, VIP pré-lançamento, Typelog,
  ultimates, Supremos, package e assinatura preservados.

## Deploy (pronto, sem executar)

`render.yaml` (Blueprint Free, health `/health`), `deploy/typemon-online-repo/`
limpo e sincronizado (sem `.env`, sem banco, sem node_modules, sem segredos),
guia `docs/hospedagem-render.md` atualizado para 0.21.0. Falta só o Renan:
criar Neon + Render com o login dele, colar `DATABASE_URL`, deploy, e colar
a URL pública em "Servidor (opcional)" no login do jogo. Cold start do free
(~1 min após dormir) está documentado e a UI mostra "conectando".

## Limites honestos

- Sem hosting, o online real entre aparelhos **não** foi testado em rede
  pública; foi testado localmente (SQLite) com E2E Godot↔backend e suite
  Node completa. Postgres real continua a exigir `TEST_DATABASE_URL`
  (teste de integração salta sem ela; paridade de schema/SQL é testada).
- Captura local continua local: Typemon só nasce verificado via encontro
  oficial no servidor (o cliente ainda não pede encontro ao caçar no mundo —
  próximo passo natural quando houver hosting, para não partir a caça offline).
- PvP é simulado pelo servidor (não é batalha interativa em tempo real);
  presença/chat são polling, sem WebSocket.
- Moderação de chat é básica (lista curta + links/spam); denúncias/mute
  existem para a moderação humana.
