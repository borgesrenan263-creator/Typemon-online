# Typemon Online — Backend 0.35.0

Servidor de contas e dados do Typemon Online: cadastro/login com usuário ou
e-mail + senha, token de sessão por login, personagens separados por conta,
inventário, carteira (livro-razão), prêmios, banimentos, flags anti-burla,
auditoria, **registo atómico de supremos limitados** e **leilão de
compra/venda com escrow** (0.9.0, só Prismas virtuais — sem dinheiro real) e
**entitlements VIP / Pacote Fundador** (0.11.0, estrutura preparatória com
**pagamentos reais desativados** — sem Pix, checkout nem webhook processado) e,
na **0.21.0**, online real + economia segura: catálogo oficial anti-forja
(180 espécies), encontros rolados pelo servidor (Typemon verificados),
carteira/inventário só com débito do cliente, importação única do save local
com tetos, presença Galático, chat moderado, PvP amigável autoritativo,
trocas com dupla confirmação e escrow, Market preço fixo com taxa 5%,
leilão com anti-snipe e notificações gerais. Detalhe em
`docs/backend-online-0.21.md`. Na **0.23.0**, recompensa por voto
TopIdle preparada (`POST /api/webhooks/topidle`, webhook assinado
HMAC-SHA256, `eventId` idempotente, prêmio virtual de 5 Prismas +
1× Isca Prisma; sem segredo configurado responde 503) — kit/checklist
em `docs/topidle-0.23/`, conforme https://topidle.com/integracao.html.
Na **0.24.0** (lançamento online pronto): a captura no mundo liga ao
encontro oficial — o servidor rola espécie/rank/shiny **e cada tentativa
de Catchboll** (idempotente, máx. 20/encontro), Supremo com serial
atómico na captura, fallback local honesto no cliente, `GET /api/status`
público, `GET /api/admin/metrics` só admin, `MAINTENANCE_MODE`,
headers/rate-limit reforçados e página oficial estática em `site/`.
Guia/runbook: `docs/lancamento-online-0.24.md`. Na **0.27.0**
(lançamento TopIdle + social polish): backend oficial LIVE em
https://typemon-online-server.onrender.com (live 0.26.0 verificado
2026-12-27; 0.27.0 após push+redeploy), `GET /api/status` expõe
`social` (limites públicos de presença/chat/PvP/trocas/Market) e
`topidle.reward` (prémio virtual), kit final em `docs/topidle-0.27/`
e diagnóstico autoDeploy em `docs/lancamento-topidle-social-0.27.md`.
Na **0.28.0–0.30.0**: Rota Viva no `/api/status`, mundo habitado
(presença com posição consentida) e jornada 1.0-beta anunciada
(live 0.30.0 verificado 2026-12-27 19:10 WET). Na **0.31.0**
(beta público vivo + comunidade): evento comunitário semanal
determinístico com objetivo global real — `GET /api/community`,
`POST /api/community/contribute` autenticado e idempotente (máximo
por personagem/semana com teto, tabela aditiva
`community_contributions`) e bloco `community` no `/api/status`.
Detalhe em `docs/beta-publico-vivo-0.31.md`. Na **0.32.0**
(comunidade online real + lançamento; live 0.31.0 verificado
2026-12-27 19:33 WET, /api/community 200): clãs online
de jogadores reais (`/api/clans*`: fundar/entrar/sair/liderança/
chat de clã moderado/pontos da semana das contribuições dos
membros, tabelas aditivas `clans`/`clan_members`/`clan_messages`)
e ranked online seguro (`/api/ranked/leaderboard` +
`/api/ranked/visibility`, opt-in, rating do PvP autoritativo sem
Prismas, tabela `ranked_visibility`), bloco `online_community` no
`/api/status` e evento comunitário com progresso/restante/fim da
semana. RGPD exporta clã/chat/ranked e apagar conta sai dos clãs.
Detalhe em `docs/comunidade-online-0.32.md`. Na **0.33.0**
(GM/concierge seguro; live 0.32.0 verificado 2026-12-27 19:37 WET):
painel web GM em `/admin` (shell sem dados/segredos), RBAC
owner/gm/moderador/suporte/leitura com sessões admin separadas
(8 h), `ADMIN_TOKEN` como bootstrap owner, dashboard/busca/detalhe,
moderação com motivo+confirmação, recompensas virtuais idempotentes
com limites por papel, Supremos revogar/transferir, cancelar
leilão/Market fraudulento com escrow, entitlements conceder/revogar,
anúncios in-game, tickets de suporte jogador↔GM, alertas
anti-fraude e auditoria GM append-only com hash-chain verificável.
Moeda real oficial **BRL/R$** (VIP R$ 10/7d, R$ 30/30d, Fundador
R$ 100 — referência); checkout/Pix continuam desligados.
Detalhe em `docs/gm-concierge-0.33.md`. Na **0.34.0** (ledger Prisma
+ recompensas; live 0.34.0 verificado 2026-12-27 20:19 WET): dupla
entrada, calendário de login 30 dias, presença anti-AFK, voto com
Catchboll e VIP 7 dias por 10 Prismas. Na **0.35.0** (pagamento
oficial desenhado em sandbox/mock): catálogo BRL em breve, ordens/
estados, webhook HMAC idempotente/anti-replay, crédito só pós-webhook
ligado ao ledger, reembolso/chargeback mock, reconciliação/fecho e
aba GM Pagamentos — **dinheiro real desligado**
(`payments_disabled`), sandbox só local fora de produção.
Detalhe em `docs/pagamentos-0.35.md`.

- **Node.js 24** (`node:http`, `node:crypto`, `node:sqlite`) e uma única
  dependência externa, o driver `pg`, usada só quando há `DATABASE_URL`.
- **Sem dinheiro real**: a moeda do jogo (Prismas) é apenas virtual; não há
  pagamentos, contas externas nem publicação automática. VIP/Fundador têm
  preços de catálogo apenas como referência e `payments_enabled: false`.
- **Banco**: SQLite real em arquivo (WAL) em desenvolvimento/local;
  **Postgres via `DATABASE_URL`** em produção (Render + Neon Free — ver
  "Hospedagem no Render" abaixo e `docs/hospedagem-render.md`).

## Como executar

Local (só neste computador):

```sh
cd server
node src/index.js
# ou, da raiz do projeto:
node server/src/index.js
```

O servidor arranca em `http://127.0.0.1:8787` e cria o banco em
`server/data/typemon.db`.

Na rede local (LAN), para o telemóvel/outro PC da mesma rede testar:

```sh
HOST=0.0.0.0 PORT=8787 node server/src/index.js
# cliente aponta para http://<IP-do-PC-na-LAN>:8787
```

> Em LAN o tráfego vai sem encriptação (HTTP). Serve para testes em casa;
> para internet é obrigatório HTTPS (ver "Hospedagem futura").

Testes:

```sh
cd server
npm test   # ou: node --test
```

## Configuração (variáveis de ambiente)

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` no Render: host `0.0.0.0`, porta 10000, `DATABASE_URL` obrigatório, trust proxy ligado. |
| `HOST` | `127.0.0.1` (dev) / `0.0.0.0` (produção) | Interface de escuta. |
| `PORT` | `8787` (dev) / `10000` (produção) | Porta HTTP; o Render injeta a sua. |
| `DATABASE_URL` | *(ausente)* | Postgres persistente (`postgresql://…?sslmode=require`). **Obrigatório em produção** — sem ele o arranque falha (SQLite no Render seria apagado). Nunca commitar nem registar em log. |
| `DATABASE_PATH` | `server/data/typemon.db` | Arquivo SQLite (só dev/local, sem `DATABASE_URL`). |
| `TYPEMON_ALLOW_SQLITE` | *(ausente)* | `1` permite SQLite em `NODE_ENV=production` **só para simulação local**. Nunca definir no Render. |
| `TOKEN_TTL` / `TOKEN_TTL_SECONDS` | `7d` | Validade do token de sessão (`604800`, `12h`, `7d`…). |
| `ADMIN_TOKEN` / `TYPEMON_ADMIN_TOKEN` | *(ausente)* | Segredo da área de administração. Sem ele, o admin fica **desativado** (503). Nunca coloque no código nem no cliente do jogo. |
| `ALLOWED_ORIGINS` (ou `CORS_ORIGIN`) | `*` | Origens CORS permitidas, separadas por vírgulas. `*` é adequado à app móvel (auth por Bearer, sem cookies); para web, listar as origens reais. |
| `TYPEMON_SERVER_NAME` | `Galático` | Nome do servidor mostrado no jogo. |
| `TRUST_PROXY` | ligado em produção | Confiar em `x-forwarded-for` (IP real atrás do proxy do Render) para rate limit/auditoria. |
| `BODY_LIMIT_BYTES` | `262144` | Tamanho máximo do corpo JSON. |

Pagamentos reais (**desligados**): `payments_enabled` é constante
`false`, sem env/override/cliente que o ligue. O desenho 0.35 tem
sandbox mock **só local fora de produção**:
`TYPEMON_PAYMENTS_SANDBOX_MOCK=1` + `TYPEMON_PAYMENT_WEBHOOK_SECRET`
(segredo só do servidor de teste). Em produção a sandbox é sempre
inativa — **não definir estas variáveis no Render**. Ativação real
exige regularização + provedor oficial + código novo; nenhuma chave
pessoal entra no servidor.

Exemplo com admin ativado (gere um segredo longo e guarde-o fora do repo):

```sh
ADMIN_TOKEN='<segredo-longo-aleatorio>' node server/src/index.js
```

## Autenticação

1. `POST /api/auth/register` com `{username, email, password}` ou
   `POST /api/auth/login` com `{identifier, password}` (identifier = usuário
   **ou** e-mail; também aceita `username`/`email`).
2. A resposta traz `{user, token, expires_at}`. Cada login gera um **token
   opaco novo** (256 bits aleatórios).
3. Envie o token em todos os pedidos seguintes:
   `Authorization: Bearer <token>`.
4. `POST /api/auth/logout` revoga o token atual;
   `POST /api/auth/logout-all` revoga todos;
   `POST /api/auth/change-password` troca a senha e revoga as outras sessões.

Segurança das credenciais:

- Senhas com **scrypt** (N=16384, r=8, p=1) e salt aleatório por usuário;
  verificação com `timingSafeEqual`.
- No banco fica **só o hash SHA-256 do token** — um vazamento do banco não
  entrega sessões válidas nem senhas.
- Erros de login genéricos (`invalid_credentials`) e tempo de resposta
  igualado para usuário inexistente (sem enumeração de contas).
- Rate limit básico por IP em login/cadastro; senhas e tokens **nunca**
  aparecem em logs nem na auditoria.

## Endpoints

Todas as respostas são JSON. Erros têm o formato
`{"error": {"code": "...", "message": "..."}}`.

### Públicos / conta

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/health` (ou `/api/health`) | Estado do servidor. |
| POST | `/api/auth/register` | Criar conta (devolve token). |
| POST | `/api/auth/login` | Login por usuário ou e-mail. |
| POST | `/api/auth/logout` | Revogar token atual. |
| POST | `/api/auth/logout-all` | Revogar todos os tokens. |
| POST | `/api/auth/change-password` | `{current_password, new_password}`. |
| GET | `/api/me` | Usuário atual + resumo dos personagens. |

### Personagens (isolados por conta)

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/characters` | Listar personagens da conta. |
| POST | `/api/characters` | `{name, save_state?}` (máx. 6 por conta). |
| GET | `/api/characters/:id` | Personagem com `save_state`. |
| PATCH | `/api/characters/:id` | Renomear `{name}`. |
| PUT/PATCH | `/api/characters/:id/save-state` | `{save_state, expected_version?}` — conflito de versão devolve 409 com `current_version`. |
| GET | `/api/characters/:id/typemons` | Typemons do personagem. |
| POST | `/api/characters/:id/typemons` | `{species_id, nickname?, level?, xp?, shiny?, data?}`. |
| PATCH | `/api/characters/:id/typemons/:typemonId` | Atualizar nível/XP/apelido/dados. |
| DELETE | `/api/characters/:id/typemons/:typemonId` | Remover typemon. |
| GET | `/api/characters/:id/inventory` | Itens com quantidade > 0. |
| POST | `/api/characters/:id/inventory/delta` | `{item_id, delta, idempotency_key?}`. |
| GET | `/api/characters/:id/wallet` | Saldos por moeda + últimos 50 lançamentos. |
| POST | `/api/characters/:id/wallet/delta` | `{amount, currency?, reason?, idempotency_key?}`. |

Um usuário **nunca** lê nem altera personagem, inventário, carteira ou
typemons de outro: recursos alheios respondem 404 (sem revelar existência).

### Supremos limitados (0.9.0)

Exemplares raros com oferta limitada **por espécie/variante**
(`variant_key = "<species_id>:<class>:<rank>:<shiny|normal>"`, ex.
`aurorion:lendario:sss:shiny`). Limites por tier:

| classe | base | shiny | SSS | SSS shiny |
| --- | ---: | ---: | ---: | ---: |
| `lendario` | 50 | 25 | 25 | **10** |
| `mitico` | 25 | 15 | 15 | **5** |
| `galactico` | 15 | 10 | 8 | **3** |

Ranks abaixo de SSS (`SS`/`S`/`A`) usam o tier shiny ou base da classe;
cada `variant_key` tem contador próprio. O claim é atómico
(`BEGIN IMMEDIATE` + `UPDATE` condicional `claimed_count < supply_limit` +
`UNIQUE(variant_key, serial)` + `UNIQUE(instance_key)`): concorrência nunca
ultrapassa o limite, e repetir com a mesma `instance_key` devolve o mesmo
exemplar (`duplicate: true`) sem gastar vaga. Cada exemplar tem serial
(`#01/10`), contador `captured`/`remaining`/`total`, specs e histórico de
proveniência (claim → transferências → venda em leilão). Transferir ou
vender muda o dono/histórico — **nunca cria exemplar novo** nem mexe no
contador.

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/supremes?mine=1&species_id=&tier=&class=` | Registo (contadores) + catálogo de tiers; `mine=1` junta os meus exemplares. |
| GET | `/api/supremes/mine?character_id=` | Meus exemplares (specs + histórico completos). |
| GET | `/api/supremes/:variantKey` | Contador da variante + proveniência pública dos seriais (specs/histórico só do dono). Variante ainda sem claims devolve contador virtual `0/restantes/total`. |
| POST | `/api/supremes/claim` | `{character_id, instance_key, species_id, class, rank, shiny, specs?}` ou `{character_id, instance_key, variant_key}`. 201 novo, 200 duplicado, 409 `supreme_sold_out` com contador. |
| POST | `/api/supremes/transfer` | `{instance_key, to_character_id}` ou `{instance_key, to_username, to_character_name?}`. Recusa exemplar em leilão ativo (409) e destinatário banido (403). |

### Leilão com escrow (0.9.0, só Prismas virtuais)

Ativos: `supreme` (exemplar limitado), `typemon` (de `typemon_instances`)
ou `item` (quantidade do inventário). O snapshot do ativo (espécie, rank,
shiny, serial/série, nível, specs) fica gravado no leilão.

- **Escrow**: item sai do inventário ao listar; supremo fica `listed`
  (não transfere/lista outra vez); typemon listado não edita nem apaga.
  Lance debita o valor total da carteira (`auction_escrow` no
  `wallet_ledger`); ser ultrapassado reembolsa na hora
  (`auction_refund`) + notificação. Subir o próprio lance paga só a
  diferença (reembolso + novo escrow na mesma transação).
- **Compra imediata** (`buy_now_price` opcional): reembolsa o maior lance,
  debita o comprador, transfere o ativo.
- **Taxa de 5%** sobre o preço final (`floor(preço × 5%)`) para a
  tesouraria (`treasury_ledger`, reason `auction_fee`); vendedor recebe o
  líquido (`auction_sale`). Ex.: venda a 1000 → taxa 50, vendedor 950.
- **Cancelamento** só pelo vendedor e **sem lances**; devolve o ativo.
- **Expiração**: liquidação automática (timer de 60 s + preguiçosa no
  início das rotas de leilão). Com lances, o vencedor paga com o escrow já
  debitado (sem novo débito); sem lances, o ativo volta ao vendedor.
  Repetir a liquidação é no-op (transição de status condicional + chaves
  de idempotência determinísticas). Banimento posterior não trava a
  liquidação — escrow/ativo nunca ficam presos.
- Vendedor não licita/compra o próprio leilão; lance mínimo é
  `starting_price` e depois `current_price + 1`; preços 1–10 000 000
  Prismas; duração padrão 48 h, máxima 30 dias (`duration_hours` /
  `duration_minutes` / `duration_seconds` / `ends_at`).
- Criar/lance/buy-now aceitam `idempotency_key`: repetir não duplica
  leilão, débito nem venda.

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/auctions?status=active&asset_type=&mine=1` | Listar leilões (padrão: ativos). |
| POST | `/api/auctions` | `{seller_character_id, asset_type, instance_key\|typemon_id\|item_id+quantity, starting_price, buy_now_price?, duration_hours?, idempotency_key?}`. |
| GET | `/api/auctions/:id` | Detalhe + lances (username/valor/estado). |
| POST | `/api/auctions/:id/bid` | `{character_id, amount, idempotency_key?}` — escrow imediato. |
| POST | `/api/auctions/:id/buy-now` | `{character_id, idempotency_key?}` — compra imediata. |
| POST | `/api/auctions/:id/cancel` | Só vendedor, só sem lances. |
| GET | `/api/auctions/history` | Os meus eventos e leilões (vendi/licitei/venci). |
| GET | `/api/auctions/notifications?unread=1` | Notificações (outbid, vendido, vencido, expirado, supremo recebido…). |
| POST | `/api/auctions/notifications/:id/read` | Marcar notificação como lida. |

Alias sem prefixo: `/supremes…` e `/auctions…` equivalem a `/api/supremes…`
e `/api/auctions…`. Todas exigem `Authorization: Bearer <token>`; conta
banida não reclama, lista, licita nem compra. IDs de personagem das outras
partes e e-mails nunca são expostos; snapshots/specs com chaves de segredo
(`password`/`token`/`secret`…) são recusados.

### Entitlements VIP / Pacote Fundador (0.11.0 — pagamentos desativados)

Estrutura preparatória: catálogo com preços de **referência** e concessão
apenas por admin/teste/recompensa. **Não há Pix, checkout nem webhook
processado**, nenhuma credencial/chave de pagamento no código, e
`payments_enabled: false` em todas as respostas (constante — nenhum env ou
override liga pagamentos).

| product_id | Nome | Preço de referência | Duração |
| --- | --- | ---: | --- |
| `vip_7` | VIP 7 dias | 1000 centavos (R$ 10,00) | 7 dias |
| `vip_30` | VIP 30 dias | 3000 centavos (R$ 30,00) | 30 dias |
| `founder_pack` | Pacote Fundador | 10000 centavos (R$ 100,00) | permanente, serial único |

- Entitlements são da **conta** (`user_id`); `character_id` opcional na
  concessão é só contexto (validado como personagem da conta).
- **Renovação VIP acumulativa**: nova concessão soma os dias a partir de
  `max(agora, expires_at)` vigente; após expirar, parte de agora.
- **Expiração calculada**: VIP vencido passa a `status: "expired"` na
  leitura e na varredura periódica (60 s), com auditoria
  `entitlement.expire` uma única vez; `remaining_seconds` nunca é negativo.
- **Fundador único por conta**, permanente (`expires_at: null`), com
  **serial sequencial único** atribuído em transação (nunca reutilizado);
  segunda concessão com chave nova devolve 409 `founder_already_granted`
  com o serial existente.
- **Idempotência obrigatória** na concessão (`idempotency_key` 8–128,
  única global; `external_ref` opcional também única): repetir devolve
  `duplicate: true` sem somar dias nem gastar serial; reusar a chave para
  outro usuário/produto é 409 `idempotency_conflict`. `metadata` não pode
  conter chaves de segredo (`password`/`token`/`secret`…).
- **Banimento** bloqueia concessão nova (403 `account_banned`, auditado como
  `entitlement.grant_blocked_banned`) e o uso (sessão derrubada/bloqueada
  como nas outras rotas autenticadas). Replay idempotente de concessão já
  feita não cria efeito novo.
- Auditoria: `entitlement.grant`, `entitlement.renew`,
  `entitlement.founder_grant`, `entitlement.expire`,
  `entitlement.grant_blocked_banned` — sem segredos. O jogador também
  recebe notificação `entitlement_granted`.

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/entitlements/products` | Catálogo público de referência (`payments_enabled: false`, `purchasable: false`). |
| GET | `/api/entitlements/me` (alias `/api/me/entitlements`) | Meus entitlements: VIP ativo/tempo restante + Fundador/serial. Exige Bearer. |
| POST | `/api/payments/webhook` | **Desativado**: 501 `payments_disabled`, corpo ignorado, nada é concedido. |
| POST | `/api/payments/checkout` | **Desativado**: 501 `payments_disabled`. |
| GET | `/api/payments/catalog` / `/api/payments/terms` | Catálogo BRL em breve + termos/checklist desenhados (público, sem cobrança). |
| POST/GET | `/api/payments/sandbox/orders` (+`/:id/checkout|cancel`) | Ordens mock **só sandbox local fora de produção**; em produção 501. |
| POST | `/api/payments/sandbox/webhook` | Webhook mock HMAC idempotente/anti-replay (só sandbox); crédito só aqui. |
| GET/POST | `/api/admin/gm/payments*` | GM: ordens mock, reconciliação, fecho diário, export BRL, reversões (RBAC+auditado). |
| POST | `/api/admin/entitlements/grant` | Admin: `{user_id, product_id, idempotency_key, source?: "admin"\|"test_code"\|"reward", external_ref?, character_id?, metadata?}`. 201 novo/renovação, 200 duplicado. `source: "future_provider"` → 501. |
| POST | `/api/admin/users/:id/entitlements` | Idem, com `user_id` no caminho. |
| GET | `/api/admin/entitlements?user_id=` | Admin: estado + histórico de concessões da conta (sem `user_id`, concessões recentes). |

Alias sem prefixo: `/entitlements…` e `/payments…` equivalem às rotas
`/api/…`. Ativar pagamentos no futuro exige regularização, provedor
oficial, verificação de assinatura do webhook, reconciliação/reembolso e
código novo — nunca apenas definir variáveis de ambiente.

### Prêmios

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/rewards` | Prêmios da conta (pendentes e resgatados). |
| POST | `/api/rewards/:id/claim` | `{character_id}` — credita moeda/item **uma única vez**; repetir devolve `already_claimed: true` sem duplicar. |

### Administração

Exigem o cabeçalho `X-Admin-Token: <TYPEMON_ADMIN_TOKEN>` (comparação em
tempo constante). Sem a variável definida, respondem 503.

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/api/admin/users?search=` | Procurar usuários (para obter o `user_id`). |
| POST | `/api/admin/users/:id/ban` | `{reason?, duration_days? \| expires_at?}` — derruba sessões e bloqueia login/ações. |
| POST | `/api/admin/users/:id/unban` | Levantar banimento. |
| POST | `/api/admin/users/:id/flag` | `{flag_type, severity?, character_id?, details?}`. |
| GET | `/api/admin/flags?user_id=` | Listar flags. |
| POST | `/api/admin/rewards` | `{user_id, reward_type: "currency"\|"item", amount/item_id+quantity, reason?, idempotency_key?}`. |
| GET | `/api/admin/audit?limit=&action=` | Eventos de auditoria. |

### Online/economia 0.21.0 (todos com Bearer, exceto health/servers)

| Rota | Descrição |
|---|---|
| `GET /health`, `GET /api/servers` | Versão, Galático online real, planetas em breve sem população fictícia, `payments_enabled:false`. |
| `POST /api/presence/heartbeat`, `GET /api/presence` | Presença TTL 90s, localização validada; 0.29.0: posição x/y no mapa só com `share_position` (clamped, efémera) + atividade em whitelist; sem consentimento/cliente antigo, x/y `null`. |
| `POST/GET /api/chat/messages`, `POST .../:id/report`, `POST /api/chat/block|unblock` | Chat moderado: links fora, palavrões mascarados, anti-spam, denúncia/bloqueio. |
| `POST /api/characters/:id/encounters`, `POST .../encounters/:id/resolve` | Encontro rolado pelo servidor; captura cria Typemon verificado (uma vez). |
| `POST /api/characters/:id/import-local` | Importação única do save local com tetos e idempotência. |
| `GET/POST /api/market/listings`, `POST .../:id/buy|cancel` | Market escrow, taxa 5% Prismas virtuais, só verificados. |
| `GET/POST /api/trades`, `POST /api/trades/:id/accept|decline|cancel|confirm` | Trocas com dupla confirmação e escrow. |
| `GET/POST /api/pvp/matches`, `POST .../:id/accept|decline|cancel` | PvP amigável resolvido no servidor, rating anti-farm, sem Prismas. |
| `GET /api/notifications`, `POST /api/notifications/read-all`, `POST /api/notifications/:id/read` | Notificações gerais. |
| `GET /api/me/online` | Resumo: online, não lidas, trocas/PvP pendentes. |
| Admin: `GET /api/admin/chat/reports`, `POST /api/admin/chat/messages/:id/delete`, `POST /api/admin/users/:id/mute|unmute`, `POST /api/admin/typemons/:id/verify`, `GET /api/admin/treasury` | Moderação e tesouraria virtual. |

Anti-forja 0.21.0: espécie fora do catálogo oficial é recusada; cliente não
credita carteira/inventário (403 + flag); Market/leilão/trocas só aceitam
Typemon verificados; PATCH não muda espécie/rank/shiny.

## Anti-burla (o que já existe)

- **Carteira como livro-razão** (`wallet_ledger`): saldo é a soma dos
  lançamentos, nunca um número editável; saldo não fica negativo.
- **Deltas com teto**: inventário ±10 000 e carteira ±100 000 por pedido;
  acima disso o pedido é recusado, gera **flag** automática
  (`oversized_*_delta`) e evento de auditoria.
- **Idempotência**: repetir um pedido com a mesma `idempotency_key` não
  duplica itens/moeda; resgatar prêmio duas vezes não credita duas vezes.
- **Save com versão** (`expected_version`): duas sessões a salvar ao mesmo
  tempo geram conflito 409 em vez de sobrescrever em silêncio.
- **Banimento efetivo**: revoga sessões na hora e bloqueia login e qualquer
  ação autenticada enquanto ativo (permanente ou com prazo).
- **Auditoria** de cadastro, login (sucesso/falha/bloqueio), personagens,
  deltas, prêmios, bans, flags, ações de admin, claims/transferências de
  supremos e leilões (criar/lance/buy-now/cancelar/liquidar) — sem
  senhas/tokens.
- **Supremos à prova de corrida**: limite verificado por `UPDATE`
  condicional dentro de `BEGIN IMMEDIATE`, com `CHECK
  (claimed_count <= supply_limit)`, `UNIQUE(variant_key, serial)` e
  `UNIQUE(instance_key)` como rede de segurança no esquema.
- **Escrow transacional**: reembolso do lance anterior e débito do novo
  escrow na mesma transação — lance sem saldo faz rollback e o escrow
  anterior continua ativo; um ativo só pode estar num leilão ativo
  (índices únicos parciais).

## Banco de dados

Tabelas: `users`, `characters`, `typemon_instances`, `inventory`,
`wallet_ledger`, `sessions` (só hash do token), `audit_events`, `bans`,
`flags`, `rewards`, `idempotency_keys` e, desde a 0.9.0,
`supreme_registry` (variant_key PK, tier, supply_limit, claimed_count),
`supreme_instances` (instance_key único, serial único por variante, dono
user/personagem, espécie/rank/shiny/classe, status, specs/histórico JSON),
`auctions`, `auction_bids` (escrow), `auction_history`, `notifications`,
`treasury_ledger` (taxa de 5%) e, desde a 0.11.0, `vip_entitlements`
(uma linha por conta: product_id, status active/expired/revoked,
starts_at/expires_at, source, external_ref, idempotency_key, metadata),
`founder_entitlements` (um por conta, serial único sequencial,
expires_at NULL = permanente) e `entitlement_grants` (livro de concessões
preparatório: idempotency_key única global, external_ref única,
duration_days, resulting_expires_at, founder_serial). A migração é
idempotente (`CREATE ... IF NOT EXISTS`): arrancar uma versão nova sobre
um banco anterior cria as tabelas novas sem tocar nos dados existentes. Chaves estrangeiras ligadas,
transações em todas as operações compostas.

Backup: em SQLite, copie `server/data/typemon.db` com o servidor parado (ou
use `sqlite3 typemon.db ".backup copia.db"`). Em Postgres, use o backup/export
do fornecedor (ex.: Neon) ou `pg_dump "$DATABASE_URL"`. Contém hashes de senha
e e-mails — trate como dado sensível e nunca o publique.

Os dois motores partilham o mesmo schema e as mesmas queries (interface async
em `src/db.js`): o adaptador Postgres traduz `?`→`$n`, `INSERT OR IGNORE`→
`ON CONFLICT DO NOTHING` e `LIKE`→`ILIKE`; unicidade case-insensitive de
username/e-mail/nome de personagem via `lower(...)`. Transações usam
`BEGIN IMMEDIATE` (SQLite) ou `BEGIN` + `pg_advisory_xact_lock` (Postgres), e
os pedidos HTTP são serializados numa fila — concorrência de escrita = 1,
como no código síncrono original. Chega para uma instância free; escalar
para várias instâncias exige rever rate limit em memória e essa fila.

## Hospedagem no Render (grátis)

Guia passo a passo em português: **`docs/hospedagem-render.md`** (raiz do
projeto). Resumo: `render.yaml` na raiz define um Web Service Node free
(`rootDir: server`, `npm ci --omit=dev`, `npm start`, healthcheck `/health`);
os dados vivem num **Postgres externo persistente** (Neon Free recomendado)
ligado por `DATABASE_URL`, porque o filesystem do Render Free é efémero e o
Postgres Free do próprio Render expira em 30 dias. `ADMIN_TOKEN` é gerado
pelo Render; nenhum segredo vai no repositório.

Limites honestos do free: o serviço **dorme após ~15 min** sem tráfego e o
primeiro pedido a seguir demora **~1 min** a acordar (cold start) — não é
online instantâneo; 750 h/mês; sem disco persistente. Para voltar ao modo
local basta correr sem `DATABASE_URL` (SQLite em `server/data/`).

## Limitações honestas

- **O cliente ainda é a autoridade do gameplay**: o servidor valida contas,
  posse, tetos, saldos e idempotência, mas `save_state`, capturas e ganhos
  dentro dos tetos são declarados pelo jogo. Um cliente modificado pode
  inflar progresso dentro dos limites — as flags/auditoria ajudam a detetar e
  banir, mas anti-cheat forte exige simular batalhas/capturas no servidor
  (passo futuro).
- Sem verificação de e-mail nem recuperação de senha por e-mail (não há
  serviço de e-mail ligado); recuperação é manual via admin/banco.
- Rate limit em memória, por processo e por IP (em produção usa o IP real
  de `x-forwarded-for` atrás do proxy do Render; com várias instâncias o
  limite seria por instância).
- Admin com RBAC por utilizador/papel (0.33.0); `ADMIN_TOKEN` fica só como bootstrap owner — criar utilizadores no painel e não partilhar o token.
- Sem dinheiro real: qualquer venda futura de Prismas/VIP/Fundador exige
  provedor de pagamento oficial e regularização antes de ativar. O leilão
  é só entre jogadores, em Prismas virtuais; a taxa de 5% vai para a
  tesouraria do jogo (`treasury_ledger`), não para nenhuma conta real.
- Entitlements 0.11.0 são só estrutura: benefícios de gameplay do VIP/
  Fundador ainda não são aplicados pelo servidor (o cliente pode ler
  `/api/entitlements/me`), não há revogação por rota (status `revoked`
  reservado no schema), reembolso/chargeback não existe sem provedor, e o
  serial de Fundador é sequencial global sem limite de oferta definido.
- O claim de supremo confia que o cliente capturou mesmo o exemplar (como o
  resto do gameplay declarado): o servidor garante limite/serial/dono, mas
  provar a captura exige simulação no servidor (passo futuro). Quem
  reclamar primeiro fica com as vagas — vale rate limit/flags/ban para
  abuso, e `instance_key` deve ser gerado por captura no cliente.
- Liquidação de leilões/Market/trocas/PvP expirados corre num timer de 60 s
  por processo e de forma preguiçosa nas rotas (até 100 por passagem).
  Leilão tem anti-snipe desde a 0.21.0 (lance nos últimos 120 s estende).
- 0.21.0: presença/chat são polling (sem WebSocket); PvP é simulado pelo
  servidor, não interativo em tempo real; captura local só vira Typemon
  verificado via encontro oficial no servidor.
