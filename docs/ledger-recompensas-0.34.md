# Typemon Online 0.34.0 — Ledger Prisma + Recompensas

Sprint contínuo 20, a partir da 0.33.0. Versão do cliente/backend
**0.34.0**, Android **versionCode 37**, save **v24** (aditivo).

## Decisões do Renan que governam este sprint

1. **2026-12-27 19:26 WET** — GM/concierge completo, incluindo a
   estrutura RTM Prisma, com **dinheiro real desligado**.
2. **2026-12-27 19:43 WET** — "Pode ser tudo em real br": moeda
   oficial **BRL/R$** — VIP **R$ 10/7 dias**, **R$ 30/30 dias**,
   Fundador **R$ 100**.
3. **2026-12-27 19:46 WET** — VIP teste grátis **1 dia, uma única
   vez por conta**; Fundador **nenhum dia grátis**, só pagando.
4. **2026-12-27 19:54 WET** — "Nós prêmios de voto e loguim diário
   coloque catchboll quanto mas tempo de presença melhores prêmios
   e moedas completou 30 dias prêmio de 1 lendário s e 10 prismas
   o que é o suficiente para comprar 7 dias de vip".

## Economia (resumo honesto)

- **1 Prisma = R$ 1,00 (100 centavos)** é apenas a referência
  contabilística do ledger e dos relatórios. Prisma é moeda
  virtual do jogo, **sem resgate em dinheiro**.
- VIP 7 dias custa **R$ 10** no checkout oficial futuro (desligado)
  e também pode ser comprado **dentro do jogo por 10 Prismas**
  virtuais ganhos a jogar. É a equivalência pedida pelo Renan:
  completar 30 dias de login dá 10 Prismas, que chegam para o VIP
  de 7 dias.
- VIP 30 dias: R$ 30 (referência de checkout futuro). Não se vende
  por Prismas nesta versão.
- **Fundador: só R$ 100**, sem dias grátis e **sem compra por
  Prismas** (403 explícito na rota).
- VIP teste: 1 dia, 1× por conta (mantém-se da 0.33).
- `payments_enabled:false` mantém-se. Nenhuma transação real, Pix
  ou checkout neste sprint.

## Calendário de login — 30 dias

Regra sem FOMO excessivo: **os dias acumulam e não precisam de ser
consecutivos**. Falhar dias nunca reseta o progresso; o prémio
final chega ao completar 30 dias de login, quando isso acontecer.
Uma reclamação por dia e por conta (relógio do servidor, dia
oficial `America/Sao_Paulo`, coerente com a moeda BRL). Trocar de
personagem não duplica. Ao fechar o dia 30, o ciclo seguinte começa
no próximo dia de login.

| Dia | Moedas | Prismas | Catchboll/itens |
|---:|---:|---:|---|
| 1 | 200 | — | 3× Comum |
| 2 | 250 | — | 5× Comum |
| 3 | 300 | — | 5× Comum + 1× Isca Prisma |
| 4 | 350 | — | 8× Comum |
| 5 | 400 | — | 8× Comum |
| 6 | 500 | — | 10× Comum |
| 7 | 800 | 1 | 2× Rara |
| 8 | 900 | — | 2× Rara |
| 9 | 950 | — | 3× Rara |
| 10 | 1.000 | — | 3× Rara + 1× Isca Prisma |
| 11 | 1.100 | — | 4× Rara |
| 12 | 1.200 | — | 4× Rara |
| 13 | 1.300 | — | 5× Rara |
| 14 | 1.500 | 2 | 1× Épica |
| 15 | 1.600 | — | 1× Épica + 3× Rara |
| 16 | 1.700 | — | 1× Épica |
| 17 | 1.800 | — | 2× Épica |
| 18 | 1.900 | — | 2× Épica + 1× Isca Prisma Rara |
| 19 | 2.000 | — | 2× Épica |
| 20 | 2.200 | — | 3× Épica |
| 21 | 2.500 | 3 | 3× Épica |
| 22 | 2.600 | — | 3× Épica + 5× Rara |
| 23 | 2.700 | — | 3× Épica |
| 24 | 2.800 | — | 4× Épica |
| 25 | 3.000 | — | 4× Épica + 1× Isca Prisma Rara |
| 26 | 3.200 | — | 4× Épica |
| 27 | 3.400 | — | 5× Épica |
| 28 | 3.600 | — | 5× Épica + 5× Rara |
| 29 | 4.000 | — | 5× Épica |
| 30 | 5.000 | **10** | 5× Épica + 5× Rara + **1 Lendário rank S** |

Total de Prismas por ciclo: 16 (1+2+3+10). Catchboll escala
Comum (dias 1–6) → Rara (7–13) → Épica (14–30).

### Lendário S do dia 30

- Concessão **server-side verificada**, espécie lendária por
  rotação do servidor: `bonec3`, `glac3`, `magm3`, `sal3`, `toco3`
  (classe `lendario` do catálogo oficial).
- **Rank S exato**, nível 50, não shiny, origem
  `login_calendar_30`.
- **Sem serial Supremo** e sem consumir supply de Supremos — é um
  lendário de recompensa, não uma edição limitada.
- Uma vez por ciclo de 30 dias, registado em `reward_claims` e
  auditável no painel GM.
- Fica em `typemon_instances` do servidor (visível nas listas
  online); não é injetado automaticamente na coleção local.

## Presença ativa (anti-AFK)

Quanto mais tempo de presença **ativa**, melhores os prémios:

| Marco | Moedas | Prismas | Itens |
|---:|---:|---:|---|
| 15 min | 300 | — | 3× Catchboll Comum |
| 30 min | 500 | — | 2× Catchboll Rara |
| 60 min | 800 | — | 3× Catchboll Rara + 1× Isca Prisma |
| 120 min | 1.200 | 1 | 2× Catchboll Épica |
| 240 min | 2.000 | 1 | 2× Catchboll Épica + 1× Isca Prisma Rara |

- Teto diário: 240 min creditáveis.
- O heartbeat só credita com **interação declarada** (toque/
  clique/tecla nos últimos 120 s no cliente) e atividade de jogo.
  App aberta/AFK e caça automática sozinha **não contam**.
- Servidor manda no relógio: intervalo mínimo de 20 s entre
  heartbeats creditáveis, crédito máximo de 45 s por heartbeat,
  primeiro heartbeat é baseline (0). Heartbeat sem interação ou
  rápido demais credita 0.
- Reclamação idempotente por conta/marco/dia; marco não atingido
  devolve 409; repetir devolve duplicado sem duplicar prémio.
- Limite honesto: a interação é declarada pelo cliente; o servidor
  limita por tempo real decorrido, teto por heartbeat, teto diário
  e idempotência. Não é prova criptográfica de atenção humana.

## Voto TopIdle

- Prémio por voto: **5 Prismas + 1× Isca Prisma + 2× Catchboll
  Rara** (configurável no servidor, webhook assinado/idempotente
  existente mantido).
- TopIdle **continua sem cadastro/id configurado** no live; nenhum
  URL é inventado. O prémio novo só paga quando o cadastro/webhook
  existirem e a 0.34 estiver em produção.

## VIP por Prismas

- `POST /api/entitlements/vip-prisma` com `character_id` e
  `idempotency_key`: debita **10 Prismas**, concede/renova VIP
  7 dias acumulativamente a partir de `max(agora, expires_at)`,
  origem `prisma_purchase`, registado no ledger
  (personagem → tesouraria) e auditado.
- Repetir a mesma chave não debita de novo. Saldo insuficiente:
  422. `product_id` diferente de `vip_7` (incluindo Fundador): 403.
- Na UI: Economia → Recompensas e Loja VIP, com confirmação em
  dois toques e aviso de saldo insuficiente.

## Ledger Prisma (dupla entrada)

Cada movimento de Prisma/moedas é uma transação balanceada:
**soma dos débitos = soma dos créditos por moeda**, validado antes
de gravar; transação desbalanceada é rejeitada.

Contas do sistema:

- `sys:issuance` — emissão/abertura de saldos;
- `sys:rewards` — recompensas (login/presença/voto/GM);
- `sys:escrow` — garantias de leilão/Market/trades;
- `sys:treasury_fees` — taxas de 5% e receita VIP-Prisma;
- `sys:burn` — consumo/loja (queima);
- `char:<character_id>` — carteira de cada personagem.

Fluxos ligados: recompensas/GM, importação/ajustes, loja/consumo,
lances e buy-now (→ escrow), vendas/reembolsos de escrow/trades
(escrow → personagem), **taxa de 5% de leilão e Market**
(escrow → tesouraria, lançamento explícito), VIP por Prismas,
reembolso/chargeback mock.

Garantias:

- **Idempotência** por `idempotency_key` única global em cada
  transação; repetir não duplica.
- **Anti-saldo-negativo**: contas de personagem nunca ficam
  negativas (verificação transacional).
- **Limite** máximo por transação em Prismas.
- A carteira legada `wallet_ledger` continua como saldo rápido e é
  espelhada no ledger em cada movimento.

### Abertura/migração dos saldos existentes

No arranque (e por ação GM de reconciliação), a abertura compara o
saldo legado com o saldo do ledger por personagem/moeda e posta
**apenas a diferença** como abertura (emissão ↔ personagem),
incluindo tesouraria histórica e escrow ativo (lances ativos e
escrows de trades). Reexecutar é no-op. Testado com saldo legado
de 77 Prismas sem perder nem duplicar.

### Reconciliação

`GET /api/admin/gm/ledger/reconciliation` (e aba Ledger no painel)
reporta: transações desbalanceadas, divergência carteira legada vs
ledger por personagem/moeda, escrow do ledger vs escrow ativo,
taxas do ledger vs `treasury_ledger` legado, saldos das contas do
sistema com referência BRL, totais de débitos/créditos, nº de
transações/lançamentos e personagens verificados. Divergências são
nomeadas uma a uma. A ação de reconciliar (só owner/gm, com motivo
+ confirmação) corre a abertura de diferenças e audita antes/depois
na hash-chain GM.

### Relatórios BRL (exportação)

- `GET /api/admin/gm/ledger/export?format=csv|json` — CSV com
  separador `;` e JSON `typemon-ledger-prisma-v1`, com colunas de
  referência BRL (1 Prisma = R$ 1,00), limite de 5.000 lançamentos.
- Só papéis com `ledger.export` (**owner, gm, leitura**); cada
  exportação fica **auditada**. Papéis: `ledger.read` (todos os
  papéis GM), `ledger.reconcile` e `refunds.manage` (owner/gm).
- São relatórios de referência contabilística interna; **não**
  substituem contabilidade/fiscalidade real nem implicam resgate.

### Reembolso/chargeback (virtual/mock)

Workflow desenhado e testado **sem dinheiro real**: criar caso
(owner/gm, motivo + confirmação, idempotência opcional), aprovar
lança no ledger/carteira (reembolso: tesouraria → personagem;
chargeback: personagem → tesouraria), rejeitar fecha o caso,
decisão repetida devolve 409, chargeback sem saldo devolve 422 e o
caso fica aberto. Modo explicitamente `virtual_mock`, com
notificação ao jogador e auditoria GM. Serve para validar estados,
ledger, RBAC e auditoria antes do desenho de pagamento oficial
(0.35, sandbox/mock atrás de `payments_disabled`).

## Endpoints novos

- `GET /api/rewards/status?character_id=...`
- `POST /api/rewards/login/claim`
- `POST /api/rewards/presence/claim`
- `POST /api/entitlements/vip-prisma`
- `POST /api/presence/heartbeat` (estendido: `interacted`,
  devolve `presence_reward`)
- `GET /api/admin/gm/ledger`
- `GET /api/admin/gm/ledger/reconciliation`
- `POST /api/admin/gm/ledger/reconcile`
- `GET /api/admin/gm/ledger/export?format=csv|json`
- `GET /api/admin/gm/rewards/claims`
- `GET /api/admin/gm/refunds`
- `POST /api/admin/gm/refunds`
- `POST /api/admin/gm/refunds/:id/decide`

`/api/status` anuncia o bloco `ledger_rewards`; `/health` anuncia
`ledger_prisma:true` e `rewards_presence_login:true`. A exportação
RGPD do jogador passou a incluir `reward_claims` (sem segredos nem
dados de pagamento).

## UI cliente

- **Economia → Recompensas**: calendário visual de 30 dias em grade
  (✓ reclamado / ● disponível hoje / ○ por vir, ★ no dia 30),
  detalhe de cada dia, botão de reclamar, presença ativa com
  marcos e progresso, voto com Catchboll, VIP 7 dias por 10
  Prismas, carteira do servidor, auditoria/checklist 0.34.
- Uma-mão, acessível (forma + texto, não só cor), som + legenda ao
  reclamar, mensagem especial no dia 30.
- **Offline/servidor antigo honestos**: mostra a tabela completa,
  mas diz que nada é creditado localmente; o cliente nunca concede
  prémios — saldos e inventário vivem no servidor.
- Loja VIP explica a compra por Prismas; página Votar anuncia
  5 Prismas + Isca + 2× Catchboll Rara.
- Save v24 aditivo: bloco `rewards` é só estado de UI; a migração
  não concede prémios nem duplica reclamações.

## Painel GM

Nova aba **Ledger/Recompensas**: estado da reconciliação,
débitos = créditos, escrow ledger/ativo, tesouraria em Prismas e
referência BRL, contas do sistema, divergências, transações
recentes, reclamações recentes (login/presença/voto), casos de
reembolso/chargeback mock com aprovar/rejeitar (motivo +
confirmação), botão reconciliar e exportar CSV/JSON BRL com
download autenticado.

## Anti-abuso (razoável, sem prometer o impossível)

- Reclamações por **conta** (login 1/dia, presença por marco/dia),
  relógio do servidor, chaves únicas em `reward_claims`.
- Idempotência em todo o ledger e nas compras; anti-saldo-negativo
  transacional; limites por transação.
- Sem fingerprinting invasivo: contas alternativas não são
  detetáveis com perfeição e isso não é prometido.

## Estado live e limitações honestas

- Live verificado em **2026-12-27 19:54 WET**: **0.33.0** já em
  produção (Postgres, `payments_enabled:false`, painel GM e
  tickets ativos, Galático online 0). A 0.34 só liga após
  push + redeploy pelo coordenador/Renan; confirmar `/health`
  v0.34.0 + `ledger_rewards` depois do push.
- TopIdle sem cadastro no live: prémio de voto (agora com
  Catchboll) só paga quando cadastro/webhook existirem.
- Recompensas caem na carteira/inventário **do servidor**; não são
  espelhadas automaticamente para `balls`/`prismas` locais do save
  (consistente com voto/Market online anteriores).
- Lendário do dia 30 fica no servidor, verificado; não entra
  automaticamente na coleção local.
- Relatórios BRL são referência interna; Prisma não é resgatável.
- Reembolso/chargeback é mock: não paga dinheiro nem fala com
  provedor.
- Postgres de produção: schema/queries revistos para paridade
  SQLite/Postgres; a validação local completa corre em SQLite.

## Ativação real futura (não neste sprint)

Exige regularização fiscal em Portugal, provedor oficial Pix/cartão
BRL, termos/privacidade adequados e decisão expressa posterior do
Renan. Próximo item do roadmap: **0.35 — pagamento oficial
desenhado em sandbox/mock atrás de `payments_disabled`**.

## Validação 0.34.0 (2026-12-27)

- Backend: **79 testes, 78 PASS, 1 skip, 0 fail** (novo
  `ledger-rewards.test.js`: dupla entrada, reconciliação,
  idempotência, dia 30, presença anti-AFK, VIP 10 Prismas, abertura
  de saldos, reembolso/chargeback mock, RBAC/export BRL).
- Godot: **36 testes, 3.047 PASS, 0 FAIL** (novo `v340_test.gd`,
  25 checks).
- E2E local Godot→backend: **45/45** (inclui rewards status, login
  dia 1, repetição recusada, VIP por 10 Prismas).
- Site: **112 checks, 0 falhas**.
- Capturas **280–291** inspecionadas (calendário 30 dias, presença,
  voto+VIP-Prismas, Economia, loja VIP, votar com Catchboll, offline
  honesto, auditoria/checklist, lançamento, painel GM ledger/
  recompensas com dados de exemplo rotulados).
- APK `build/android/typemon-online.apk`: **77.846.261 bytes**,
  versionName 0.34.0, **versionCode 37**, package
  `com.typemononline.game`, permissão única INTERNET, assinatura
  v2+v3 (mesma debug keystore, instala por cima mantendo o save),
  sha256 `a85b300aa0c726b55c5416413327ae500415a2c2dde86dfe5f5ca0cbc02f6985`.
- Web `build/web/`: 83.733.839 bytes, contém 0.34.0/recompensas.
- Live só leitura às **20:11 WET**: ainda **0.33.0** (Postgres,
  `payments_enabled:false`, online 0, TopIdle sem cadastro, prémio
  de voto antigo sem Catchboll) — 0.34 aguarda push+redeploy.
