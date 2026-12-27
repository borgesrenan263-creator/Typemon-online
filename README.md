# Typemon Online 0.35.0 (pagamentos desenhados sandbox/mock) — Godot 4 + APK instalável

Versão expandida jogável da migração do Typemon Online para uma engine dedicada
(**Godot 4.8-stable**, GDScript, renderer Compatibility). Roda em paralelo à
versão web atual, sem alterar contas, progresso ou dados dela.

Arte, código e textos **originais**. Sem dinheiro real: Prismas são virtuais e
a compra com dinheiro real continua desativada.




### 0.35.0 — Pagamento oficial desenhado (sandbox/mock)
- **Live validado só leitura (2026-12-27 20:19 WET):** já **0.34.0**
  em produção (Postgres, pagamentos desativados, Galático online 0,
  ledger/recompensas ativos). Push+redeploy 0.35.0 pendente do
  coordenador/Renan; confirmar `/health` v0.35.0 +
  `payments_design` no `/api/status`.
- **Dinheiro real DESLIGADO** (`payments_disabled` constante):
  catálogo BRL em breve (Prismas R$ 10/30/60, VIP **R$ 10/7d** e
  **R$ 30/30d**, Fundador **R$ 100**) com preços finais e
  impostos/taxas estimados rotulados, limites 18+/responsável e
  tetos R$ 200/dia e R$ 500/mês, sem loot box paga, sem cash-out
  e sem promessa de ganho. Adaptador genérico de provedor
  desenhado (Stripe/Mercado Pago/PagSeguro só como desenho, sem
  contas/chaves/rede).
- **Ordens/webhook/reversões em sandbox mock local** (só fora de
  produção): estados criada/pendente/paga/expirada/cancelada/
  reembolsada/chargeback, idempotência, expiração Pix desenhada,
  webhook HMAC com anti-replay e idempotência por evento,
  **crédito de Prismas/VIP/Fundador só após webhook confirmado**
  ligado ao ledger (`sys:payment_clearing`), reembolso/chargeback
  com reversão/saldo insuficiente/suspensão de benefícios.
- **GM + cliente:** aba Pagamentos (mock) com ordens, alertas,
  reconciliação provedor↔ledger com ficheiro mock, fecho diário e
  relatórios BRL auditados por papel; Economia → **Loja R$ em
  breve** com catálogo/termos/checklist e botões desativados.
  VIP 7 dias por 10 Prismas e teste de 1 dia continuam; Fundador
  sem grátis e sem compra por Prismas. Termos/privacidade
  (RGPD+LGPD) desenhados e versionados, consentimentos registados,
  sem documentos reais. Save **v25 aditivo**, kits
  `docs/topidle-0.35/` + `docs/play-store-0.35/`, site anuncia
  loja em breve. Detalhe e checklist de ativação para o Renan em
  `docs/pagamentos-0.35.md`. Próximo: **0.36 mapa/biomas/design +
  preparação de lançamento** (rotina do roadmap), sem publicar
  nem dinheiro real sem decisão expressa.

### 0.34.0 — Ledger Prisma + Recompensas
- **Live validado só leitura (2026-12-27 19:54 WET):** já **0.33.0**
  em produção (Postgres, pagamentos desativados, Galático online 0,
  painel GM/tickets ativos). Push+redeploy 0.34.0 pendente do
  coordenador/Renan; confirmar `/health` v0.34.0 + `ledger_rewards`
  no `/api/status`.
- **Ledger Prisma em dupla entrada:** contas emissão/recompensas/
  escrow/tesouraria-taxas/queima + carteira por personagem, cada
  movimento idempotente e balanceado (débitos = créditos), escrow de
  leilão/Market/trades e taxa de 5% registados, anti-duplicação e
  anti-saldo-negativo, abertura dos saldos existentes sem
  perder/duplicar, reconciliação com divergências nomeadas,
  relatórios BRL CSV/JSON no painel GM (só papéis autorizados,
  auditado) e workflow reembolso/chargeback virtual/mock.
  1 Prisma = R$ 1,00 é só referência contabilística, sem resgate.
- **Recompensas (Renan 19:54 WET):** calendário de login de 30 dias
  sem reset por falhar dias — Catchboll comum→rara→épica, moedas
  crescentes, dia 30 = **1 Lendário rank S + 10 Prismas**; presença
  ativa anti-AFK (15/30/60/120/240 min) com prémios melhores quanto
  maior a presença; voto TopIdle passa a dar também 2× Catchboll
  Rara. **VIP 7 dias por 10 Prismas** virtuais dentro do jogo
  (registado no ledger); pacotes R$ 10/7d e R$ 30/30d continuam
  referência de checkout futuro desligado, Fundador só R$ 100 sem
  compra por Prismas e sem dias grátis, VIP teste 1 dia/1x mantém-se.
- Cliente: **Economia → Recompensas** (calendário visual 30 dias,
  presença, voto, VIP-Prismas, offline honesto), save **v24 aditivo**,
  kits `docs/topidle-0.34/` + `docs/play-store-0.34/`, site anuncia
  ledger/recompensas. Dinheiro real continua **DESLIGADO**.
  Detalhe em `docs/ledger-recompensas-0.34.md`. Próximo: **0.35
  pagamento oficial desenhado em sandbox/mock** atrás de
  `payments_disabled`.

### 0.33.0 — GM/Concierge seguro
- **Live validado só leitura (2026-12-27 WET):** 19:36 ainda **0.31.0**;
  **19:37 já 0.32.0** (redeploy entrou, uptime 30 s, Postgres,
  pagamentos desativados, Galático online 0). Push+redeploy 0.33.0
  pendente do coordenador/Renan; confirmar `/health` v0.33.0 +
  `gm/announcements` no `/api/status` e abrir `/admin`.
- **Painel GM web** servido pelo backend em `/admin` (shell sem dados/
  segredos): RBAC owner/gm/moderador/suporte/leitura, sessões admin
  8 h, `ADMIN_TOKEN` só bootstrap owner, dashboard/busca/detalhe,
  moderação ban/mute/flags com motivo+confirmação, recompensas
  virtuais idempotentes com limites por papel, Supremos
  revogar/transferir, cancelar leilão/Market fraudulento com escrow,
  entitlements conceder/revogar, anúncios in-game, tickets
  jogador↔GM, alertas anti-fraude e **auditoria append-only com
  hash-chain** verificável. Cliente: **Conta → Suporte GM**
  (anúncios/tickets), save **v23 aditivo**.
- **Moeda oficial Real brasileiro (BRL/R$)** (Renan 19:43 WET): VIP
  R$ 10/7 dias, R$ 30/30 dias, Fundador R$ 100 — referência.
  **VIP teste grátis 1 dia, uma única vez por conta** (anti-abuso
  backend+cliente); **Fundador sem nenhum dia grátis** (Renan 19:46
  WET); códigos internos não são benefício público. Dinheiro real
  continua **DESLIGADO** (`payments_disabled`, sem Pix/checkout);
  ativação exige regularização fiscal em Portugal, provedor oficial
  Pix/cartão BRL, termos e decisão expressa do Renan. Próximo:
  **0.34 ledger Prisma** em BRL, 0.35 pagamento desenhado sandbox.
- Kits `docs/topidle-0.33/` + `docs/play-store-0.33/`, site anuncia
  suporte GM/BRL, privacidade/termos tickets/auditoria/VIP teste.
  Detalhe em `docs/gm-concierge-0.33.md`.
- Testes: backend Node **74 PASS / 0 FAIL / 1 skip**, Godot
  **35 testes, 3.052 PASS / 0 FAIL** (novo `v330_test.gd`: 25 checks),
  **E2E Godot↔backend local 41/41** (ticket/anúncios/VIP teste),
  site **108 checks**. Capturas `267–279` inspecionadas (painel
  277–278 render com dados de exemplo assinalados, sem browser local;
  tickets/anúncio nas fotos são exemplo de UI). APK
  `build/android/typemon-online.apk`: **77.833.810 bytes**,
  versionCode 36, versionName 0.33.0, package
  `com.typemononline.game`, só INTERNET, assinatura debug v2+v3,
  sha256 `94be78f1b63d2c01bdeb5063026ef6125506bf44666ccf9f926ff601bedb060f`.
  Web `build/web/`: **83.719.283 bytes**.

### 0.32.0 — Comunidade Online Real + Lançamento
- **Live validado só leitura (2026-12-27 WET):** 19:21 ainda **0.30.0**
  após push 0.31.0 `8d37d7c` (`/api/community` 404); **19:33 já
  0.31.0** (redeploy ~19:21, `/health`+`/api/status`+`/api/community`
  200, objetivo global Semana da Exploração 0/1000, 0 contribuidores,
  pagamentos desativados). Diagnóstico em
  `docs/comunidade-online-0.32.md`; `render.yaml` 0.32.
- **Clã online real** (backend + cliente, save **v22 aditivo**):
  tabelas `clans`/`clan_members`/`clan_messages`, fundar/entrar/sair,
  liderança (transferir/remover/abrir-fechar), chat de clã moderado
  como o global, pontos da semana derivados das contribuições
  comunitárias reais dos membros. **Ranked online seguro**:
  leaderboard só com opt-in (`ranked_visibility`), rating do PvP
  autoritativo sem Prismas, anti-farm 3 jogos/dia por par, desafio
  a partir do leaderboard. Evento comunitário polish (barra ●○,
  tua contribuição, próximo evento, progresso/restante/fim no
  servidor). Sem jogadores/clãs/posições fictícias; clã e ranked
  locais/NPC preservados offline. RGPD exporta/apaga clã+ranked.
- **Lançamento**: kits `docs/topidle-0.32/` + `docs/play-store-0.32/`,
  site anuncia clã/ranked e lê `online_community`, privacidade/termos
  do chat de clã e opt-in. Sem cadastrar/pagar/segredos.
- **Próximo (ordem do Renan 19:26 WET)**: GM/concierge + economia
  Prisma 0.33–0.35 com dinheiro real desligado (roadmap).
- Contas Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog,
  ultimates, Supremos, online, package e assinatura preservados.
- Testes: backend Node **66 PASS / 0 FAIL / 1 skip** (deploy repo
  idem), Godot **34 testes, 3.024 PASS / 0 FAIL** (novo
  `v320_test.gd`: 31 checks), **E2E Godot↔backend local 35/35**
  (clã/chat de clã/ranked opt-in), site **104 checks**.
  Capturas `257-266-*.png` inspecionadas (clã/ranked nas fotos usam
  dados de exemplo injetados só para a UI). APK
  `build/android/typemon-online.apk`: **77.821.353 bytes**,
  versionCode 35, versionName 0.32.0, package
  `com.typemononline.game`, permissão única INTERNET, assinatura debug
  v2+v3 verificada, sha256
  `14aa2a430af28b8353d48cb9e4eb92dee269893b07bc1997eeff6234b9db9282`.
  Web `build/web/`: **83.707.215 bytes**.

### 0.31.0 — Beta Público Vivo + Comunidade
- **Live validado só leitura (2026-12-27 WET):** 19:08 ainda **0.29.0**
  após push 0.30.0 `4e73772`; **19:10 já 0.30.0** (uptime 70 s →
  redeploy ~19:09, `/health`+`/api/status` 200,
  `public_beta.journey=true`, mundo habitado, Rota Viva, prémio
  TopIdle, pagamentos desativados). Diagnóstico em
  `docs/beta-publico-vivo-0.31.md`; `render.yaml` 0.31.
- **Comunidade viva** (`community_system.gd`, save **v21 aditivo**):
  evento comunitário semanal (4 em rotação: capturas/vitórias/
  exploração/colheita) por delta real das estatísticas, 3 patamares
  pessoais idempotentes com entrega automática na virada (sem FOMO),
  hub com clã local/ranked local/temporada/Rota Viva/mundo habitado,
  próxima melhor ação, auditoria e checklist beta público vivo.
  Backend com tabela aditiva `community_contributions`,
  `GET /api/community`, `POST /api/community/contribute` autenticado
  e idempotente (máximo por personagem/semana com teto) e bloco
  `community` no `/api/status` — **objetivo global real** agregado de
  treinadores reais; offline/servidor antigo diz «por confirmar».
- **Lançamento**: kits `docs/topidle-0.31/` + `docs/play-store-0.31/`,
  site anuncia a comunidade e lê o objetivo global do status,
  privacidade da contribuição agregada. Sem cadastrar/pagar/segredos.
- Contas Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog,
  ultimates, Supremos, online, package e assinatura preservados.
- Testes: backend Node **62 PASS / 0 FAIL / 1 skip** (deploy repo
  idem), Godot **33 testes, 2.993 PASS / 0 FAIL** (novo
  `v310_test.gd`: 41 checks), **E2E Godot↔backend local 29/29**
  (com contribuição comunitária idempotente), site **101 checks**.
  Capturas `247-256-*.png` inspecionadas (total global na foto 249 é
  exemplo injetado para a UI). APK
  `build/android/typemon-online.apk`: **77.800.692 bytes**,
  versionCode 34, versionName 0.31.0, package
  `com.typemononline.game`, permissão única INTERNET, assinatura debug
  v2+v3 verificada, sha256
  `3e01275a58ea96b1c4e68d6d3c294b93ded80d7421dd6ef443c153e328966110`.
  Web `build/web/`: **83.689.683 bytes**. Push GitHub/redeploy 0.31.0
  (`docs/push-github-0.31.md`), site público, cadastro TopIdle e
  playtest com jogadores reais continuam do Renan/coordenador.
  Detalhe em `docs/beta-publico-vivo-0.31.md`.

### 0.30.0 — Lançamento Público Pronto 1.0-beta
- **Live validado só leitura (2026-12-27 WET):** 18:55 ainda **0.28.0**
  após push 0.29.0 `4fa9657`; **19:02 já 0.29.0** (uptime 429 s →
  redeploy ~18:55, `/health`+`/api/status` 200,
  `world_presence.positions=true`, Rota Viva, prémio TopIdle,
  pagamentos desativados). Diagnóstico em
  `docs/lancamento-publico-0.30.md`; `render.yaml` 0.30.
- **Jornada de estreia 1.0-beta** (`public_beta_system.gd`, save
  **v20 aditivo**): 8 marcos do progresso real (professor, primeira
  captura, equipa de 3, primeiro ginásio, explorar, Rota Viva, conta
  Galático, mundo habitado), próxima melhor ação na página e no
  lobby, recompensa única por marco sem FOMO, veteranos sem repetir
  tutorial, ajuda nova. Backend com `public_beta` no `/api/status`;
  prontidão de lançamento **10 itens** + checklist 1.0-beta.
- **Auditoria minuciosa**: uma-mão/acessibilidade/performance/
  feedback/legendas/vazios/erros legíveis no jogo a partir das
  definições reais; lobby compactado (atalhos + Entrar visíveis a
  1560×720). Kits `docs/topidle-0.30/` + `docs/play-store-0.30/`,
  site anuncia a jornada. Sem cadastrar/pagar/segredos/URL inventada.
- Contas Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog,
  ultimates, Supremos, online, package e assinatura preservados.
- Testes: backend Node **61 PASS / 0 FAIL / 1 skip** (deploy repo
  idem), Godot **32 testes, 2.952 PASS / 0 FAIL** (novo
  `v300_test.gd`: 39 checks), **E2E Godot↔backend local 26/26**, site
  **99 checks**. Capturas `237-246-*.png` inspecionadas. APK
  `build/android/typemon-online.apk`: **77.784.141 bytes**,
  versionCode 33, versionName 0.30.0, package
  `com.typemononline.game`, permissão única INTERNET, assinatura debug
  v2+v3 verificada, sha256
  `e23a669607a6ed956d6608f097edce8654e87118f237b08a94a8df65815620f8`.
  Web `build/web/`: **83.670.979 bytes**. Push GitHub/redeploy 0.30.0
  (`docs/push-github-0.30.md`), site público, cadastro TopIdle e
  playtest novo jogador/2 aparelhos continuam do Renan/coordenador.
  Detalhe em `docs/lancamento-publico-0.30.md`.

### 0.29.0 — Mundo Online Habitado + Lançamento
- **Live validado só leitura (2026-12-27 WET):** 18:42 ainda **0.27.0**
  após push 0.28.0 `9f001de`; **18:50 já 0.28.0** (`/health`+
  `/api/status` 200, uptime 457 s, Postgres, Rota Viva Floresta
  Prisma, prémio TopIdle, pagamentos desativados) — redeploy entrou
  ~18:42 atrasado. Diagnóstico em `docs/mundo-habitado-0.29.md`;
  `render.yaml` 0.29 com `branch: main` + `autoDeploy: true`.
- **Mundo habitado** (`world_presence_system.gd` +
  `remote_players_layer.gd`, save **v19 aditivo**): treinadores reais
  no mapa com posição consentida (heartbeat 30 s, TTL 90 s, clamped,
  atividade em whitelist; sem partilha/cliente antigo fica na lista,
  **nenhum jogador fictício**, NPCs identificados), placas
  ●/◐/○+nome+atividade acessíveis, culling por distância/qualidade
  (8/16/24, +N honesto), interpolação, minimapa, botão HUD 👥 Perto,
  tocar no treinador abre convites PvP amigável/troca (2 toques/dupla
  confirmação), chat contextual + balões, privacidade/performance/
  aviso de chegada, poll silencioso 15 s. Backend com colunas
  aditivas `presence.pos_x/pos_y/activity` (SQLite+Postgres) e
  `world_presence` no `/api/status`; posição nunca decide
  captura/economia.
- **Lançamento**: prontidão 9 itens, kits `docs/topidle-0.29/` +
  `docs/play-store-0.29/`, site anuncia mundo habitado e corrige bug
  `extra` da 0.28, privacidade da posição consentida. Sem
  cadastrar/pagar/segredos/URL inventada.
- Contas Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog,
  ultimates, Supremos, online, package e assinatura preservados.
- Testes: backend Node **61 PASS / 0 FAIL / 1 skip** (deploy repo
  idem), Godot **31 testes, 2.913 PASS / 0 FAIL** (novo
  `v290_test.gd`: 54 checks), **E2E Godot↔backend local 25/25** (com
  posição de presença), site **97 checks**. Capturas `227-236-*.png`
  inspecionadas. APK `build/android/typemon-online.apk`:
  **77.767.586 bytes**, versionCode 32, versionName 0.29.0, package
  `com.typemononline.game`, permissão única INTERNET, assinatura debug
  v2+v3 verificada, sha256 `dea529b3d94ccf4f97f97e7a2a00848e2158c229a927f9a99967da0eb341d8dc`. Web `build/web/`:
  **83.654.591 bytes**. Push GitHub/redeploy 0.29.0 (76 ficheiros,
  `docs/push-github-0.29.md`), site público, cadastro TopIdle e
  playtest 2 aparelhos continuam do Renan/coordenador. Detalhe em
  `docs/mundo-habitado-0.29.md`.

### 0.28.0 — Conteúdo Vivo (Rota Viva) + Lançamento TopIdle Pronto
- **Live validado só leitura (2026-12-27 WET):** 18:30 ainda **0.26.0**
  após push 0.27.0 `051d3d1`; **18:37 já 0.27.0** (`/health`+
  `/api/status` 200, Postgres, captura oficial, social, prémio TopIdle,
  pagamentos desativados) — redeploy entrou atrasado (~18:31).
  Diagnóstico autoDeploy/painel em
  `docs/conteudo-vivo-topidle-0.28.md`; `render.yaml` 0.28 com
  `branch: main` + `autoDeploy: true`.
- **Rota Viva Prisma semanal** (`live_content_system.gd`, save **v18
  aditivo**): bioma em destaque rotativo (6 biomas, ciclo de 6
  semanas), 6 NPCs guias originais com presente semanal, 3 missões
  calmas por delta real, coleção permanente do bioma (marcos 2/5/8
  famílias) e diário de campo — **sem FOMO** (entrega automática na
  virada, salto sem dívida, relógio recuado seguro). Menu Jogar +
  lobby + Objetivos + ajuda ligados; balanceamento simulado
  (`tests/live_balance_sim.gd`): teto 1.400–1.900 moedas + 6–8
  Prismas/semana, ciclo 9.900 + 42.
- **TopIdle pronto a cadastrar**: prontidão de lançamento (8 itens,
  estado real) em Social → Lançamento, kit `docs/topidle-0.28/` +
  `docs/play-store-0.28/`, site anuncia a rota da semana via
  `live_content` do `/api/status`, backend com `live_content` +
  features novas. Sem cadastrar/pagar/segredos/URL inventada.
- **Auditoria de telas**: versão dinâmica no login, Rota Viva visível
  sem scroll, lobby compactado, identificador de voto só com botão
  ligado, feedback/legendas e estados vazios úteis na rota.
- Contas Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog,
  ultimates, Supremos, online, package e assinatura preservados.
- Testes: backend Node **60 PASS / 0 FAIL / 1 skip** (deploy repo
  idem), Godot **30 testes, 2.859 PASS / 0 FAIL** (novo `v280_test.gd`:
  89 checks), **E2E Godot↔backend local 24/24**, site **93 checks**.
  Capturas `217-226-*.png` inspecionadas. APK
  `build/android/typemon-online.apk`: **77.742.658 bytes** (+24.749),
  versionCode 31, versionName 0.28.0, package
  `com.typemononline.game`, permissão única INTERNET, assinatura debug
  v2+v3 verificada, sha256
  `4ff3d18772789b876ef3eb9eaaeca649a816495b80009f90586bb45a32efeaf3`.
  Web `build/web/`: **83.629.787 bytes** (+22.836). Push GitHub/
  redeploy 0.28.0 (72 ficheiros, `docs/push-github-0.28.md`), site
  público, cadastro TopIdle e playtest 2 aparelhos continuam do
  Renan/coordenador. Detalhe em `docs/conteudo-vivo-topidle-0.28.md`.

### 0.27.0 — Lançamento TopIdle + Online Social Polish
- **Live validado só leitura (2026-12-27 WET):** 18:07 ainda **0.25.0**
  após push 0.26.0 `2ca5753`; **18:10–18:12 já 0.26.0** (`/health`+
  `/api/status` 200, Postgres, captura oficial, pagamentos desativados,
  TopIdle por configurar) — redeploy entrou durante o sprint.
  Diagnóstico autoDeploy/painel em
  `docs/lancamento-topidle-social-0.27.md`; `render.yaml` 0.27 com
  `branch: main` + `autoDeploy: true`.
- **TopIdle kit final** (`docs/topidle-0.27/`): URL oficial backend
  https://typemon-online-server.onrender.com, prémio virtual
  5 Prismas + 1× Isca Prisma via webhook assinado, checklist cadastro,
  site público configurável (`site/config.js`), checklist 6 passos no
  jogo e bugfix do identificador de voto (só `character_id` online).
  Sem cadastrar/pagar/segredos.
- **Social polish** (`social_system.gd`, save **v17 aditivo**): hub com
  próxima ação/badges/preferências, presença por bioma PT, chat com
  frases rápidas/contador/validação, PvP/trocas/Market/notificações
  com estados vazios úteis, expirações, nomes PT e atalhos,
  **confirmação em 2 toques** nas ações de economia/social, fetch por
  página + throttle (12→2–5 pedidos, cold start/bateria), feedback/
  legendas e erro com próximo passo. Backend `/api/status` com
  `social` + `topidle.reward`.
- Contas Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog,
  ultimates, Supremos, online, package e assinatura preservados.
- Testes: backend Node **60 PASS / 0 FAIL / 1 skip** (deploy repo
  idem), Godot **29 testes, 2.770 PASS / 0 FAIL** (novo `v270_test.gd`:
  60 checks), **E2E Godot↔backend local 24/24**, site **91 checks**.
  Capturas `207-216-*.png` inspecionadas. APK
  `build/android/typemon-online.apk`: **77.717.909 bytes** (+16.545),
  versionCode 30, versionName 0.27.0, package
  `com.typemononline.game`, permissão única INTERNET, assinatura debug
  v2+v3 verificada, sha256
  `c8f7e5c9b64bb6662e8748b6ce4c43c6af996bb37d9975c079695897707d8f34`.
  Web `build/web/`: **83.606.951 bytes** (+18.108). Push GitHub/
  redeploy 0.27.0 (68 ficheiros, `docs/push-github-0.27.md`), site
  público, cadastro TopIdle e playtest 2 aparelhos continuam do
  Renan/coordenador. Detalhe em
  `docs/lancamento-topidle-social-0.27.md`.

### 0.26.0 — Online Público Validado + Polish de Lançamento
- **Live validado só leitura (2026-12-27):** 17:53 WET `/health` ainda
  0.11.0 e `/api/status` 404; **17:58 já 0.25.0** (`/api/status` 200,
  Postgres, captura oficial ligada, pagamentos desativados, TopIdle
  por configurar) — o redeploy do commit `ae56c1a` entrou durante o
  sprint. Diagnóstico/correção Render em `docs/online-publico-0.26.md`;
  `render.yaml` com `branch: main` + `autoDeploy: true` explícitos.
- **Cliente honesto com servidor atrás:** compatibilidade de versão
  (atual/antigo/manutenção/desconhecido, distinguindo <0.24 sem
  captura oficial de 0.24/0.25 já com captura), fallback `/health`,
  cold start Render (timeout 50 s, texto de espera, erro explicado),
  onboarding online em 4 passos no hub/Lançamento e botão Verificar
  servidor sem sessão. Save **v16 aditivo**.
- **Site corrigido:** fim do `vundefined` com `/api/status` 404 —
  fallback `/health`, aviso de versão real e retry de cold start
  (8/16/24 s). Imagens do site e do README GitHub em **SVG original
  leve** (`tools/generate_svg_assets.py`): push só-texto sem imagens
  quebradas; lista exata de 64 ficheiros em `docs/push-github-0.26.md`.
- Backend `/api/status` com `min_client_version`/`features`/
  `cold_start_note`; kits `docs/topidle-0.26/` e `docs/play-store-0.26/`.
- Contas Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog,
  ultimates, Supremos, online, package e assinatura preservados.
- Testes: backend Node **60 PASS / 0 FAIL / 1 skip** (deploy repo
  idem), Godot ****28 testes, 2.710 PASS / 0 FAIL** (novo `v260_test.gd`: 36 checks)**, **E2E Godot↔backend local 24/24**, site
  **84 checks**. Capturas `199-206-*.png` inspecionadas. APK
  `build/android/typemon-online.apk`: **77.701.364 bytes**,
  versionCode 29, versionName 0.26.0, package
  `com.typemononline.game`, permissão única INTERNET, assinatura debug
  v2+v3 verificada, sha256 `595be5cafb124ba7b41b573aae730d805b6dbd586505fcfc4c153a1b741f02c3`.
  Web `build/web/`: **83.588.843 bytes**. Push GitHub/redeploy
  0.26.0, cadastro TopIdle e playtest 2 aparelhos continuam do
  Renan/coordenador. Detalhe em `docs/online-publico-0.26.md`.

### 0.25.0 — Polimento de Lançamento + Retenção sem FOMO + Servidor LIVE
- **Auditoria início→fim** (login/lobby/mundo/batalha/captura/menu/
  economia/social/online/beta): textos PT-PT normalizados, lobby
  compactado com atalhos 🏆 Objetivos/❓ Ajuda, barras de progresso
  legíveis, feedback/legendas ao reclamar.
- **Retenção sem FOMO** (`retention_system.gd`, Jogar → 🏆 Objetivos):
  4 objetivos semanais determinísticos por semana ISO com entrega
  automática na virada, 9 conquistas × 3 marcos, coleções
  (espécies/famílias/biomas/tipos/ranks S+) da coleção real — tudo
  idempotente. **Tutorial guiado pulável** (6 passos) + ajuda
  contextual (10 temas) em Conta → ❓ Ajuda. Save **v15 aditivo**.
- **Servidor Galático oficial LIVE** (Neon + Render, criado pelo
  Renan): https://typemon-online-server.onrender.com pré-preenchido
  no login (campo editável; limpar = modo local honesto). Health
  verificado só leitura: ok, Postgres, ainda pacote 0.11.0 até ao
  push do deploy repo 0.25.0. Site com `apiUrl` oficial; kits
  `docs/topidle-0.25/` e `docs/play-store-0.25/` com capturas reais;
  deploy repo profissional (README com capa/screenshots, CHANGELOG,
  LICENSE, .gitignore) pronto para push — sem segredos.
- Contas Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog,
  ultimates, Supremos, online, package e assinatura preservados.
- Testes: backend Node **60 PASS / 0 FAIL / 1 skip** (deploy repo
  idem), Godot **27 testes, 2.674 PASS / 0 FAIL** (novo `v250_test.gd`:
  37 checks), **E2E Godot↔backend local 24/24**, site **74 checks**.
  Capturas `188-198-*.png` inspecionadas. APK
  `build/android/typemon-online.apk`: **77.693.172 bytes** (+24.743 vs
  0.24.0), versionCode 28, versionName 0.25.0, package
  `com.typemononline.game`, permissão única INTERNET, assinatura debug
  v2+v3 verificada, sha256
  `81ef24ad1a5b1199d661cfd47b024c77927baeb415cae6bad87d073047cf68ca`.
  Web `build/web/`: **83.582.747 bytes** (+25.552). Push GitHub/
  redeploy, cadastro TopIdle e playtest real continuam do Renan/
  coordenador. Detalhe em `docs/polimento-retencao-0.25.md`.

### 0.24.0 — Lançamento Online Pronto (sem publicar/criar contas)
- **Captura no mundo ligada ao encontro oficial** quando online: o
  servidor Galático rola espécie/rank/shiny/nível **e cada tentativa de
  Catchboll** (idempotente, máx. 20/encontro, Catchboll só gasta com a
  resposta); capturado entra **verificado** e o **Supremo** reclama o
  serial global atomicamente na captura (esgotado = sem serial, dito).
  **Fallback local honesto** sem servidor/erro (prompt/toast/legenda
  dizem não verificado) e **caça automática segura** (para sem
  confirmação, nunca gasta em encontro fingido). Bónus locais
  (isca/Brilho/VIP) não alteram o sorteio oficial. Página nova
  Social → 🚀 Lançamento online; save **v14 aditivo**.
- **Página oficial web local pronta para hospedar** (`site/`, ~514 KB):
  landing com capa/capturas originais, Jogar/APK/Votar TopIdle
  **configuráveis** em `site/config.js` (vazios = desativados, nenhum
  URL inventado), estado ao vivo via `GET /api/status`,
  privacidade/termos, SEO/Open Graph/Twitter/JSON-LD, manifest/robots/
  headers, acessível (skip link, foco, reduced-motion, sem rastreio).
- **Backend de lançamento**: `/api/status` público sem segredos,
  `/api/admin/metrics` só admin, `MAINTENANCE_MODE`, headers
  (CSP/Permissions/CORP/HSTS), CORS e rate limits (global + encontros/
  tentativas), carga local moderada medida (216 pedidos, 0 erros,
  ~322 req/s, p95 257 ms em SQLite local). `render.yaml` com backend +
  site estático; checklist/domínio/Render/Neon/TopIdle, monitoramento/
  backup/runbook em `docs/lancamento-online-0.24.md`; deploy repo
  sincronizado e testado. **Sem publicar, sem contas, sem pagar.**
- Contas Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog,
  ultimates, Supremos, online, package e assinatura preservados.
- Testes: backend Node **60 PASS / 0 FAIL / 1 skip** (novo
  `launch.test.js`; deploy repo idem), Godot **26 testes,
  2.637 PASS / 0 FAIL** (novo `v240_test.gd`: 23 checks), **E2E
  Godot↔backend local 24/24**, site **74 checks**. Capturas
  `179-187-*.png` inspecionadas (site em preview local rotulado;
  Chromium headless bloqueado neste ambiente). APK
  `build/android/typemon-online.apk`: **77.668.429 bytes** (+12.449 vs
  0.23.0), versionCode 27, versionName 0.24.0, package
  `com.typemononline.game`, permissão única INTERNET, assinatura debug
  v2+v3 verificada, sha256
  `33dc717f9f06f3684d70239e77805bd065bda65a6096cd58072418f409506d8c`.
  Web `build/web/`: **83.557.195 bytes** (+13.436). Deploy/online
  público, domínio, cadastro TopIdle e playtest real continuam do Renan.

### 0.23.0 — Temporada Prisma + Redesenho das Espécies Fracas + TopIdle preparado
- **Redesenho das 8 espécies fracas da auditoria 0.20** (arte pintada
  original, normal/shiny/animação/silhueta, IDs/save preservados):
  estrel2/estrel3 deixam de ler caranguejo (estrelas de 5 braços),
  cinza nasce fénix bebé do ovo de brasa, cristal2 ganha rosto
  adormecido, relam3 vira dragão de tempestade em espiral, sal/glac
  deixam de ser cubos e crist3 ganha 8 pernas legíveis. Pipeline
  `tools/redesign_species_v230.py`, métricas em
  `docs/auditoria-redesenho-0.23.json`, antes/depois em
  `build/screenshots/contact-0.23/redesenho-antes-depois.png`.
- **Temporada Prisma local sem FOMO** (Jogar → Temporada Prisma):
  4 temas mensais (Brisa/Verdante/Ígnea/Glacial), biomas/famílias em
  destaque, 8 missões idempotentes por delta de estatísticas,
  presente do NPC decorador, coleção temporária, decoração cosmética
  da cidade/biomas e entrega automática de recompensas completas na
  virada (salto de meses sem dívida, relógio recuado seguro).
- **Clã local honesto + Ranked local** (Social): clã com nome/emblema/
  bandeira na praça e 5 companheiros NPC identificados (nunca
  fingidos jogadores), contribuição do jogo real; liga ranked contra
  8 treinadores NPC, rating Elo suave, escalões Bronze–Prisma,
  recompensa por escalão/temporada, sem captura nem Prismas em jogo.
  Catchboll agora visivelmente desativada com treinador.
- **TopIdle preparado, sem publicar** (pedido do Renan): kit de
  listagem PT + checklist Render/Neon/web/TopIdle em
  `docs/topidle-0.23/`; backend `POST /api/webhooks/topidle` conforme
  https://topidle.com/integracao.html (assinatura HMAC-SHA256,
  `eventId` idempotente/409, `vote.test` sem prêmio, 503 sem segredo)
  com prêmio virtual de 5 Prismas + 1× Isca Prisma reclamável em
  Social → Votar no TopIdle (botão configurável, desativado sem id
  cadastrado — nenhum URL inventado, nenhum plano pago).
- Save **v13 aditivo** (migração não concede nada); contas Galático,
  menu uma-mão, leilão, VIP pré-lançamento, Typelog, ultimates,
  Supremos, online, package e assinatura preservados.
- Testes: backend Node **55 PASS / 0 FAIL / 1 skip** (novo
  `topidle.test.js`; deploy repo idem), Godot **25 testes,
  2.614 PASS / 0 FAIL** (novo `v230_test.gd`: 134 checks) e **E2E
  Godot↔backend local 23/23**. Capturas `167-178-*.png` inspecionadas;
  detalhe em `docs/temporada-prisma-0.23.md`.
  APK `build/android/typemon-online.apk`: **77.655.980 bytes**
  (−12.127 vs 0.22.0), versionCode 26, versionName 0.23.0,
  package `com.typemononline.game`, permissão única INTERNET,
  assinatura debug v2+v3 verificada, sha256
  `e1235271343cb0f563a411ac261c6a41ce11ad595fa3b5fe82383d84598f7f7e`.
  Web `build/web/`: **83.543.759 bytes** (−11.684). Playtest em
  aparelho real, deploy/online público e cadastro TopIdle continuam
  do Renan.

### 0.22.0 — Beta fechado pronto + Qualidade/Performance/APK (Fases 8/9)
- **Beta fechado no jogo** (Menu → Conta → 🧪 Beta fechado, uma-mão):
  feedback local exportável (categoria/gravidade, validação, contexto
  sem PII, e-mails/links mascarados, teto 50, copiar+ficheiro),
  **telemetria mínima só com consentimento** (desligada por padrão,
  contadores agregados de lista fechada, desligar apaga), privacidade/
  RGPD + termos do beta legíveis (rascunho), **Os meus dados**
  (inventário, exportar JSON/backup do save, importar com checksum e
  confirmação dupla, apagar feedback/telemetria/tudo local) e
  diagnóstico de qualidade (auditoria, integridade, verificação rápida).
- **Backend RGPD 0.22.0**: `GET /api/me/data-export` (portabilidade sem
  segredos) e `POST /api/me/delete-account` (palavra-passe+confirmação,
  bloqueia com economia ativa, anonimiza conta/chat/sessões/save).
  Cliente liga exportar/apagar conta quando online no Galático.
- **Crash-safety do save v12 aditivo**: 3 backups rotativos, `.tmp`
  verificado por checksum antes do rename, recuperação com aviso,
  relatório de integridade, export/import. Contas Galático, menu
  uma-mão, leilão, VIP pré-lançamento, Typelog, ultimates, Supremos,
  online, package e assinatura preservados.
- **APK/web muito mais leves sem perder qualidade visível**: import da
  arte de espécies/animação/biomas lossless → lossy q0,85 (PSNR médio
  42 dB em amostra), manifest fora do pacote, poupança de bateria
  30 fps, vibração opcional e alvos de toque maiores (desligados por
  padrão). **Preparação Play Store só local** (`docs/play-store-0.22/`:
  ficha, classificação/data-safety em rascunho, checklist, ícone 512,
  feature graphic e 8 screenshots) — sem conta/keystore/AAB/publicar.
- Testes: backend Node **53 PASS / 0 FAIL / 1 skip** (novo
  `beta-privacy.test.js`; deploy repo idem), Godot **24 testes,
  2.480 PASS / 0 FAIL** (novo `v220_test.gd`: 56 checks) e **E2E
  Godot↔backend local 23/23** (com exportação RGPD). Capturas
  `155-166-*.png` inspecionadas; detalhe em `docs/beta-qualidade-0.22.md`.
  APK `build/android/typemon-online.apk`: **77.668.107 bytes**
  (−27.828.157 vs 0.21.0, −26%), versionCode 25, versionName 0.22.0,
  package `com.typemononline.game`, permissão única INTERNET,
  assinatura debug v2+v3 verificada, sha256
  `d68c784d69ef3421e58a3d0868f5356c0c93e7175bb24730178eb564afaa87fa`.
  Web `build/web/`: **83.555.443 bytes** (−27.885.436). Playtest em
  aparelho real, deploy/online público e publicação continuam do Renan.

### 0.21.0 — Backend/Online pronto para Render/Neon + Economia segura (Fases 5/6)
- **API autoritativa reforçada**: catálogo oficial anti-forja (180 espécies,
  `server/src/catalog.js`), encontros rolados pelo servidor que criam Typemon
  **verificados** (reportados/importados ficam fora da economia), carteira
  ledger onde o cliente só debita (crédito só do servidor, 403+flag),
  inventário idem, PATCH sem mudar espécie/rank/shiny, importação única do
  save local com tetos (5.000 Prismas virtuais) e auditoria.
- **Online real no backend e no cliente** (quando servidor configurado):
  presença Galático (heartbeat/TTL), chat moderado (links fora, palavrões
  mascarados, anti-spam, denúncia/bloqueio/mute), PvP amigável resolvido no
  servidor com rating anti-farm e sem Prismas, trocas com **dupla
  confirmação** e escrow, notificações gerais e resumo `/api/me/online`.
- **Market entre jogadores** preço fixo com escrow e taxa **5%** em Prismas
  virtuais para a Tesouraria; leilão só com verificados, limites anti-abuso
  e **anti-snipe** (lance nos últimos 120s estende); idempotência e
  concorrência seguras (só um comprador vence); ban/auditoria/segurança;
  Postgres/SQLite com paridade de schema e migrações aditivas.
- **Pacote deploy Render/Neon atualizado** (`render.yaml`,
  `deploy/typemon-online-repo/` limpo e testado, guia
  `docs/hospedagem-render.md`): health/servers Galático com online real e
  planetas "em breve" sem população fictícia. **Sem criar contas/hosting,
  sem URL inventada, sem pagamentos** — deploy é do Renan com o login dele.
- **UI online honesta** (Menu → Social → Online Galático, uma-mão):
  estados offline/conectando/erro/vazio distintos e explicados, presença/
  chat/PvP/trocas/Market/notificações, cliente API com fila (fim do "busy"),
  erros normalizados, latência e legendas. Save aditivo, contas Galático,
  menu uma-mão, leilão local, VIP pré-lançamento, Typelog, ultimates,
  Supremos, package e assinatura preservados. Sem publicar/dinheiro real.
- Testes: backend Node **52 PASS / 0 FAIL / 1 skip** (Postgres real exige
  `TEST_DATABASE_URL`; novo `online-economy.test.js` com 10 testes), Godot
  **23 testes, 2.424 PASS / 0 FAIL** (novo `v210_test.gd`: 55 checks) e
  **E2E Godot↔backend local 22/22** (health→registo→presença→chat→encontro
  oficial→importação→Market→anti-forja→logout). Capturas `144-154-*.png`
  inspecionadas; detalhe em `docs/backend-online-0.21.md`.
  APK `build/android/typemon-online.apk`: **105.496.264 bytes** (+20.480 vs
  0.20.0), versionCode 24, versionName 0.21.0, package
  `com.typemononline.game`, permissão única INTERNET, assinatura debug
  v2+v3 verificada, sha256
  `4f09e30c07e91e1c9827778a86ed2381300f8d50cc9e20fecf1da44c12ac1973`.
  Web `build/web/`: **111.440.879 bytes** (+20.896). Playtest em aparelho
  real e online em rede pública continuam pendentes do deploy do Renan.

### 0.20.0 — Arte e Espécies Premium (Fase 1 restante)
- **Auditoria família a família das 60 famílias/180 espécies** (normal +
  shiny + animação) com 18 folhas de contato novas
  (`build/screenshots/contact-0.20/`: normal/shiny/silhueta × 6 biomas) e
  métricas em `docs/auditoria-arte-0.20.json`: franja magenta de recorte
  média 0,341 → 0,017, ~197 mil px de fragmentos soltos removidos, escala
  evolutiva normalizada por estágio (292/326/352 px, igual no shiny e nos
  8 frames), sombras levantadas em 31 espécies escuras e contorno suave
  para leitura em card/mundo — arte total −152 KB apesar das melhorias.
- **Locomoção com amplitude por família** (voar/planar/nadar/rastejar/
  saltar/flutuar/passo, com exceções pensadas): parceiro, batalha,
  ambientes, card de captura e Typelog partilham a pose; "reduzir
  efeitos" amortece. Typelog mostra o modo de locomoção.
- **15 retratos únicos originais** de NPCs/líderes/rival/Campeã (antes
  4 SVGs reutilizados com tint) no mundo, diálogo, cutscene e registo.
- **71 ícones pintados de itens** no Market, mochila e seletor de itens
  de batalha; **6 roupas do personagem** por bioma em Ajustes (save
  aditivo). Auditoria de ecrã: sprites de batalha já não ficam tapados
  pelos cards de HP (arena/cards/escalas corrigidos).
- Save v11 preservado (só a roupa entra nas definições); contas Galático,
  menu uma-mão, leilão, VIP pré-lançamento, Typelog, ultimates, Supremos,
  package e assinatura intactos. Sem publicar nem dinheiro real.
- Teste novo `tests/v200_test.gd` (315 checks); capturas `129-143-*.png`
  inspecionadas e detalhe em `docs/arte-especies-0.20.md`.
  Suite completa: 22 testes, **2.369 PASS / 0 FAIL** (novo `v200_test.gd`: 315 checks; E2E API fora por exigir servidor próprio). APK `build/android/typemon-online.apk`: **105.475.784 bytes**, versionCode 23, versionName 0.20.0, package `com.typemononline.game`, permissão única INTERNET, assinatura debug v2+v3 verificada, sha256 `b3b3325bcc362fcdfeb03fe9466bf464e348eec8cf07adae8cad5bf2fa6c1a98` (+4,18 MB vs 0.19.0: contorno suave/despill nas 720 artes reduz compressibilidade lossless do import, apesar de a arte-fonte ter encolhido 152 KB; otimização de import lossy fica registada como trabalho futuro). Web `build/web/`: **111.419.983 bytes** (+4,13 MB, mesma causa). Capturas inspecionadas 129–143 + 18 contact sheets em `build/screenshots/contact-0.20/`.
  Playtest em aparelho real continua pendente.

### 0.19.0 — Gameplay, Batalha e Caça (Fase 3)
- **Efeitos secundários claros e reais nos dois lados**: 11 status com
  ícone/descrição/números (DoT, skip sem gastar PP, precisão, dano,
  carga); antes o status do parceiro era só texto. Golpe de status
  passou a aplicar o status.
- **13 combos de tipo** nomeados (+25–35%: Choque Conduzido, Quebra-Gelo,
  Névoa Inflamável…), anunciados no botão antes de escolher, com texto
  flutuante/legenda/som no impacto e guia em Menu → Tipos.
- **Itens de batalha novos** (moedas do jogo): Lente de Precisão, Bateria
  Prisma (+40 Carga), Muralha Prisma, Sino da Sinergia (status a 100%),
  Vento Purificador e Amuleto de Afinidade; **seletor de item** em
  batalha (cancelar não gasta turno, estado vazio explicado).
- **11 Iscas de Tipo** (10 min, 65% dos encontros desse tipo) com
  categoria própria no Market e efeitos ativos na mochila/prompt.
- **Brilho Prisma**: evento shiny temporizado local **sem FOMO** — 1
  carga/dia acumulável até 3, ativa quando quer (15 min, shiny ×8, tipo
  do dia), relógio recuado seguro, nunca gasta Prismas.
- **Torre Prisma**: 20 andares progressivos com guardiões a cada 5,
  recompensa de primeira vitória **idempotente**, repetição só 25% em
  moedas, sem captura e fuga/perda sem castigo.
- **Balanceamento com simulações automáticas documentadas**
  (`tests/balance_sim.gd` → `docs/balanceamento-0.19.md`): espelho,
  vantagem de tipo, rank, combos, torre afinada pelas simulações,
  captura, shiny esperado 1500 → ≈188 e economia.
- Caça automática continua simples/segura: nunca gasta Prismas, não
  entra na torre, não ativa evento/iscas, não usa itens novos e respeita
  configurações/captura (só pontua combos ao escolher golpe).
- Auditoria: grelha de golpes sem transbordo, cards sem corte,
  categorias do Market em grelha, estados vazios/bloqueados explicados.
  Save migra v10 -> v11 aditivo; contas Galático, menu uma-mão, leilão,
  VIP pré-lançamento, Typelog, ultimates, Supremos, package e assinatura
  preservados. Sem publicar nem dinheiro real.
- Teste novo `tests/v190_test.gd` (124 checks); suite local completa de
  21 testes com 2.054 PASS / 0 FAIL (E2E de API fora, exige servidor de
  teste próprio); capturas `117-128-*.png` inspecionadas e detalhe em
  `docs/gameplay-batalha-caca-0.19.md`. APK 101.299.521 bytes
  (versionCode 22); web 107.290.831 bytes. Playtest em aparelho real
  continua pendente.

### 0.18.0 — História, Missões e NPCs (Fase 4)
- **Campanha completa jogável**: prólogo + 6 capítulos por ginásio +
  Capítulo Final com a **Campeã Prisma Aurélia Prisma**, objetivo
  claro no HUD e no lobby, guia sem bloquear a exploração, nível
  recomendado, dica e recompensa idempotente por capítulo.
  **Cutscenes premium originais puláveis** (abertura/vitória, rever em
  Missões, E/Espaço avança, Esc pula).
- **Missões diárias/semanais locais** (3+3 determinísticas por data,
  calendário segunda–domingo, barras de progresso, baseline por
  período): reset seguro com entrega automática de recompensas
  completas na viragem, relógio recuado sem duplicar, salto de dias
  sem acumular — **sem sequências nem FOMO agressivo**.
- **NPCs contextuais** com retrato, ação explícita (fechar nunca
  dispara batalha/loja), presentes idempotentes por capítulo e
  diálogos que mudam com capítulo/noite/HP/recompensas; **rival
  recorrente original Rian Vento** com 4 encontros balanceados e
  revanches; líderes com identidade (lema/cor/retrato/placa no mundo
  conforme o capítulo) e marcadores «!»/«…» por forma.
- **Typelog lore** original única para as 60 famílias + progresso da
  família; **registo de 15 personagens** (NPCs, líderes, rival,
  Campeã) com onde encontrar e citações.
- Auditoria tela/fluxo: página de Missões redesenhada com estados
  vazios/bloqueados/erro, lobby sem transbordo, botão Conversar sem
  corte, legendas sem tapar botões. Save migra v9 -> v10 aditivo;
  contas Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog,
  ultimates, Supremos, package e assinatura preservados. Sem publicar
  nem dinheiro real.
- Teste novo `tests/v180_test.gd` (104 checks); suite local completa de 20 testes com 1.912 PASS / 0 FAIL (E2E de API fora, exige servidor de teste próprio); capturas
  `105-116-*.png` inspecionadas e detalhe em
  `docs/historia-missoes-npcs-0.18.md`. APK 101.266.596 bytes; web 107.258.315
  bytes. Retratos reutilizam as artes de NPC com identidade própria;
  playtest em aparelho real continua pendente.

### 0.17.0 — Áudio Vivo + Acessibilidade Visual + Performance
- **Áudio Vivo 100% sintetizado/original, sem ficheiros de som**:
  temas da cidade, dos 6 biomas e da batalha com variante de noite,
  ambientes por lugar (mar, gotas, rumor, vento, pássaros/grilos),
  crossfade de 1,4 s ao mudar de lugar/dia-noite/batalha e 17 efeitos
  (UI, Catchboll em 3 tempos, evolução, baú, portal, insígnia,
  supremo). Volume e mute independentes para música/efeitos/ambiente
  em Conta → Ajustes → Áudio Vivo, com pré-escuta e cache LRU leve
  (≈1,9 MB no pior caso; geração otimizada ~190 ms/tema neste VM).
- **Acessibilidade visual**: alto contraste opcional em trilhas e
  áreas de encontro (hachurado + marcas), daltonismo
  (padrões/deuteranopia/protanopia/tritanopia) com ícone+padrão por
  bioma no mundo/minimapa, ranks por forma (○ D … ★★★ SSS), tipos com
  ícone+nome+padrão, texto/UI 90–130%, reduzir flashes/tremores e
  legendas visuais dos sons mesmo com o som desligado.
- **Qualidade gráfica** Automática (com histerese)/Baixa/Média/Alta:
  redesenho do mundo/props/minimapa, clima, detalhe, partículas,
  MSAA, culling, Typemon ambientes e caches LRU de animação/áudio
  com diagnóstico — sem mudar encontros, colisões, recompensas ou
  save. Exportações sem testes/geradores/WAV: APK 101.209.093 bytes
  (−194.220 vs 0.16.0) e web 107.198.307 bytes (−190.752).
- Auditoria de ecrãs/fluxos: páginas novas de ajustes com Voltar
  correto, áudio indisponível com estado amigável, apagar save com
  confirmação em dois toques e legenda de batalha sem tapar botões.
- Save migra v8 -> v9 de forma aditiva (definições normalizadas,
  progresso/mute/mão preservados); contas Galático, menu uma-mão,
  leilão, VIP pré-lançamento, Typelog, ultimates, Supremos, package
  e assinatura preservados. Sem publicar nem dinheiro real.
- Teste novo `tests/v170_test.gd` (116 checks); suite local completa
  com 19 testes e 1.824 PASS (E2E de API exige servidor de teste
  próprio); capturas `93-104-*.png` inspecionadas e detalhe em
  `docs/audio-acessibilidade-qualidade-0.17.md`. Áudio medido, ainda
  não ouvido em aparelho real; sem perfil de 60 fps no telemóvel.

### 0.16.0 — Assinatura Viva dos 6 Biomas
- **Floresta:** dossel em primeiro plano ocasional que desvanece perto
  do jogador (nunca tapa a jogabilidade), troncos caídos como pontes
  sobre o riacho e clareiras com círculos de pedras e lanterna.
- **Praia:** maré que sobe/desce devagar (ciclo de 90 s, barcos
  baloiçam com ela), 3 barcos ancorados com boia e farol pequeno nas
  Ruínas da Maré com feixe rotativo noturno.
- **Caverna:** rios de luz entre cristais, anéis de eco a expandir na
  Gruta Cantante com notas de luz e veios de minério (ouro/cobre/
  prisma) nas paredes.
- **Vulcão:** fissuras que respiram luz com brasas, 4 geiseres de
  vapor em ciclo de erupção e obsidiana espelhada junto ao rio de lava.
- **Neve:** aurora noturna presente com cortinas e reflexo no lago,
  aldeia de 3 iglus, pegadas reais que desvanecem e gelo que racha
  (só visual) perto do jogador no Lago Aurora.
- **Céu:** 3 casas-nuvem habitadas, 3 balões à deriva e cascatas das
  ilhas que se desfazem em névoa.
- Tudo orgânico/original, culling e "reduzir efeitos" mantidos;
  colisões/portais/encontros/caça automática e save v8 preservados;
  contas Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog,
  ultimates e Supremos intactos. Padrão permanente do Renan registado:
  equipa minuciosa, auditoria tela a tela/fluxo a fluxo antes de
  fechar cada versão, com foto de cada melhoria.
- Teste `tests/v160_test.gd` (156 checks), capturas `80-92-*.png`
  inspecionadas e detalhe em `docs/assinatura-viva-0.16.md`. Sem
  publicar nem dinheiro real.

### 0.15.0 — Cidade Habitada + Transições + Leitura em Movimento
- **Mercado da praça/canal**: 6 bancas com vendedor, toldo listrado e
  mercadoria que roda a cada ciclo de dia (fruta/flores/tecidos/frascos);
  uma banca fecha em rotação ("VOLTA JÁ"). Varandas com roupa a secar,
  toldos, montras iluminadas, varais, festões, gatos nos telhados/rua,
  pombos na praça e 3 moradores novos com diálogo (Lia, Tomé, Nina).
- **Noite a sério** com iluminação localizada por edifício/banca: janelas
  acesas, poças quentes, lampiões, festões, reflexo no canal e
  vaga-lumes. O relógio passa a mostrar "Noite".
- **6 fronteiras distintas** cidade/biomas (raiz, concha, cristal,
  obsidiana, gelo, nuvem) com gradiente gradual de vegetação/matéria e
  divisas douradas nas aberturas — sem arcos clonados.
- **Leitura em movimento**: orla clara nas avenidas, travessias listradas,
  orla de encontro com anel de contraste, anel de direção no jogador e
  no parceiro, placas com pictograma e minimapa com avenidas/canal/
  POIs descobertos/parceiro/direção/norte.
- Performance: redesenho do mundo a ~30 fps, props a ~20 fps e culling
  por passo nos caminhos; "reduzir efeitos" continua a acalmar tudo.
- Save continua v8 (sem migração nova); contas Galático, VIP/Fundador,
  Supremos, leilão, menu uma-mão, Typelog e ultimates preservados.
- Teste `tests/v150_test.gd` (74 checks), capturas `67-79-*.png`
  inspecionadas (foto de cada melhoria) e detalhe em
  `docs/cidade-habitada-0.15.md`. Sem publicar nem dinheiro real.

### 0.14.0 — Exploração Prisma (viagem rápida + missões)
- **Viagem rápida** entre os 8 POIs descobertos a pé (Menu > Jogar >
  Viagem rápida, também pelo Mapa): cards com ícone/descrição/bioma,
  pista para lugares por descobrir, viagem gratuita com chegada segura,
  paragem da caça automática e contador persistente.
- **Farol dourado** no mundo para POI descoberto (feixe + faíscas);
  por descobrir fica ténue.
- **8 missões de exploração/segredos** com progresso e recompensas
  idempotentes em moedas, Prismas virtuais, Catchboll e itens.
- Save migra v7 -> v8 de forma aditiva, preservando contas Galático,
  personagem, VIP/Fundador, Supremos, leilão, Typelog e ultimates.
- Teste `tests/v140_test.gd`, capturas `64-66-*.png` e detalhe em
  `docs/exploracao-prisma-0.14.md`. Sem publicar nem dinheiro real.

### 0.13.0 — Mundo Vivo (mapa/biomas/design)
- **27 Typemon ambientes** a vaguear na cidade e nos 6 biomas com arte/
  animação reais das espécies do lugar, sombra/brilho suaves, pausas e
  saltinhos; não bloqueiam, não têm colisão e não iniciam batalha.
  Fora da vista ficam invisíveis/parados (culling mobile).
- **Clima por bioma** no mundo: pétalas na cidade, chuva fina na floresta,
  névoa salgada na praia, poeira mineral na caverna, cinza/brasas no
  vulcão, neve com deriva e fitas de vento no céu. “Reduzir efeitos”
  desliga o clima e acalma os ambientes.
- **8 baús secretos** junto a POIs (Clareira, Lago Prisma, Ruínas da Maré,
  Gruta Cantante, Mirante da Cratera, Lago Aurora, Arco-Íris e Canal):
  aproximar abre uma única vez por personagem, com moedas + item/Catchboll,
  aviso, contador de segredos e estado aberto persistente.
- **POIs descobertos** registados no save (x/8) para exploração e futura
  viagem rápida. Save migra v6 -> v7 de forma aditiva, preservando contas,
  personagem, equipa, inventário, VIP/Fundador e progresso.
- **Marcos naturais de transição** entre cidade/biomas e placas de POI com
  fonte que se ajusta ao texto (nomes longos já não transbordam).
- Teste novo `tests/v130_test.gd` (76 checks) e capturas
  `build/screenshots/55-63-*.png` (cidade, 6 biomas, transição e baú).
  Sem publicar, sem dinheiro real, sem contas externas novas.

### 0.12.0 — menu uma-mão e leilão proporcional
- Menu reorganizado para usar com uma mão só: painel responsivo em tela
  cheia (antes fixo em 1040px com 12 abas apertadas no topo), barra de
  categorias no rodapé ao alcance do polegar — **Jogar, Typemon,
  Economia, Social e Conta** — páginas com botões grandes (ícone, nome e
  descrição), cabeçalho com Voltar/Fechar consistentes e sem rolagem
  horizontal em 1280×720, 1560×720, 2400×1080 e 960×720.
- **Mão principal** em Ajustes (direita/esquerda): espelha Voltar/Fechar,
  ordem das categorias e botões frequentes do HUD (Menu, Caça automática,
  Lobby, Conversar). Joystick flutuante intacto.
- Leilão com dimensões proporcionais: cards ocupam a largura útil com
  minifoto animada, especificações legíveis, moldura rank/raridade,
  vendedor/tempo/lance/compra imediata e botões grandes; **busca,
  filtros (Todos/Typemon/Itens/Supremos) e ordenação (termina logo,
  menor preço, maior rank)**; modo Vender com cards de foto + preço
  sugerido + botão Anunciar, em vez de botões de texto gigantes.
- Auditoria visual das telas principais (Time, Coleção, Typelog, Market,
  VIP, Perfil, Mapa, Ajustes): nenhum conteúdo mais largo que a tela.
  Teste novo `tests/v120_test.gd` (75 checks × 4 proporções) e capturas
  `build/screenshots/50-54-*.png`. Sem dinheiro real; save/contas intactos.

### 0.11.0 — VIP/Fundador em pré-lançamento e venda de Typemon
- Loja VIP premium: VIP 7 dias (referência futura R$ 10), VIP 30 dias
  (R$ 30) e Pacote Fundador (R$ 100), com comparação de benefícios, selo,
  tempo restante, renovação acumulativa e bónus diário. **Compra real/Pix
  desativada**: botões mostram “em breve”; ativação só por código de teste
  local (`VIP7-TESTE`, `VIP30-TESTE`, `FUNDADOR-TESTE`), admin ou recompensa.
- Benefícios balanceados: VIP XP/moedas ×1,50, shiny ×2 (1/750), drop
  +5 pp, Catchboll em moedas −15%, 120 slots; Fundador permanente soma
  bónus menor com tetos anti pay-to-win, títulos exclusivos, selo numerado,
  moldura/aura de Fundador e boas-vindas virtuais. Free continua jogável.
- Vender Typemon capturados por moedas em Coleção/PC, Time, card de
  atributos e card pós-captura: preço por estágio/nível/rank/raridade/
  shiny/classe (teto 25.000), favorito/último do time/Supremo protegidos,
  confirmação reforçada para especiais, limite diário, extrato e histórico.
- Backend JavaScript: entitlements VIP/Fundador com idempotência, expiração,
  serial, auditoria e ban; checkout/webhook retornam `payments_disabled`.
  Detalhes e economia em `docs/vip-fundador-0.11.md`. Save migra para v6.
- Correção urgente de cadastro (foto real do telemóvel): rótulos permanentes
  Usuário/E-mail/Senha; e-mail digitado no campo usuário é aceito, vira o
  e-mail da conta e gera usuário válido automaticamente (nunca trava sem
  explicação); erros específicos com foco no campo; cadastro local vai direto
  para seleção/criação de personagem e lobby; login posterior por usuário OU
  e-mail. Teste `tests/auth_email_test.gd` reproduz exatamente a foto.
- Servidor/mundo oficial: **Galático** (`galatico`), mostrado no login,
  seleção de personagem, lobby e perfil. Seletor planetário preparado:
  Mercúrio, Vênus, Terra, Marte, Júpiter, Saturno, Urano, Netuno e Galático;
  enquanto o backend não estiver hospedado, só o Galático é jogável em modo
  local neste aparelho e os demais aparecem como “em breve”, sem população
  fictícia. Save/personagem antigos migram para o Galático.
- Pacote de hospedagem gratuita no Render preparado (Blueprint
  `render.yaml`, Postgres via `DATABASE_URL`, guia em
  `docs/hospedagem-render.md`); nenhum deploy/conta externa foi feito por
  Jarvis — a URL pública só existe depois do login/deploy de Renan e é colada
  em “Servidor (opcional)” no login do jogo.

### Correção 0.10.1 — login/cadastro clicável por toque no Android
- Bug real no telemóvel: não dava para tocar nos campos de usuário/e-mail/
  senha nem criar conta. Causa raiz: `emulate_mouse_from_touch=false`
  (desligado na correção do joystick 0.3.1) impedia Button/LineEdit de
  receberem toque; o joystick lia toque nativo e por isso funcionava.
- Correção: emulação de toque religada (joystick continua só em toque
  nativo, sem duplicar), campos com foco/área de toque/teclado virtual
  por tipo (e-mail/senha/URL), borda dourada no foco, botão
  Mostrar/Ocultar senha, campo de servidor opcional recolhido, painel
  sobe quando o teclado virtual abre e Enter avança/submete.
- Regressão `tests/auth_touch_test.gd`: toque injetado real
  (cadastro -> logout -> login -> logout, escrita/apagar, validação)
  34/34 em 1280×720, 1560×720, 2400×1080 e 960×720.

### 0.10.0 — habilidades por tipo, ultimates em tela cheia e Typelog
- 55 golpes originais (11 tipos × principal/físico/pulso/status/ultimate),
  com categoria, poder/PP/precisão, prioridade, status e sinergia de
  clima/campo. Tabela completa em `docs/habilidades-ultimates-0.10.md`.
- Animação em camadas: normal, S/SS maiores, SSS com assinatura/aura/
  zoom/shake e ultimate cinematográfico que cobre o campo de batalha
  (tsunami de Água, rio de lava de Fogo, furacão, eclipse, prisma…),
  com camada extra Lendário/Mítico/Galáctico, botão pular e reduzir efeitos.
- Carga Prisma + cooldown de 3 turnos para SSS/Supremo/Lendário/Mítico/
  Galáctico; selvagens/bosses elegíveis também usam; caça automática usa
  com critério configurável, nunca em alvo de captura.
- **Typelog**: enciclopédia original das 180 espécies por número, busca e
  filtros (bioma, tipo, estágio, classe, estado, shiny, rank mínimo),
  silhueta/??? para não vistos, progresso total e por bioma, ficha com
  arte animada normal/shiny, descrição, origem do nome, habitat/nível,
  raridade, atributos base + gráfico radar, golpes, fraquezas/resistências,
  linha evolutiva clicável com condição, capturas/melhor rank/shiny/Supremo.
  Acesso por Atalhos, lobby, card de captura e cards de bioma. Save antigo
  migra: capturado conta como visto+capturado mesmo sem `seen_species`.

### 0.9.0 — tipos, Supremos limitados, leilão e painel Prisma
- 11 tipos (Planta, Fogo, Água, Pedra, Vento, Eletricidade, Luz, Sombra,
  Neutro, Gelo, Cristal) com tabela visível em Menu > Tipos, golpes/FX/status
  próprios e migração Terra→Pedra / Elétrico→Eletricidade. Lendário, Mítico e
  Galáctico são classes sobrepostas no estágio 3.
- Supremos de edição limitada por espécie/variante: lendário SSS shiny 10,
  mítico SSS shiny 5, galáctico SSS shiny 3, galáctico 15, mítico 25; série
  única, dono/histórico, notificações de capturados/restantes e painel próprio.
  Backend JavaScript com claim atómico; sem servidor hospedado, o registo é
  local neste aparelho/personagem e a UI diz isso.
- Títulos neon (Portador de Divindades, Guardião Galáctico, Herdeiro Mítico,
  Colecionador Supremo) e auras extremas combináveis.
- Leilão Comprar/Vender/Histórico com minifoto animada, especificações, gráfico,
  moldura por raridade/rank, lance com escrow local, compra imediata,
  cancelamento sem lance e taxa de 5% em Prismas virtuais.
- Referências de cidade/painel aplicadas com identidade original: praça do
  festival, minimapa com ícones, Atalhos, Meu Time, Lugares da cidade,
  Perfil/Região, cards visuais de biomas com viagem, passos/encontros e
  anúncios de capturas raras. Moinho, acampamentos e barco nos biomas.

### 0.8.0 — contas, comércio expandido, drops, gráfico e batalha premium
- Login/cadastro obrigatório por usuário ou e-mail + senha; token de sessão,
  personagens isolados por conta e migração do save antigo. Backend JavaScript
  real em `server/` (Node + SQLite) e contas locais isoladas quando nenhum
  servidor está configurado. APK pede apenas permissão de internet para a API.
- Market com 51 itens em 10 categorias, busca, compra ×5, venda e extrato;
  cura/status/reviver/repelente/isca/XP/vitaminas/frutas/equipáveis/batalha.
  Balanceamento em `docs/economia-itens-0.8.md`.
- Drops ao vencer/capturar por bioma/rank/raridade/boss, com feedback e registo
  na caça automática.
- Card com gráfico radar de 6 atributos vs média da espécie/rank.
- Batalha com turno, clima/campo com duração, cards HP/EXP, grade de 4 golpes
  com tipo/categoria/poder/PP e registro legível. Encontro selvagem destacado:
  Lutar ou continuar andando para fugir.
- Mapas/biomas com mais densidade, atmosfera, iluminação e vida, mantendo arte
  orgânica original e correções da 0.7.1.

### Correção 0.7.1 — mapa branco/vazio nas bordas (foto real)

- Causa: as faixas entre cidade/biomas eram só a cor base escura e a
  neve/céu tinham terreno claro demais com textura esparsa; a câmera
  ainda mostrava além do mapa. Quem explorava até um canto via tela
  quase branca com faixa escura.
- Correção: terreno de transição orgânico texturizado em todo o mundo,
  neve/céu/praia com contraste, nuvens azuladas, cerca viva nas bordas,
  câmera limitada ao mapa, margens jogáveis, parceiro sempre colorido
  com halo e noite mais clara. Regressão por pixels reais em
  `tests/terrain_camera_test.gd` (4 proporções Android).

## O que está jogável

- **Splash premium** → **página do personagem** → **carregamento com barra** →
  botão **Entrar no Mundo Typemon**.
- **Neo Brisa Serena**: Praça Prisma com fonte, Laboratório, Centro de Cura,
  Market Prisma, Casa de Leilões, Ginásio Prisma, casas, canal com ponte,
  lampiões, bancos, árvores, cristais e portal para o bioma.
- **5 NPCs únicos** (Prof. Lume, Enf. Serena, Milo Prisma, Vera Martelo,
  Cap. Íris) com diálogo em etapas e objetivo na tela.
- **Personagem** com andar/correr animado (pernas, braços, balanço, mochila),
  idle vivo, **joystick virtual analógico** (toque) + WASD/setas, Shift corre,
  câmera suave com lookahead, Y-sort (passa atrás/na frente de árvores e
  prédios), colisões físicas e **parceiro Brotino seguindo**.
- **Floresta Prisma**: trilha, lago, cristais e **grama alta** com encontros.
- **Batalha por turnos**: apresentação do encontro (silhueta → revelação,
  destaque para rank S/SS/SSS e shiny), ataque animado com dano por atributos,
  turno do selvagem, fugir.
- **Catchboll** Comum (1,0×), Rara (1,9×), Épica (3,2×) e Suprema (5,0×),
  teto de captura de 96%, animação de arremesso e balanço.
- **Card de captura** com rank D–SSS, atributos completos, golpe e descrição.
- **Ranks D–SSS** com multiplicadores 0,80×–1,90× (SSS ≈ 2,4× um D).
- **Minimapa** com cidade, portal, grama alta, NPCs e jogador.
- 180 espécies originais em 60 famílias com arte orgânica pintada 0.7.0 (sem vetor geométrico): silhuetas irregulares, pinceladas, variantes elementais estruturais, evoluções muito diferenciadas e animação viva em 8 frames.

Login real, online, market/leilão completos e as 180 espécies entram nas
próximas fases — a UI marca isso honestamente, sem fingir autenticação.


## Expansão desta fase

- **Save local robusto** em `user://`: versão 2, checksum SHA-256, backup,
  migração, recuperação de corrupção, autosave e salvamento manual.
  Personagem, posição, time, coleção, inventário, moedas/Prismas virtuais,
  insígnias, missões, extrato, leilões simulados e ajustes persistem.
- **6 biomas jogáveis** ligados à cidade: Floresta, Praia, Caverna, Vulcão,
  Vale Nevado e Ilhas do Céu, com identidade visual, terrenos de encontro,
  portais/placas, minimapa, pools e níveis por habitat.
- **Batalha expandida**: 3 golpes, vantagem de tipo, status, troca de time,
  poções, XP/nível, evolução por nível/pedra, captura e card.
- **6 ginásios/insígnias** sequenciais e boss capturável após vitória a
  **1 em 10.000**.
- **Menu completo**: Time, Registro/coleção, Mochila, Market, Leilão,
  Missões e Ajustes (som/reduzir efeitos/save).
- **Market Prisma local funcional**: busca, categorias, compra com moedas/
  Prismas virtuais e extrato.
- **Leilão em simulação local identificada**: modelo com compra imediata e
  taxa de 5%; leilão entre jogadores exige backend autoritativo/escrow.
- **Áudio original sintetizado**: ambiente em loop, clique, impacto, captura
  e evolução, com mute.
- **Camada API offline explícita** (`api_client.gd`): não finge login/online;
  pronta para conectar ao backend oficial.

### Grande upgrade 0.3.0

- **180 espécies jogáveis em 60 famílias** (30 por bioma), estágios 1–2–3,
  arte vetorial original parametrizada por arquétipo/família/paleta/traço,
  shiny, ranks D–SSS, Registro e encontros ponderados por estágio/nível.
- Evolução muda de verdade para a espécie seguinte do catálogo.
- NPCs com rotinas/passeio e olhar para o jogador, ciclo de luz do dia,
  mapa-múndi no menu, HUD com período do dia.
- **APK instalável** `build/android/typemon-online.apk`: package
  `com.typemononline.game`, versão 0.7.1 (code 9), ícone adaptativo original,
  splash, landscape imersivo, arm64, minSdk 24/target 36, zero permissões,
  assinatura debug consistente (não é keystore de loja). Guia:
  `docs/instalar-apk.md`.
- Limitações: arte parametrizada (não ilustração individual pintada à mão),
  ainda local sem login/online real, leilão simulado identificado, APK não
  testado em aparelho real e não é build de Play Store.

### Correção 0.3.1 — joystick + caça/batalha automática

- **Joystick corrigido**: a causa era `set_anchors_preset()` no `_ready()`
  com o pai ainda em tamanho zero, o que deixava o joystick com
  `size == Vector2.ZERO` e nenhum toque era aceito no Android. Agora
  anchors/offsets são explícitos, a geometria usa o viewport real, há
  base flutuante visível ("MOVER"), zona morta pequena, multitouch e
  teste de regressão com toque injetado (`tests/joystick_auto_test.gd`).
- **Caça automática** (botão no HUD ou Menu > Caça auto): caminha até o
  terreno de encontro, circula, encontra selvagens e repete. Tocar no
  joystick ou em Parar interrompe na hora.
- **Batalha automática**: melhor golpe por vantagem/dano, troca, poção
  configurável, fuga de selvagem muito mais forte e captura automática
  de shiny/raro/épico/rank escolhido, com Catchboll máxima e limite de
  uso configuráveis. Suprema só com opção explícita. Nunca gasta Prismas
  nem compra itens.
- Paradas de segurança (HP baixo, time desmaiado, Catchboll acabou,
  especial/boss, limites de batalhas/tempo), retorno ao centro de cura
  configurável e resumo da sessão salvo.

### Upgrade premium 0.4.0 — campo de batalha, habilidades, auras e títulos

- **Campo de batalha premium por bioma** (floresta, praia, caverna, vulcão,
  neve, céu e ginásio/boss): cenário em camadas com parallax, plataformas com
  anel de energia, iluminação/raios, partículas ambientais e clima por bioma,
  sombras dinâmicas, entrada cinematográfica dos dois Typemon, shake e zoom
  controlados em golpes fortes e vinheta holográfica.
- **Animações de habilidades por tipo** (Fogo, Água, Planta, Elétrico, Gelo,
  Sombra, Luz, Terra, Vento): antecipação, projéteis/raios/ondas com identidade
  própria, rastro, impacto, crítico, super/pouco eficaz com texto flutuante,
  status visual (queimadura, veneno, paralisia, congelamento, medo etc.),
  cura/buff, esquiva, desmaio, troca, captura e evolução. Golpes fortes têm
  sequência maior; "reduzir efeitos" diminui partículas.
- **Andar do personagem melhorado**: rig articulado, 8 direções, braços/pernas
  em oposição, inclinação, cachecol/cabelo/mochila balançando, aceleração e
  desaceleração suaves, virada interpolada, poeira por terreno e parceiro com
  salto/aura seguindo.
- **Auras**: rank S (dourada), SS (chamas/anel duplo), SSS (coroa de raios e
  partículas ascendentes), lendário/boss (halo de coroa) e shiny (cintilações),
  visíveis no mapa, batalha, card, time/registro.
- **Títulos do personagem**: 15 títulos desbloqueáveis por conquistas
  (capturas, ranks, shiny, ginásios, exploração, caça automática, lendários,
  evolução), tela Menu > Títulos para equipar, exibição sobre o personagem,
  no HUD, página do personagem e card. NPCs e líderes têm títulos próprios.
  Save migrado para a versão 3 sem perder progresso.
- Testes: `tests/premium_test.gd` (auras, títulos, migração, arena/FX por
  tipo, andar) + smoke/expansion/joystick-auto. Capturas em
  `build/screenshots/09`–`13`.

### Redesign premium das espécies 0.5.0

- **Bíblia visual original** em `docs/biblia-visual-typemon.md`: assinatura
  Prisma (núcleo cristal no peito, contorno tinta-prisma, olhos prisma),
  linguagem de formas, proporções por estágio e regras de originalidade.
  Nenhuma silhueta/rosto/cor/marca de obra protegida.
- **180 espécies recriadas** (`tools/generate_species_art_v2.py`): cada uma
  das 60 famílias tem conceito próprio — plano corporal (16 planos), crista,
  cauda, asas/barbatanas, orelhas, padrão, material e órgão assinatura —
  em vez dos 10 moldes recoloridos anteriores.
- **Evolução transforma**: estágio 1 fofo/cabeçudo, 2 atlético com ombreiras,
  3 imponente com coroa/armadura/anel orbital no núcleo; traços de família
  persistem.
- **Shiny com arte própria** (`*_shiny.svg`, paleta + cintilações), não só
  filtro de cor; evolução preserva o shiny. Lendários/boss com halo dourado
  desenhado, combinável com auras S/SS/SSS.
- **Idle vivo na batalha**: respiração, balanço e flutuação dos dois Typemon;
  parceiro no mapa mantém salto/balanço.
- Folhas de contato normal/shiny/silhueta (18 páginas) em
  `build/screenshots/contact/`, geradas por `tests/contact_sheet.gd` e
  inspecionadas página por página; espécies fracas/deformadas corrigidas
  (jelly, serpentes, cristas, transbordamento do estágio 3).
- Teste novo `tests/species_art_test.gd`: 180/60, arte normal+shiny 180/180,
  180 artes distintas, evolução/shiny/lendários. Save, joystick, caça
  automática, batalha, auras e títulos intactos (regressão completa verde).

### Redesign profundo e animação por partes 0.6.0

- **Fichas individuais das 60 famílias** em `docs/fichas-design-typemon-0.6.md`
  e fonte estruturada em `tools/species_designs_v3.py`: referência genérica
  (animal atual/extinto/jurássico, fundo do mar, planta/fungo, mineral ou
  mitologia grega de domínio público), habitat, personalidade, silhueta,
  anatomia, cabeça, orelhas/chifres, braços, pernas, cauda, ornamentação,
  material, paleta, traço familiar, locomoção e transformação evolutiva.
- **Variantes elementais estruturais, não recolors**: tartaruga de água/
  elétrico, fogo e planta; raposa de fogo, gelo e sombra; ave de luz, fogo e
  gelo; peixe de água e abissal; serpente de planta, fogo e gelo. Mudam
  casco/corpo, membros, cauda, cabeça, ornamentação, postura e movimento.
- **Evolução com expectativa**: estágio 1 pequeno/fofo/incompleto, estágio 2
  mais atlético com membros/ornamentos desenvolvidos e estágio 3 com tamanho,
  silhueta, armadura/crista/cauda/asas e presença dramaticamente maiores,
  mantendo o traço da família. A evolução mostra overlay antes → depois.
- **Arte detalhada original** gerada por `tools/generate_species_art_v3.py`:
  dedos/garras, articulações, orelhas/chifres, focinho/bico, olhos/pálpebras,
  escamas/penas/pelo/placas, joias, runas/ornamentos, materiais e sombreamento.
  Shiny tem arte e folha de animação próprias; lendários mitológicos/abissais
  têm ornamentação e presença superiores, combináveis com auras.
- **Animação viva por partes**: 8 frames por espécie e shiny (360 folhas WebP
  1536×192) gerados de partes separadas — cabeça, orelhas/chifres, braços,
  pernas, cauda, asas/barbatanas, crista/ornamentos e núcleo Prisma — com
  respiração, piscar, olhar, passos/nado/voo/flutuação conforme a locomoção.
  Parceiro no mapa e batalha usam as folhas; ataque, impacto, esquiva,
  desmaio, captura, troca e evolução têm sequências próprias. "Reduzir
  efeitos" baixa a cadência. Manifesto de movimento em
  `project/assets/art/typemon_anim/manifest.json`.
- **Evidências visuais**: 18 folhas normal/shiny/silhueta em
  `build/screenshots/contact/`; evoluções, variantes e frames em
  `build/screenshots/showcase/`; GIF de animação em
  `build/screenshots/showcase/animation/drag3-animacao.gif`.
- Save/IDs, joystick, caça/batalha automática, batalha, auras, títulos,
  package e assinatura preservados. Arte continua vetorial procedural
  original por família/plano corporal, não ilustração pintada à mão espécie
  a espécie; confirmação final de desempenho/sensação depende do telemóvel.

## Como rodar

Editor oficial já baixado em `tools/` (Godot 4.8-stable, origem: release
oficial `godotengine/godot` no GitHub):

```bash
cd ~/workspace/typemon-online-godot
./tools/Godot_v4.8-stable_linux.x86_64 --path project
```

Build Web exportado (quando presente em `build/web/`): sirva a pasta por HTTP
(abrir via `file://` não funciona):

```bash
cd ~/workspace/typemon-online-godot/build/web
python3 -m http.server 8060
# abrir http://localhost:8060/
```

## Testes

```bash
GODOT=./tools/Godot_v4.8-stable_linux.x86_64
"$GODOT" --headless --path project --import
"$GODOT" --headless --path project --quit-after 240
"$GODOT" --headless --path project --script res://tests/smoke_test.gd
"$GODOT" --headless --path project --script res://tests/expansion_test.gd
"$GODOT" --headless --path project --script res://tests/species_art_test.gd
xvfb-run -a "$GODOT" --path project --resolution 1280x720 \
  --script res://tests/screenshots.gd   # gera build/screenshots/*.png
```

O smoke test cobre o fluxo principal. O teste de expansão cobre save/checksum/
migração, market, leilão simulado, tipos/XP/evolução/boss, 6 biomas, menus,
encontro na praia, ginásio/insígnia e save do jogo.

## Arquitetura

```
typemon-online-godot/
├── tools/                  # Godot 4.8 + export templates oficiais
├── project/
│   ├── project.godot       # 1280×720, stretch canvas_items, Compatibility
│   ├── export_presets.cfg  # Web (single-thread) + Android (debug)
│   ├── scenes/main.tscn    # cena raiz
│   ├── scripts/
│   │   ├── main.gd         # estados, UI, diálogo, batalha, captura, card
│   │   ├── audio_system.gd # Áudio Vivo sintetizado (temas/ambientes/efeitos)
│   │   ├── settings_system.gd # acessibilidade/qualidade/definições seguras
│   │   ├── battle_arena.gd # campo de batalha premium por bioma
│   │   ├── battle_fx.gd    # animações de habilidades/partículas
│   │   ├── aura.gd         # auras S/SS/SSS/lendário/shiny
│   │   ├── titles.gd       # títulos desbloqueáveis do personagem
│   │   ├── world.gd        # chão/cenário procedural, grama, locais
│   │   ├── prop.gd         # prédios/árvores/fonte/portal (Y-sort)
│   │   ├── player.gd       # personagem + andar/correr animado
│   │   ├── joystick.gd     # joystick analógico de toque
│   │   └── data.gd         # espécies, ranks, Catchboll, atributos
│   ├── assets/art/         # 16 SVG originais (Typemon, NPCs, Catchboll, logo)
│   └── tests/              # smoke test + capturas de prova
├── build/                  # web/, android/, screenshots/
└── docs/export-notes.md    # exportação Web/Android/Play Store detalhada
```

Decisões sênior aplicadas: `CharacterBody2D` + `move_and_slide`, origem nos
pés + `y_sort_enabled`, câmera com smoothing/lookahead/limites, GDScript
tipado, dados separados da apresentação, renderer Compatibility para Web
(WebGL 2) e mobile, export Web single-thread (sem COOP/COEP).

## Plano de migração (próximas fases)

1. **Backend/contas**: cliente Godot consome a API do servidor atual (login,
   personagem, progresso, registro oficial de Typemon/rank, carteira Prismas);
   servidor continua fonte da verdade e anti-cheat.
2. **Conteúdo completo**: 180 espécies/60 famílias no padrão de arte do
   protótipo, evoluções 1→2→3, pedras de evolução, 6 biomas, ginásios e
   insígnias, bosses a 1 em 10.000, história e missões.
3. **Online**: presença, chat, batalhas PvP e trocas (polling → WebSocket
   quando o backend suportar), Market Prisma e Casa de Leilões com escrow e
   taxa de 5% em Prismas virtuais.
4. **Android/Play Store**: instalar OpenJDK 17 + Android SDK, gerar APK/AAB
   assinado com keystore do Renan, conta Play Console, ficha da loja,
   privacidade e teste fechado. Ver `docs/export-notes.md`.
5. **Polimento premium**: animações quadro a quadro dedicadas, som/música
   originais, partículas/luz por bioma, acessibilidade e QA em aparelhos
   reais.

## Roadmap

Plano completo de evolução, autonomia concedida e próximo sprint: [docs/roadmap.md](docs/roadmap.md).
