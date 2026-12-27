# GM / Concierge seguro — 0.33.0 (sprint 19)

Ordem do Renan (2026-12-27 19:26 WET): Jarvis assume como concierge/GM
do jogo e constrói tudo o que for preciso para administrar o game,
incluindo a estrutura de recebimento/transações com a moeda Prisma
(RTM). Plano registado: **0.33 painel GM seguro** (este sprint),
0.34 ledger Prisma, 0.35 pagamento oficial desenhado atrás de
`payments_disabled`. **Dinheiro real continua DESLIGADO** em tudo.

Decisão do Renan (19:43 WET): **"Pode ser tudo em real br"** — a moeda
real oficial do Typemon Online é o **Real brasileiro (BRL/R$)**:
pacotes Prisma, VIP **R$ 10/7 dias** e **R$ 30/30 dias**, Fundador
**R$ 100**, painel GM, relatórios e checkout futuro em R$, via
provedor oficial que aceite Pix/cartão em BRL. EUR/outra moeda só
como conversão informativa, nunca preço oficial. Nada disto ativa
pagamentos: sem Pix pessoal, sem checkout ativo até regularização
fiscal, provedor oficial, termos e decisão expressa posterior.

## Estado live verificado (só leitura, 2026-12-27 WET)

- 19:36 — live ainda **0.31.0** (redeploy 0.32 pendente), Postgres,
  `payments_enabled: false`, Galático online 0.
- **19:37 — já 0.32.0 live** (`/health` ok, uptime 30 s → redeploy
  entrou, Postgres, pagamentos desativados, online 0; `/api/status`
  com comunidade/clã/ranked). A 0.33.0 fica live após push do deploy
  repo (coordenador) + redeploy Render: confirmar `/health` →
  0.33.0, `/api/status` → `gm.panel/rbac` + `announcements`, e abrir
  `/admin` (login GM). Sem redeploy, o cliente diz honestamente que
  o servidor está atrás; nada é inventado.

## Como o Renan usa (concierge)

1. Depois do push+redeploy 0.33, abrir
   `https://typemon-online-server.onrender.com/admin`.
2. Entrar com o **ADMIN_TOKEN bootstrap** (valor só no painel do
   Render; nunca no repo/cliente/chat) → sessão owner de 8 h.
3. Em **Admins**, criar utilizadores da equipa com papel
   (gm/moderador/suporte/leitura) e senhas fortes (≥12), guardadas
   fora do repo. Desativar/repor senha revoga sessões na hora.
4. Dia a dia: **Dashboard** (métricas reais + alertas), **Jogadores**
   (buscar por nome/e-mail/id/personagem, detalhe, ban/mute/flag,
   recompensa, VIP/Fundador), **Tickets** (responder/fechar),
   **Anúncios** (criar/ligar/desligar), **Leilão/Market** (cancelar
   fraudulento devolvendo escrow), **Supremos** (serial/dono,
   revogar/transferir), **Auditoria** (verificar hash-chain).
5. Toda a ação sensível pede **motivo + confirmação** e fica na
   auditoria. Preços mostrados em **R$ (BRL)** só como referência;
   não há botão de cobrança.

## Arquitetura escolhida (e porquê)

Painel **web servido pelo backend** em `GET /admin` (+ `/admin/app.js`,
`/admin/styles.css`, CSP `default-src 'self'`, `noindex`), porque o
GM trabalha melhor em ecrã grande/telemóvel sem instalar nada e o
segredo nunca entra no cliente Godot/APK. O shell público **não tem
dados nem segredos**; tudo exige login admin via API. No cliente
Godot fica só a parte do jogador: **Conta → Suporte GM** (anúncios
ativos + tickets), save v23 aditivo.

## RBAC e sessões admin

- Papéis: `owner` (Renan, tudo), `gm` (moderação, recompensas,
  supremos, market, entitlements, anúncios, tickets, auditoria),
  `moderador` (ban/mute/flags/chat, cancelar listagens),
  `suporte` (tickets + recompensas pequenas), `leitura` (só ver
  dashboard/jogadores/auditoria). Matriz em `server/src/gm.js`;
  permissão negada → 403 + registo na auditoria.
- Utilizadores admin com senha **scrypt**; sessões admin separadas
  das de jogador (token opaco, só hash guardado, **8 h**,
  `TYPEMON_ADMIN_SESSION_TTL`). Papel é lido fresco: despromoção/
  desativação vale já. Login com rate limit; senha errada não
  enumera contas.
- `ADMIN_TOKEN`/`TYPEMON_ADMIN_TOKEN` continua como **bootstrap
  owner** (header `X-Admin-Token` ou login no painel) para compatibi-
  lidade e para criar os primeiros admins. Sem token e sem admins,
  a área admin responde 503 `admin_disabled` (como antes).
- Rate limits admin por ator/IP (leitura/mutação) além do global.

## Dashboard, jogadores, moderação

- `GET /api/admin/gm/dashboard`: contas, personagens, online agora
  (presença real TTL 90 s + lista), capturas oficiais, saldos
  virtuais totais, escrow de leilão, tesouraria, clãs/membros,
  objetivo comunitário da semana, leilões/Market ativos, tickets/
  flags/denúncias abertas, bans/mutes ativos, Supremos reclamados,
  VIP/Fundadores, anúncios ativos, moeda oficial BRL + catálogo de
  referência (R$, não comprável) e **alertas anti-fraude** (saldo
  anómalo > 100 000 Prismas, muitas recompensas em 24 h, flags
  high) — alertas só informam, nunca punem sozinhos.
- Busca/detalhe de jogador: personagens com saldos/Typemon/clã/
  ranked, bans, flags, recompensas, Supremos, tickets, entitlements,
  sessões ativas (contagem) e histórico GM. Sem jogadores inventados.
- Ban/mute/unban/unmute/flag com motivo+duração+confirmação (rotas
  GM); banido perde sessões e **não entra** (login 403, testado).
  Flags têm resolver com motivo; denúncias de chat visíveis.

## Auditoria imutável (hash-chain)

`gm_audit_log` append-only: seq, quem (id/nome/papel), ação, alvo,
motivo, antes/depois resumidos, detalhes seguros, IP, timestamp e
`prev_hash`/`entry_hash` (SHA-256 encadeado via `gm_audit_head`,
atribuído dentro da transação da mutação). **Sem endpoint de apagar/
alterar**; `GET /api/admin/gm/audit/verify` recalcula a cadeia e
deteta adulteração (testado adulterando uma linha). Ações legadas
(ban, recompensa pendente, entitlement, mute, verificar Typemon)
também escrevem na cadeia. Nunca senhas/tokens nos detalhes; não
pôr dados pessoais no motivo.

## Recompensas, Supremos, leilão/Market, VIP/Fundador

- Recompensa GM direta a personagem (`POST /api/admin/gm/rewards`):
  Prismas/moedas virtuais ou item, motivo+confirmação,
  **idempotência obrigatória** (repetir não duplica, testado),
  limites por papel (owner 10 000 / gm 5 000 / suporte 500 Prismas;
  moedas ×10; itens 100/100/10), registo em `wallet_ledger`
  (`gm_reward`) ou inventário + `rewards` + auditoria + notificação.
  Conta banida não recebe. Recompensa pendente legada também ganhou
  teto por papel.
- Supremos: listar registo/serial/dono/estado GM; revogar/restaurar/
  transferir só `owner`/`gm` com motivo+confirmação+auditoria e
  histórico no exemplar. Revogado não transfere nem entra em leilão;
  revogar listado é bloqueado (cancelar listagem primeiro).
  `claimed_count`/supply **nunca** desce nem cria exemplar novo.
- Leilão/Market: listar e cancelar fraudulento com devolução correta
  — lance/escrow volta ao licitante (`auction_refund` idempotente),
  ativo volta ao vendedor, item de Market volta ao inventário;
  cancelar outra vez → 409 sem duplicar (testado).
- VIP/Fundador: ver entitlements, conceder admin interno (rota legada
  com RBAC+auditoria) e revogar com motivo; preços de referência em
  **R$**; `future_provider`/checkout continuam 501
  `payments_disabled`.
- **Regra Renan 19:46 WET:** VIP teste grátis = **1 dia, uma única vez
  por conta** (`POST /api/entitlements/vip-trial`, anti-abuso por
  conta — trocar de personagem não renova; segunda tentativa 409
  testada; uso registado em `entitlement_grants`+auditoria; cliente
  mostra o botão só até usar). Depois do teste, só pagando
  **R$ 10/7 dias** ou **R$ 30/30 dias** quando o checkout oficial
  ativar. **Fundador: nenhum dia grátis** — só pagando **R$ 100**;
  códigos internos de teste não são benefício público e a UI já não
  os oferece (página VIP mostra a regra).

## Anúncios, tickets, cliente

- Anúncios in-game: título/texto moderados (sem links, palavrões
  mascarados), janela de tempo (máx. 90 dias), ligar/desligar;
  ativos em `GET /api/announcements`, no `/api/status` e na página
  Suporte GM do cliente.
- Tickets: jogador abre no cliente (categoria+assunto+texto, sem
  links, máx. 3 abertos e 5/dia), GM lista/responde/fecha/reabre no
  painel, jogador vê resposta no ticket + notificação. Leitura/
  moderador não veem tickets (privacidade).
- Cliente Godot: Conta → **Suporte GM** (anúncios, meus tickets,
  detalhe/responder/fechar, novo ticket com categorias), Social/
  Comunidade/Ajuda ligam para lá; offline/servidor antigo/vazio
  honestos; save **v23** aditivo (só preferências de suporte).

## RGPD

Exportar conta inclui tickets+mensagens, histórico de moderação
sobre o próprio, bans e flags (sem IP do admin). Apagar conta apaga
tickets/mensagens e anonimiza como antes; a auditoria GM de
moderação fica **pseudonimizada** (target_id sem nome/e-mail) por
integridade/anti-fraude — documentado no export, na privacidade do
site e aqui. Anúncios não têm dados pessoais.

## O que falta (0.34 / 0.35)

- **0.34 — Ledger Prisma:** dupla entrada (contas de sistema/
  tesouraria/escrow), ordens, taxas, workflow de reembolsos/
  chargeback, limites, reconciliação e relatórios/exportação em
  **BRL** (preços R$; Prismas como unidade virtual com taxa de
  referência documentada, sem venda ativa).
- **0.35 — Pagamento oficial desenhado:** provedor oficial que aceite
  **Pix/cartão em BRL** atrás de `payments_disabled`, webhooks
  assinados/idempotentes só em sandbox/mock, KYC/idade, termos/
  privacidade e impostos. Ativação real exige regularização fiscal
  em Portugal, provedor oficial, termos e decisão expressa posterior
  do Renan. Nunca Pix pessoal, nunca checkout por atalho.

## Validação

Ver README/CHANGELOG 0.33.0 (números finais) e
`server/test/gm-concierge.test.js` (RBAC, moderação, recompensas
idempotentes, hash-chain adulterada, tickets/anúncios, escrow,
RGPD), `project/tests/v330_test.gd` e E2E com ticket/anúncio.
Capturas 267–279 (painel com dados de exemplo assinalados; sem
jogadores live inventados).
