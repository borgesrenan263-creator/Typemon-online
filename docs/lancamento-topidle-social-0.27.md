# Lançamento TopIdle + Online Social Polish — Typemon Online 0.27.0

Tema do sprint 13: kit TopIdle final com URL oficial, polish social
online completo (presença/chat/PvP/trocas/Market/notificações/
onboarding/cold start), retenção sem asperezas e deploy repo pronto.
**Sem publicar, sem cadastrar contas, sem pagar, sem dinheiro real/Pix,
sem segredos, sem copiar.** Save **v17 aditivo**; contas Galático, menu
uma-mão, leilão, VIP pré-lançamento, Typelog, ultimates, Supremos,
online, package e assinatura preservados.

## Estado live verificado (só leitura, 2026-12-27 WET)

Backend oficial: https://typemon-online-server.onrender.com

- **18:07** — `GET /health` 200 `version: "0.25.0"`, Postgres,
  `payments_enabled: false`, `maintenance: false`, Galático online 0;
  `GET /api/status` 200, captura oficial ligada, `public_site_url: null`,
  TopIdle `configured: false`. Ou seja: mesmo após o push do commit
  0.26.0 `2ca5753e54193331c5c9e43fa233ce8e0e081f88`, o Render ainda não
  tinha redeployado.
- **18:10–18:12** — `GET /health` 200 **`version: "0.26.0"`**
  (`min_client_version: "0.21.0"`, uptime 7 s → 136 s);
  `GET /api/status` 200 com `features` (contas, presença, chat
  moderado, PvP, trocas, Market, leilão, captura oficial, Supremos,
  notificações, RGPD, TopIdle webhook) e `cold_start_note`.
  **O redeploy entrou durante o sprint** (auto-deploy atrasado ou
  Manual Deploy do coordenador/Renan — não dá para distinguir só
  leitura, e não se inventa).
- Conclusão honesta: online público **validado na 0.26.0**; falta o
  push + redeploy desta 0.27.0, site público com endereço oficial,
  cadastro TopIdle e playtest em 2 aparelhos.

### Diagnóstico autoDeploy (deploy repo)

- O `render.yaml` do deploy repo já tinha `branch: main` +
  `autoDeploy: true` nos dois serviços (0.26.0) e foi atualizado para
  0.27.0 com o diagnóstico no cabeçalho. Se o serviço foi criado à mão
  (não via Blueprint), o Render **não lê** o `render.yaml`: as
  definições vivem no painel.
- Atraso observado: push 0.26 → live ainda 0.25 às 18:07 → 0.26 às
  ~18:10. Causas prováveis, por ordem: (1) auto-deploy lento/fila do
  plano grátis ou Manual Deploy do coordenador; (2) Auto-Deploy
  desligado no painel e deploy manual; (3) deploy anterior falhado e
  retry. Sem acesso ao painel não se afirma qual foi.
- Correção/confirmação (Renan/coordenador, ~2 min, sem custo):
  Render → `typemon-online-server` → **Settings → Build & Deploy**:
  Branch `main`, Root Directory `server`, Build `npm ci --omit=dev`,
  Start `npm start`, Health Check `/health`, **Auto-Deploy: Yes**.
  Depois do push 0.27: seguir Events/Logs até ao arranque e confirmar
  `GET /health` → `version: "0.27.0"`, `payments_enabled: false`,
  `database: "postgres"`; `GET /api/status` → `social` +
  `topidle.reward`. Se não disparar em ~10 min: **Manual Deploy →
  Deploy latest commit**. Nunca apagar serviço/base Neon (contas e
  progresso vivem lá); erro dos Logs (sem segredos) serve p/ diagnóstico.

## TopIdle kit final (`docs/topidle-0.27/`)

- URL oficial do backend no kit e no jogo; webhook
  `POST /api/webhooks/topidle` (HMAC, idempotente, `vote.test` não
  paga, 503 sem segredo, 404 sem gravar p/ jogador inexistente).
- Prémio 100% virtual: **5 Prismas virtuais + 1× Isca Prisma**,
  reclamável em Social → Votar; bónus, nunca pedágio. `/api/status`
  expõe `topidle.reward` + `vote_note` (sem segredos).
- Checklist de cadastro completo (backend → site/domínio → cadastro
  grátis → webhook no painel → voto de teste → duplicado 409).
- Site público configurável (`site/config.js`): `apiUrl` oficial já
  ligado; `gameUrl`/`topidleGameId`/`apkUrl` vazios = botões
  desativados honestos. Site mostra estado real (versão, online,
  captura/social, TopIdle por configurar) com fallback `/health` e
  retry de cold start. **Sem cadastrar/pagar/segredos.**
- **Bugfix de voto**: sem sessão Galático já não se manda o nome do
  treinador como `playerIdentifier` (o webhook responderia jogador
  inexistente e o prémio perder-se-ia); só `character_id` online,
  com aviso claro no ecrã Votar + checklist de 6 passos no jogo.

## Social online polish (cliente)

Novo módulo puro `social_system.gd` (`TypemonSocial`) + save v17
(preferências sociais aditivas). Auditoria tela/fluxo aplicada:

- **Performance/cold start**: abrir uma aba online já não dispara 12
  pedidos — cada página pede só o que mostra (chat 2, hub 5, Market 4)
  com throttle de 8 s no automático; botão Atualizar força. Linha de
  estado mostra pedidos em fila, última atualização e TTL de presença;
  erro traz próximo passo (cold start/manutenção/sessão).
- **Hub**: próxima ação prioritária (recompensa > PvP > troca >
  notificação > presença/chat), badges contados nos botões e
  preferências sociais uma-mão (confirmar em 2 toques, bioma na
  presença, badge de notificações, frases rápidas).
- **Confirmação em 2 toques** (preferência, ligada por omissão) em
  comprar/cancelar/anunciar no Market, enviar/aceitar/recusar/
  confirmar/cancelar trocas, desafiar/aceitar/recusar/cancelar PvP e
  denunciar/bloquear no chat — com aviso "nada foi gasto ainda" e
  botão cancelar. Legendas de som em cada feedback social.
- **Presença**: bioma em PT com ícone, estado ●/◐/○, desafio só a
  quem está online (ocupado/ausente explicado), estado vazio com
  atalho p/ chat. Sem jogadores fictícios.
- **Chat**: composer no topo (uma mão), 5 frases rápidas de um toque,
  contador 0/280, validação local espelha o servidor (vazio/links),
  hora relativa, últimas 30 mensagens, denunciar/bloquear compactos
  lado a lado com confirmação (antes: 2 botões largos por mensagem).
- **PvP/Trocas/Market**: estados vazios com próximo passo, expiração
  relativa, nomes de espécie/item em PT (antes `species_id` cru),
  carteira do servidor visível no Market, escrow/taxa explicados.
- **Notificações**: ícone por tipo, hora relativa e atalho direto
  (Ver PvP/trocas/Market/leilão/reclamar), marcar todas com feedback.
- **Onboarding/Lançamento/Votar**: checklist TopIdle de 6 passos com
  estado real (backend/redeploy/site/cadastro/webhook/reclamar),
  onboarding online existente mantido, textos sem `undefined`.
- Acessibilidade: alvos grandes do menu, texto escalável, ícones +
  texto (nunca só cor), legendas visuais nos sons sociais; qualidade/
  bateria inalteradas (menos pedidos = menos rádio/bateria).

## Backend 0.27.0

- `/api/status`: `social` (TTL presença 90 s, chat 280 sem links, PvP
  sem Prismas, trocas dupla confirmação, taxa Market 5%) e
  `topidle.reward`/`vote_note`; `features` ganha
  `social_polish_confirmacao_2_toques`/`topidle_kit_final`.
  Sem segredos/PII; pagamentos continuam desativados por constante.
- GitHub README do deploy repo só referencia **SVG originais leves**
  (push só-texto sem imagens quebradas); lista exata do push em
  `docs/push-github-0.27.md`.

## Limites honestos

- Push GitHub 0.27, redeploy Render, site público/domínio, cadastro
  TopIdle (+ id/segredo no painel), voto de teste e playtest em
  2 aparelhos reais continuam do Renan/coordenador (passos acima).
- Live validado é **0.26.0**; novidades 0.27 (social no status, kit
  final) chegam no próximo redeploy. Cliente/site dizem a versão real.
