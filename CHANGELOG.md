# Changelog — Typemon Online

Formato inspirado em Keep a Changelog. Versões do cliente Godot e do
backend avançam juntas; o save é sempre aditivo (instala por cima sem
perder progresso). Sem dinheiro real em nenhuma versão.

## [0.35.0] — Pagamento oficial desenhado (sandbox/mock)
- Live verificado só leitura: **0.34.0** a 2026-12-27 20:19 WET
  (redeploy 0.34 entrou, Postgres, pagamentos desativados, online 0,
  TopIdle ainda sem cadastro). 0.35.0 após push+redeploy.
- **Dinheiro real DESLIGADO** (`payments_disabled` constante):
  catálogo BRL em breve (Prismas R$ 10/30/60, VIP R$ 10/7d e
  R$ 30/30d, Fundador R$ 100) com estimativas rotuladas, limites
  18+/responsável e tetos R$ 200/dia e R$ 500/mês, sem loot box
  paga, sem cash-out, sem promessa de ganho. Adaptador genérico de
  provedor desenhado (sem contas/chaves/rede).
- **Sandbox mock só local fora de produção**: ordens/estados,
  idempotência, webhook HMAC anti-replay/idempotente, crédito só
  pós-webhook ligado ao ledger, reembolso/chargeback com suspensão,
  reconciliação/fecho/relatórios BRL mock, aba GM Pagamentos,
  termos/privacidade RGPD+LGPD desenhados, loja R$ em breve no
  cliente. Save v25, kits 0.35. Detalhe em `docs/pagamentos-0.35.md`.
- Próximo: 0.36 mapa/biomas/design + preparação de lançamento.

## [0.34.0] — Ledger Prisma + Recompensas
- Live verificado só leitura: **0.33.0** a 2026-12-27 19:54 WET
  (redeploy 0.33 entrou, Postgres, pagamentos desativados, online 0,
  TopIdle ainda sem cadastro). 0.34.0 após push+redeploy.
- **Ledger Prisma em dupla entrada**: emissão/recompensas/escrow/
  tesouraria-taxas/queima, carteira por personagem, idempotência,
  anti-saldo-negativo, abertura dos saldos existentes sem
  perder/duplicar, reconciliação com divergências nomeadas,
  relatórios BRL CSV/JSON auditados por papel, reembolso/chargeback
  virtual/mock. 1 Prisma = R$ 1,00 só referência, sem resgate.
- **Recompensas**: login diário 30 dias sem reset (Catchboll
  comum→rara→épica, moedas crescentes, dia 30 = Lendário rank S +
  10 Prismas), presença ativa anti-AFK 15–240 min, voto TopIdle com
  2× Catchboll Rara, **VIP 7 dias por 10 Prismas** virtuais
  (Fundador só R$ 100, sem compra por Prismas; teste 1 dia/1x).
  Dinheiro real desligado. Save v24, kits 0.34, site
  ledger/recompensas. Detalhe em `docs/ledger-recompensas-0.34.md`.
- Próximo: 0.35 pagamento oficial desenhado atrás de
  `payments_disabled` (sandbox/mock).

## [0.33.0] — GM/Concierge seguro
- Live verificado só leitura: 19:36 WET ainda **0.31.0**; 19:37 já
  **0.32.0** (redeploy entrou, Postgres, pagamentos desativados,
  online 0). 0.33.0 após push+redeploy.
- **Painel GM web `/admin`**: RBAC owner/gm/moderador/suporte/leitura,
  sessões admin 8 h, ADMIN_TOKEN bootstrap owner, dashboard/busca/
  detalhe, moderação com motivo+confirmação, recompensas virtuais
  idempotentes com limites, Supremos revogar/transferir, cancelar
  leilão/Market com escrow, entitlements, anúncios in-game, tickets
  jogador↔GM, alertas anti-fraude, auditoria append-only hash-chain.
- Moeda oficial **BRL/R$** (VIP R$ 10/7d, R$ 30/30d, Fundador R$ 100
  referência); **VIP teste 1 dia/1x por conta; Fundador sem grátis**.
  Dinheiro real desligado. Save v23, kits 0.33, site GM/BRL.
  Detalhe em `docs/gm-concierge-0.33.md`.
- Próximo: 0.34 ledger Prisma (BRL), 0.35 pagamento oficial desenhado
  atrás de `payments_disabled` (sandbox/mock).

## [0.32.0] — Comunidade Online Real + Lançamento
- Live verificado só leitura: 19:21 WET ainda **0.30.0** após o
  push 0.31.0 `8d37d7c`; 19:33 já **0.31.0** (redeploy ~19:21,
  `/api/community` 200, objetivo global 0/1000, pagamentos
  desativados).
- **Clã online real**: tabelas aditivas `clans`/`clan_members`/
  `clan_messages`, fundar/entrar/sair/liderança/chat moderado,
  pontos da semana das contribuições comunitárias dos membros.
- **Ranked online seguro**: leaderboard só com opt-in
  (`ranked_visibility`), rating do PvP autoritativo sem Prismas,
  anti-farm por par; bloco `online_community` no `/api/status`.
- Evento comunitário polish, save v22, kits `docs/topidle-0.32/`
  e Play; site anuncia clã/ranked. Sem cadastrar/pagar/segredos.
  Detalhe em `docs/comunidade-online-0.32.md`.
- Próximo registado: GM/concierge + economia Prisma (0.33–0.35)
  com dinheiro real desligado; ativação só com regularização,
  provedor oficial e decisão expressa do Renan.

## [0.31.0] — Beta Público Vivo + Comunidade
- Live verificado só leitura: 19:08 WET ainda **0.29.0** após o
  push 0.30.0 `4e73772`; 19:10 já **0.30.0** (uptime 70 s,
  `public_beta.journey=true`, pagamentos desativados) —
  redeploy ~19:09, atrasado como antes.
- **Comunidade viva**: evento semanal (4 em rotação) por delta real,
  3 patamares idempotentes com entrega automática na virada (sem
  FOMO), hub clã/ranked/temporada/rota, save v21 aditivo.
- **Objetivo global real** no backend: tabela aditiva
  `community_contributions`, `GET /api/community`,
  `POST /api/community/contribute` idempotente com teto por
  personagem/semana e bloco `community` no `/api/status`.
- Kits `docs/topidle-0.31/` e Play; site anuncia a comunidade.
  Sem cadastrar/pagar/segredos. Detalhe em
  `docs/beta-publico-vivo-0.31.md`.

## [0.30.0] — Lançamento Público Pronto 1.0-beta
- Live verificado só leitura: 18:55 WET ainda **0.28.0** após o
  push 0.29.0 `4fa9657`; 19:02 já **0.29.0** (uptime 429 s,
  `world_presence.positions=true`, pagamentos desativados) —
  redeploy ~18:55, atrasado como antes.
- **Jornada de estreia**: 8 marcos do progresso real (professor,
  primeira captura, equipa de 3, primeiro ginásio, explorar, Rota
  Viva, conta Galático, mundo habitado), próxima melhor ação na
  página/lobby, recompensa única sem FOMO, save v20 aditivo.
- **Auditoria 1.0-beta** no jogo (uma-mão, acessibilidade,
  performance, feedback/legendas, vazios/erros) + lobby compactado;
  `/api/status` com `public_beta`; prontidão 10 itens; kits
  `docs/topidle-0.30/` e Play; site anuncia a jornada. Sem
  cadastrar/pagar/segredos. Detalhe em
  `docs/lancamento-publico-0.30.md`.

## [0.29.0] — Mundo Online Habitado + Lançamento
- Live verificado só leitura: 18:42 WET ainda **0.27.0** após o
  push 0.28.0 `9f001de`; 18:50 já **0.28.0** (uptime 457 s,
  `/health`+`/api/status` 200, Postgres, Rota Viva, pagamentos
  desativados) — redeploy ~18:42, atrasado como antes.
- **Mundo habitado**: presença real no mapa (posição x/y consentida +
  atividade no heartbeat, TTL 90 s, colunas aditivas), marcadores com
  placa ●/◐/○+nome+atividade, culling por distância/qualidade (+N
  honesto), convites PvP/troca tocando no treinador ou no botão
  👥 Perto, chat contextual e balões, privacidade/performance no
  save v19. Nenhum jogador fictício; NPCs identificados como NPC.
- `/api/status` com `world_presence` e features do mundo habitado;
  prontidão de lançamento 9 itens; kits `docs/topidle-0.29/` e
  Play; site corrige bug `extra` da 0.28 e anuncia o mundo habitado.
  Sem cadastrar/pagar/segredos. Detalhe em
  `docs/mundo-habitado-0.29.md`.

## [0.28.0] — Conteúdo Vivo + Lançamento TopIdle Pronto
- Live verificado só leitura: 18:30 ainda **0.26.0** após push 0.27.0
  `051d3d1`; 18:37 já **0.27.0** (`/health`+`/api/status` 200, Postgres,
  captura oficial, social, prémio TopIdle, pagamentos desativados) —
  redeploy entrou atrasado (~18:31). Diagnóstico autoDeploy em
  `docs/conteudo-vivo-topidle-0.28.md`.
- **Rota Viva Prisma semanal** no cliente: bioma em destaque rotativo
  (6 biomas), NPC guia original com presente, 3 missões calmas,
  coleção permanente do bioma e diário de campo — sem FOMO (entrega
  automática na virada). Save v18 aditivo.
- `/api/status` com `live_content` (rota da semana) e features
  `rota_viva_semanal`/`conteudo_vivo_sem_fomo`/`topidle_pronto`;
  prontidão de lançamento (8 itens) no jogo; kit `docs/topidle-0.28/`
  pronto a cadastrar; site anuncia a rota da semana. Sem
  cadastrar/pagar/segredos.

## [0.27.0] — Lançamento TopIdle + Online Social Polish
- Live verificado só leitura: 18:07 ainda **0.25.0** após push 0.26.0
  `2ca5753`; 18:10–18:12 já **0.26.0** (`/health`+`/api/status` 200,
  Postgres, captura oficial, pagamentos desativados) — redeploy entrou
  durante o sprint. Diagnóstico autoDeploy em
  `docs/lancamento-topidle-social-0.27.md`.
- Kit TopIdle final (`docs/topidle-0.27/`): URL oficial do backend,
  prémio virtual 5 Prismas + 1× Isca Prisma, checklist de cadastro,
  site configurável; sem cadastrar/pagar/segredos. Bugfix: voto sem
  sessão já não manda nome do treinador como identificador.
- Social polish no cliente: hub com próxima ação/badges/preferências,
  presença por bioma, chat com frases rápidas/contador, PvP/trocas/
  Market/notificações com estados vazios úteis e atalhos, confirmação
  em 2 toques, fetch por página + throttle (cold start/bateria).
  Save v17 aditivo.
- `/api/status` com `social` (limites públicos) e `topidle.reward`.

## [0.26.0] — Online público validado + polish de lançamento
- Live verificado só leitura: 17:53 ainda **0.11.0** (`/api/status`
  404), 17:58 já **0.25.0** (`/api/status` 200, captura oficial
  ligada) — o redeploy entrou durante o sprint.
  `render.yaml` ganha `branch: main` + `autoDeploy: true` explícitos;
  diagnóstico e correção no painel em `docs/online-publico-0.26.md`.
- Cliente/site mostram a versão real do servidor, avisam se estiver
  atrás do cliente, fallback `/health`, cold start com retry/texto de
  espera e onboarding online em 4 passos. Save v16 aditivo.
- README/site com capa/screenshots **SVG originais leves** (texto):
  push só-texto já não deixa imagens quebradas.
- `/api/status` com `min_client_version`/`features`/`cold_start_note`.

## [0.25.0] — Polimento de lançamento + Retenção sem FOMO
- Auditoria início→fim (login/lobby/mundo/batalha/captura/menu/
  economia/social/online/beta): textos PT-PT, lobby compactado,
  barras de progresso legíveis, feedback/legendas.
- Objetivos semanais calmos (entrega automática na virada), conquistas
  permanentes, coleções com marcos, tutorial guiado pulável (6 passos)
  e ajuda contextual (10 temas). Save v15 aditivo.
- **Servidor Galático oficial LIVE** (Render + Neon):
  https://typemon-online-server.onrender.com pré-preenchido no login,
  campo editável e fallback local honesto ao limpar.
- Kits TopIdle/Play 0.25 com capturas reais; site oficial sincronizado
  com `apiUrl` oficial; README profissional do repositório.

## [0.24.0] — Lançamento online pronto
- Captura no mundo ligada ao encontro oficial do servidor (anti-forja,
  tentativas idempotentes, Supremo com serial atómico, fallback local
  honesto, caça automática segura). Save v14.
- Página oficial web local pronta para hospedar; `/api/status`,
  métricas só admin, modo manutenção, headers/CORS/rate limits,
  checklist e runbook Render+Neon+TopIdle.

## [0.23.0] — Temporada Prisma + TopIdle preparado
- Redesenho das 8 espécies fracas; Temporada Prisma mensal sem FOMO;
  clã local honesto e ranked local contra NPCs. Save v13.
- Kit de listagem TopIdle e webhook de recompensa por voto
  (HMAC, idempotente, prémio virtual), sem publicar.

## [0.22.0] — Beta fechado + Qualidade
- Feedback local exportável, telemetria só com consentimento,
  privacidade/RGPD, exportar/apagar dados e conta, crash-safety do
  save v12, APK/web ~26% mais leves, preparação Play Store local.

## [0.21.0] — Backend/Online + Economia segura
- API autoritativa anti-forja, carteira ledger, presença/chat/PvP/
  trocas, Market/leilão escrow taxa 5% virtual, anti-snipe,
  Postgres/SQLite, pacote Render/Neon.

## [0.20.0] — Arte e espécies premium
- Auditoria das 60 famílias/180 espécies, locomoção por família,
  15 retratos únicos, 71 ícones de itens, 6 roupas.

## [0.19.0] — Gameplay, batalha e caça
- Efeitos secundários reais, combos de tipo, itens de batalha, iscas,
  Brilho Prisma sem FOMO, Torre Prisma de 20 andares, balanceamento
  simulado.

## [0.18.0] — História, missões e NPCs
- Campanha prólogo + 6 capítulos + Campeã, diárias/semanais sem FOMO,
  rival recorrente, lore do Typelog para as 60 famílias.

## [0.17.0] — Áudio vivo + Acessibilidade + Performance
- Temas/ambientes por bioma, legendas, alto contraste, daltonismo,
  texto escalável, qualidade adaptativa.

## [0.16.0] — Assinatura viva dos 6 biomas
## [0.15.0] — Cidade habitada + transições
## [0.14.0] — Exploração Prisma (viagem rápida, segredos)
## [0.13.0] — Mundo vivo (ambientes, clima, baús)
## [0.12.0] — Menu uma-mão + leilão proporcional
## [0.11.0] — VIP/Fundador pré-lançamento + servidor Galático
## [0.10.0] — Habilidades e ultimates
## [0.9.0] — Mundo/biomas/design, Supremos e leilão
## [0.8.0] — Contas locais, economia e itens
