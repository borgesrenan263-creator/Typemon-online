# Typemon Online 0.29.0 — Mundo Online Habitado + Lançamento

Sprint contínuo 15 (2026-12-27). Arte, código e textos originais.
Sem publicar, sem cadastrar, sem pagar, sem segredos, sem dinheiro
real/Pix. Contas Galático, menu uma-mão, leilão, VIP pré-lançamento,
Typelog, ultimates, Supremos, online, package
`com.typemononline.game` e assinatura preservados; save **v19 aditivo**
(instala por cima mantendo o save).

## Live verificado (só leitura, sem inventar)

- 18:42 WET: `GET /health`+`/api/status` 200 **0.27.0** (uptime
  675 s, Postgres, pagamentos desativados) — push 0.28.0
  `9f001de18f5b22fec934ed9d9dd71c2daee521b0` ainda aguardava redeploy.
- 18:50 WET: já **0.28.0** (uptime 457 s → redeploy ~18:42;
  `/api/status` com `live_content` Rota das Clareiras Cantantes em
  Floresta Prisma 2026-W52, prémio TopIdle, online 0, TopIdle por
  configurar). Mesmo padrão: auto-deploy atrasado ~10–30 min ou
  Manual Deploy; só leitura não distingue.
- Para a 0.29: push do deploy repo (lista em `docs/push-github-0.29.md`)
  → confirmar no painel Render Auto-Deploy=Yes/Branch=main/Root=server
  ou Manual Deploy → `/health` **0.29.0** e `/api/status` com
  `world_presence.positions: true`. Até lá o cliente 0.29 funciona com
  o servidor 0.27/0.28: presença por bioma na lista, sem marcadores
  inventados (o servidor antigo ignora x/y do heartbeat).

## Mundo habitado (o coração da 0.29)

- **Presença real no mapa**: heartbeat de 30 s passa a levar posição
  (x/y clamped ao mundo) + atividade (explorar/caçar/batalha/cidade/
  chat/menu/Rota Viva) **só com consentimento** (`share_position`);
  backend guarda em colunas aditivas `presence.pos_x/pos_y/activity`
  (SQLite + Postgres, migração idempotente), TTL 90 s. Quem não
  partilha (ou usa cliente antigo) fica na lista por bioma, sem
  marcador. **Nenhum jogador fictício**; NPCs continuam identificados
  por nome + «título» + «!» dourado, legenda explica a diferença.
- **Marcadores no mundo** (`remote_players_layer.gd`, desenho barato
  sem nós por jogador): avatar treinador original com cor estável por
  personagem, anel de leitura, placa com **●/◐/○ + nome + atividade**
  (ícone + texto, nunca só cor; respeita texto escalável e alto
  contraste), interpolação suave entre heartbeats (teleporte encaixa),
  alpha por distância/idade. **Culling**: raio 1.400 px, perto
  primeiro, teto por qualidade (baixa 8 / média 16 / alta 24) ou modo
  multidão manual (auto/12/24), contador honesto «+N perto».
- **Poll silencioso** de 15 s só no mundo e sem pedidos em fila
  (presença + chat p/ balões): falha não faz som de erro nem mexe no
  menu; heartbeat também em batalha/menu (atividade honesta).
- **Convites no mapa**: tocar num treinador (raio generoso uma-mão) ou
  no botão HUD **👥 Perto: N** abre Social → **Mundo habitado**:
  lista perto→longe com distância em metros, convite PvP amigável
  (confirmação 2 toques, sem Prismas), proposta de troca (dupla
  confirmação), nota de ocupado, chat contextual. Minimapa marca
  treinadores reais (ponto branco com anel ≠ NPC dourado ≠ parceiro).
- **Chat contextual + balões**: frases que dizem onde estás /
  cumprimentam quem está perto (na página Mundo habitado e no chat);
  mensagens recentes de quem está no mapa viram balão sobre o avatar
  (8 s, truncado, desligável). Moderação igual (sem links/spam).
- **Privacidade/performance/acessibilidade** (save v19): mostrar
  treinadores, partilhar a minha posição, placas, balões, aviso
  som+legenda quando alguém chega perto (travão 60 s), teto de
  marcadores. Estados vazios honestos: offline / sozinho / longe /
  invisível. Ajuda ganha tópico «Mundo habitado»; site/privacidade
  explicam a posição consentida e efémera (90 s, nunca localização
  real).
- **Backend**: `/api/status` com `world_presence` (positions, TTL,
  culling, atividades) + features `mundo_habitado_presenca_mapa`,
  `convites_pvp_troca_mapa`, `chat_contextual_baloes`. A posição é
  social/decorativa: nunca decide captura, economia ou recompensas.
- **Auditoria de telas/fluxo**: prontidão de lançamento passa a
  **9 itens** (mundo habitado ligado/aguardando redeploy), texto de
  estado real atualizado (18:42), hub/presença/Social ligam ao mapa,
  próxima ação do hub aponta ao mapa. **Bug corrigido no site**:
  `extra` indefinido na Rota Viva da 0.28 (rebentava o `show()` com
  `live_content`) + site anuncia mundo habitado do status.

## Lançamento (kits atualizados, nada cadastrado/pago)

- `docs/topidle-0.29/` (README/checklist/capa/ícone/capturas incl.
  mundo habitado) e `docs/play-store-0.29/` (ficha/assets/capturas).
- `render.yaml` 0.29 com diagnóstico do redeploy; lista exata de push
  em `docs/push-github-0.29.md`.
- Continua do Renan/coordenador: push + redeploy Render, site público,
  cadastro TopIdle + id/segredo só no painel, playtest 2 aparelhos
  (ver o outro no mapa, balão, convites, desligar partilha).

## Testes e builds

Backend Node **61 PASS / 0 FAIL / 1 skip** (deploy repo idem), Godot
**31 testes, 2.913 PASS / 0 FAIL** (novo `v290_test.gd`: 54 checks),
**E2E Godot↔backend local 25/25** (com posição de presença), site
**97 checks**, capturas `227–236-*.png` inspecionadas. APK
`build/android/typemon-online.apk`: **77.767.586 bytes** (+24.928),
versionCode 32, versionName 0.29.0, package `com.typemononline.game`,
permissão única INTERNET, assinatura debug v2+v3 verificada, sha256
`dea529b3d94ccf4f97f97e7a2a00848e2158c229a927f9a99967da0eb341d8dc`.
Web `build/web/`: **83.654.591 bytes** (+24.804).
