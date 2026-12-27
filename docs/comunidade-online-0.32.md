# Comunidade Online Real + Lançamento — 0.32.0 (sprint 18)

## Estado live verificado (só leitura, 2026-12-27 WET)

- 19:21 — `/health` ainda **0.30.0** após o push 0.31.0 `8d37d7c`,
  `/api/community` ainda 404.
- **19:33 — já 0.31.0 live** (uptime 746 s → redeploy ~19:21,
  Postgres, `payments_enabled: false`, Galático online 0):
  `/api/community` **200** (Semana da Exploração, objetivo global
  0/1000, 0 contribuidores reais), `/api/status` com `community` +
  `public_beta.journey=true` + `world_presence.positions=true`,
  Rota Viva `2026-W52`, prémio TopIdle 5 Prismas + 1× Isca,
  `public_site_url: null`, TopIdle por configurar.
  A 0.32.0 fica live após push do deploy repo + redeploy Render
  (confirmar Auto-Deploy=Yes/Branch=main/Root=server no painel, ou
  Manual Deploy → Deploy latest commit) até `/health` dizer 0.32.0,
  `/api/community` responder 200 e `/api/status` trazer `community`
  + `online_community`. Nada disto foi inventado: sem redeploy, o
  cliente diz honestamente que o servidor está atrás.

## Clã online real (backend + cliente)

- Tabelas aditivas `clans`, `clan_members` (um clã por personagem),
  `clan_messages` e `ranked_visibility` (SQLite + Postgres via
  schema comum; nome de clã único case-insensitive via `name_key`).
- `GET /api/clans` (autenticado): clãs reais ordenados por pontos da
  semana + o meu clã; `GET /api/clans/me`; `POST /api/clans`
  (fundar, nome/lema validados sem links/palavras bloqueadas,
  emblema/cor em whitelist); `POST /api/clans/:id/join`
  (aberto/fechado pelo líder, capacidade 30, reenvio idempotente,
  notificação ao líder); `POST /api/clans/leave` (líder transfere
  para o membro mais antigo; último membro dissolve);
  `POST /api/clans/:id/update|kick|transfer` só líder, com
  notificações e auditoria.
- Chat de clã só para membros com a **mesma moderação** do global
  (links recusados, palavrões mascarados, mute, rate limit,
  duplicado travado, bloqueios respeitados).
- **Pontos da semana** do clã/membros derivam das contribuições
  comunitárias reais já enviadas (`community_contributions`, teto
  por personagem) — sem farm novo nem total fictício.
- Cliente (Social → Clã): secção online com meu clã/membros/pontos,
  transferir/remover (confirmação 2 toques), abrir/fechar entradas,
  chat de clã, sair, fundar com nome/emblema/cor/lema do formulário
  e lista de clãs abertos para entrar. Offline/servidor antigo/
  vazio dizem o próximo passo. Clã local/NPC preservado offline.

## Ranked online seguro

- `GET /api/ranked/leaderboard` + `POST /api/ranked/visibility`:
  leaderboard **só com opt-in explícito** (privado por omissão,
  desligável a qualquer momento), só jogadores com jogos PvP reais,
  rating/escalão espelhando a liga local (Bronze→Prisma), posição
  própria e clã do jogador quando existir.
- Rating vem do PvP autoritativo existente: equipas registadas,
  resultado no servidor, **sem Prismas em jogo** e anti-farm de
  máximo 3 jogos com rating/dia por par. Desafiar a partir do
  leaderboard usa esse PvP (confirmação 2 toques no cliente).
- Ranked local contra NPCs nomeados preservado offline.

## Evento comunitário polish + lançamento

- Servidor: `community` ganha `progress_pct`, `remaining` e
  `ends_at` (fim da semana ISO). Cliente: barra ●○ acessível, tua
  contribuição registada, próximo evento em prévia, hub a anunciar
  clã/ranked online reais, auditoria e checklist 0.32.
- Save **v22 aditivo** (`online_community`: intro/opt-in preferido/
  último clã — migração nunca concede nada nem liga visibilidade).
- Site anuncia clã online/ranked opt-in e lê `online_community` do
  status; privacidade/termos cobrem chat de clã e opt-in ranked.
  Kits `docs/topidle-0.32/` + `docs/play-store-0.32/` com capturas
  do clã/ranked. Sem cadastrar/pagar/segredos/URL inventada.
- RGPD: exportação inclui filiação/chat de clã/ranked; apagar conta
  sai dos clãs (liderança transfere/dissolve), apaga chat de clã e
  visibilidade ranked antes de anonimizar.

## Preservado

Save aditivo (v21→v22), contas Galático, menu uma-mão, leilão, VIP
pré-lançamento, Typelog, ultimates, Supremos, online, package
`com.typemononline.game` e assinatura. Sem publicar, sem dinheiro
real/Pix, sem contas externas, arte/textos originais.

## Próximo (ordem do Renan 19:26 WET, registada no roadmap)

GM/concierge + economia Prisma pronta para ativação futura, com
dinheiro real **desligado**: 0.33.0 painel GM seguro (RBAC, logs
imutáveis, anti-fraude), 0.34.0 ledger Prisma de dupla entrada/
escrow/reembolsos/reconciliação, 0.35.0 pagamento oficial desenhado
atrás de `payments_disabled` (sandbox/mock apenas). Nunca Pix
pessoal nem checkout real ativo; ativação exige regularização
fiscal em Portugal, provedor oficial, termos e decisão expressa
posterior do Renan.

## Limitações honestas

- Clã/ranked online só têm dados reais após redeploy 0.32 **e**
  jogadores reais; capturas 259/260/266 usam dados de exemplo
  injetados só para a UI (assinalado no script de capturas).
- Sem convites de clã fechado nesta versão (líder abre/fecha
  entradas); sem fila de matchmaking ranked (desafio direto via
  leaderboard/presença, resultado autoritativo).
- Push GitHub/redeploy, site público, cadastro TopIdle, Play Store
  e playtest com jogadores reais continuam do Renan/coordenador.

## Validação 0.32.0

Backend Node 66 PASS / 0 FAIL / 1 skip (deploy repo idem); Godot
34 testes, 3.024 PASS / 0 FAIL; E2E Godot↔backend local 35/35;
site 104 checks; capturas 257–266 inspecionadas. APK
`build/android/typemon-online.apk`: 77.821.353 bytes, versionCode
35, versionName 0.32.0, package `com.typemononline.game`, só
INTERNET, assinatura debug v2+v3, sha256
`14aa2a430af28b8353d48cb9e4eb92dee269893b07bc1997eeff6234b9db9282`.
Web `build/web/`: 83.707.215 bytes. Push: lista exata de 92
ficheiros de texto em `docs/push-github-0.32.md` (não pushado aqui).
