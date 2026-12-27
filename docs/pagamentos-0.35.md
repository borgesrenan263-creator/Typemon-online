# Typemon Online 0.35.0 — Pagamento oficial desenhado (sandbox/mock)

Sprint contínuo 21, a partir da 0.34.0. Versão do cliente/backend
**0.35.0**, Android **versionCode 38**, save **v25** (aditivo).

> **Dinheiro real continua DESLIGADO.** `payments_enabled: false` e
> `payments_disabled: true` são constantes. Nenhuma conta de
> provedor foi criada, nenhuma chave real existe, nenhuma API
> externa foi chamada, nenhum Pix/cartão foi cobrado. O desenho é
> executável e testado **só em sandbox/mock local fora de
> produção**; em produção a sandbox é sempre inativa, mesmo com
> variáveis de ambiente ligadas, e o cliente/painel GM nunca ligam
> pagamentos.

## Decisões do Renan que governam este sprint

1. GM/concierge completo, com dinheiro real desligado até
   regularização + provedor oficial + decisão expressa.
2. Moeda oficial **BRL/R$**: VIP **R$ 10/7 dias**, **R$ 30/30
   dias**, Fundador **R$ 100**.
3. VIP teste grátis **1 dia, uma única vez por conta**; Fundador
   **nenhum dia grátis** e sem compra por Prismas.
4. Recompensas 0.34 mantidas: login 30 dias (dia 30 = Lendário S
   + 10 Prismas), presença anti-AFK, voto com Catchboll, VIP 7
   dias por 10 Prismas virtuais.

## Arquitetura

- `server/src/payments.js` — desenho puro e testável: catálogo
  BRL, limites, máquina de estados, adaptadores de provedor
  (desenho), assinatura HMAC de webhook, reconciliação
  provedor↔ordens/ledger, fecho diário, termos e checklist de
  ativação.
- `server/src/app.js` — ordens sandbox, checkout mock, webhook
  mock assinado, crédito pós-webhook ligado ao ledger 0.34
  (`sys:payment_clearing`), reversões mock e endpoints GM.
- `server/src/config.js` — `payments.enabled: false` constante;
  sandbox mock só com `TYPEMON_PAYMENTS_SANDBOX_MOCK=1` **fora de
  produção** (ou override de teste) e segredo de webhook só em env
  do servidor (`TYPEMON_PAYMENT_WEBHOOK_SECRET`). Definir estas
  variáveis em produção **não** ativa nada.
- Cliente (`project/scripts/payments_system.gd` + Economia → Loja
  R$ em breve): catálogo/termos/checklist honestos, botões de
  compra desativados. O cliente nunca credita nem liga a flag.

### Adaptador genérico de provedor (desenho)

Interface que qualquer provedor oficial terá de cumprir:
`createCheckout(order)`, `verifyWebhook(rawBody, headers)`,
`refund(provider_ref, amount, idempotency_key)` e
`settlementFile(date)` para reconciliação. Exemplos apenas como
desenho de capacidades, sem contas/chaves/rede:

| Adaptador | Estado | Métodos desenhados |
|---|---|---|
| Mock local | implementado, só local | Pix/cartão mock |
| Stripe | desenho | Pix/cartão (confirmar BRL/taxas) |
| Mercado Pago | desenho | Pix/cartão/boleto |
| PagSeguro | desenho | Pix/cartão/boleto |

## Catálogo BRL

| Produto | Preço final | Conteúdo |
|---|---:|---|
| Pacote 10 Prismas | R$ 10,00 | 10 Prismas virtuais |
| Pacote 30 Prismas | R$ 30,00 | 30 Prismas virtuais |
| Pacote 60 Prismas | R$ 60,00 | 60 Prismas virtuais |
| VIP 7 dias | R$ 10,00 | benefícios VIP 7 dias |
| VIP 30 dias | R$ 30,00 | benefícios VIP 30 dias |
| Pacote Fundador | R$ 100,00 | permanente, serial numerado |

- Preço final ao jogador com impostos/taxas **estimados** no
  desenho (reserva de planeamento: 5% provedor + 10% fiscal,
  rotulada como estimativa — não são taxas reais de nenhum
  provedor nem aconselhamento fiscal; confirmar com provedor e
  contabilista na ativação). Cada produto expõe
  `price_breakdown` com bruto/taxas estimadas/líquido estimado.
- 1 Prisma = R$ 1,00 é referência contabilística; Prisma é moeda
  virtual **sem resgate, sem cash-out e sem promessa de ganho**.
- **Sem loot box paga**: pacotes fixos, conteúdo conhecido antes.
- Limites desenhados e aplicados em sandbox: **18+ ou
  responsável legal**, teto **R$ 200/dia** e **R$ 500/mês** por
  conta (janelas móveis 24h/30d anti-fraude), máximo 3 ordens
  pendentes, expiração Pix 30 min / cartão 60 min.

## Ordens de compra (máquina de estados)

`created → pending → paid | expired | cancelled`;
`paid → refunded | chargeback`. Nenhum outro salto é aceite
(ex.: `expired → paid` é ignorado e sinalizado).

- Criação sandbox exige conta, personagem próprio, produto do
  catálogo, `idempotency_key` obrigatória e consentimento
  registado (idade/termos/reembolso/privacidade versionados).
  Repetir a mesma chave devolve a mesma ordem; reusar para outra
  ordem é 409. Fundador já ativo é 409 na criação.
- Checkout mock (`created → pending`) gera referência `mock_…`
  sem URL de pagamento, sem QR e com instrução explícita de que
  nada é para pagar. Expiração é aplicada na leitura e no
  webhook: **paid tardio após expiração não credita**.
- **Crédito só após webhook confirmado**: o retorno do checkout
  e o cliente nunca creditam. Prisma entra pelo ledger em dupla
  entrada (`sys:payment_clearing → char:<id>`, emissão registada,
  idempotente por ordem); VIP renova acumulativamente; Fundador
  ganha serial único (pago mas já Fundador fica alerta GM
  `paid_not_credited`, sem serial duplicado).
- Cancelamento pelo jogador em `created/pending`; listagem só
  das próprias ordens.

## Webhooks assinados (mock)

- Header `x-typemon-signature: t=<unix>,v1=<HMAC-SHA256>` sobre
  `t.<corpo cru>`, comparação em tempo constante, tolerância de
  timestamp de 300 s (**anti-replay**: captura antiga é 401 mesmo
  com assinatura válida).
- **Idempotência por `event_id`**: repetir o mesmo evento/payload
  devolve duplicado sem novo crédito; mesmo `event_id` com outro
  payload é 409; segundo evento `paid` para ordem já paga é
  duplicado. Valor/moeda divergentes são 422 sem crédito; ordem
  desconhecida é 404 sem gravar (provedor pode reentregar).
- Respostas: 200 processado/duplicado/ignorado, 401 assinatura,
  404 ordem, 409 conflito de evento, 422 valor, 501 flag
  desligada, 503 segredo sandbox não configurado.
- Guarda-se só hash SHA-256 do payload e resultado — nunca corpo
  cru, segredo ou dados de pagamento.
- Eventos desenhados: `payment.paid`, `payment.expired`,
  `payment.cancelled`, `payment.refunded`,
  `payment.chargeback`. Checkout/webhook **reais**
  (`/api/payments/checkout`, `/api/payments/webhook`) continuam
  **501 `payments_disabled`**, mesmo com flag enviada pelo
  cliente.

## Reembolsos e chargeback (mock)

- Via webhook mock ou GM (owner/gm, motivo + confirmação,
  auditado na hash-chain), só sobre ordem `paid`; repetir é 409.
- Pacote Prisma: reverte no ledger até ao saldo disponível
  (`payment_mock_refund`/`payment_mock_chargeback`); **saldo
  insuficiente** regista a falta (`prismas_shortfall`), sinaliza
  a conta e nunca cria saldo negativo.
- VIP: subtrai a duração comprada e suspende se expirar;
  Fundador: revoga o entitlement. Benefício suspenso, jogador
  notificado, reversão ligada à ordem e ao lançamento do ledger.
- O workflow virtual/mock da 0.34 (`refund_cases`) mantém-se para
  casos GM sem ordem; este é o workflow ligado a ordens.

## KYC, idade, termos e privacidade (desenho PT)

Textos versionados em `server/src/payments.js`, no cliente, em
`site/termos.html` e `site/privacidade.html` — **rascunhos para
revisão legal na ativação**, sem recolher documentos reais:

- Compra `compra-2026-12-27-v1`: pacotes fixos, preço final,
  sem loot box, sem resgate/cash-out/promessa de ganho, crédito
  só pós-webhook, 18+ ou responsável legal.
- Reembolso `reembolso-2026-12-27-v1`: suporte em até 7 dias se
  benefício não consumido (CDC/RGPD a rever), reversão no ledger,
  chargeback suspende benefícios com auditoria.
- Privacidade `privacidade-2026-12-27-v1` (RGPD+LGPD): cartão/Pix
  ficam no provedor oficial, nunca no jogo; guardamos ordem,
  valor, estado, consentimentos e auditoria; exportação da conta
  inclui ordens/consentimentos/reversões mock.
- Idade/KYC: atestação 18+/responsável registada por ordem em
  `payment_consents`; verificação reforçada seria do provedor
  oficial. O jogo não recolhe documentos de identidade.

## Painel GM — aba Pagamentos (mock)

`/admin` → **Pagamentos (mock)**: cartões por estado e total BRL
mock, alertas (flag desligada, paga sem crédito, pendente
expirada, chargeback, falta em reversão, webhook ignorado),
ordens mock com reembolsar/chargeback (owner/gm, motivo +
confirmação), reversões, reconciliação com ficheiro mock colado,
fecho diário mock, exportação CSV/JSON BRL, checklist de
ativação e termos desenhados. Papéis: `payments.read`
(owner/gm/leitura), `payments.manage` (owner/gm),
`payments.export` (owner/gm/leitura); tudo auditado. Em produção
a aba mostra o desenho e zero ordens (sandbox inativa).

## Reconciliação e relatórios fiscais BRL (mock)

- `POST /api/admin/gm/payments/reconciliation` compara linhas de
  liquidação do provedor (ficheiro mock rotulado) com ordens:
  divergências nomeadas (linha sem ordem, valor divergente,
  provedor pago/ordem não paga, paga sem crédito, paga ausente
  do ficheiro, duplicadas), totais e diferença em centavos.
- `POST /api/admin/gm/payments/daily-close` grava o fecho do dia
  (contagens/valores por estado, bruto pago, reembolsos,
  chargebacks, líquido e reservas estimadas), auditado.
- `GET /api/admin/gm/payments/export?format=csv|json` exporta
  ordens BRL mock auditado. São relatórios de desenho; **não**
  substituem contabilidade/fiscalidade real.

## Endpoints novos

- `GET /api/payments/catalog` (público, em breve)
- `GET /api/payments/terms` (público, textos/checklist)
- `POST /api/payments/sandbox/orders` · `GET` idem (só sandbox)
- `POST /api/payments/sandbox/orders/:id/checkout|cancel`
- `POST /api/payments/sandbox/webhook` (assinado, só sandbox)
- `GET /api/admin/gm/payments` (+ `orders/:id`)
- `POST /api/admin/gm/payments/reconciliation|daily-close`
- `GET /api/admin/gm/payments/export?format=csv|json`
- `POST /api/admin/gm/payments/orders/:id/reverse`

`/api/status` anuncia `payments_design`; `/health` anuncia
`payments_design_sandbox_mock: true` com
`payments_enabled: false`.

## Checklist de ativação para o Renan (nenhum passo feito)

1. Decisão expressa do Renan para ativar dinheiro real.
2. Regularização fiscal em Portugal: atividade/empresa, IVA e
   faturação com contabilista.
3. Enquadramento Brasil: vender em BRL a jogadores BR (impostos,
   nota, CDC) com advogado/contabilista.
4. Escolher provedor oficial Pix/cartão BRL (Stripe, Mercado
   Pago, PagSeguro ou outro) e abrir conta empresarial em nome
   do negócio — **nunca Pix pessoal**.
5. Rever termos de compra, reembolso, idade 18+ e privacidade
   (RGPD+LGPD) com advogado; publicar versões finais.
6. Configurar segredos só em env do servidor; nunca no
   cliente/repo.
7. Testar em sandbox do provedor: ordem, Pix expirado, webhook
   assinado/idempotente/replay, reembolso e chargeback.
8. Ligar reconciliação diária provedor↔ledger e relatórios
   fiscais com o contabilista.
9. Ativar por código novo (trocar a constante
   `payments_disabled`) com deploy revisto.
10. Monitorizar primeiras ordens, alertas GM e suporte; tetos
    ativos desde o dia 1.

## Riscos e limites honestos

- Estimativas de taxa/imposto são reservas de planeamento, não
  valores reais; preços podem precisar de ajuste na ativação.
- Atestação de idade não é verificação documental; KYC real é do
  provedor e do enquadramento legal confirmado.
- Sandbox mock prova estados/idempotência/ledger/RBAC, não prova
  integração com nenhum provedor real nem conformidade fiscal.
- Reversão com Prisma já gasto regista falta, não recupera valor
  de terceiros (leilão/Market) automaticamente — decisão GM.
- Live verificado só leitura em **2026-12-27 20:19 e 20:29 WET**:
  **0.34.0** em produção (Postgres, `payments_enabled: false`,
  online 0, ledger/recompensas no ar). A 0.35 só liga após
  push + redeploy; confirmar `/health` v0.35.0 +
  `payments_design` depois do push. TopIdle continua sem
  cadastro; nenhum URL é inventado.

## Validação 0.35.0 (2026-12-27)

- Backend: **85 testes, 84 PASS, 1 skip, 0 fail** (novo
  `payments-sandbox.test.js`: catálogo/estados/HMAC, flag
  desligada recusa checkout/ordem/webhook, ordem→checkout→
  webhook credita 1x no ledger, VIP/Fundador pós-webhook,
  expiração/cancelamento, reembolso/chargeback com saldo
  insuficiente e suspensão, GM RBAC/reconciliação/fecho/export,
  tetos).
- E2E local Godot→backend: **48/48 checks** (catálogo BRL em
  breve, termos/checklist, checkout real recusado com flag do
  cliente). Site: **116 checks, 0 falhas**. Capturas **292–301**
  inspecionadas (loja/termos/checklist/Economia/VIP/recompensas/
  lançamento + painel GM mock rotulado). APK **0.35.0 code 38**,
  `com.typemononline.game`, só permissão INTERNET, mesma debug
  keystore, 75 MB, sha256
  `3b85c844cba246259780bfc660f6c0041654630de2fe48cd0bed0d94977d6bca`;
  web em `build/web/` (80 MB). Suite Godot completa: **37 testes
  locais, 0 falhas** (1.815 checks numerados + testes sem contagem
  todos a passar; E2E à parte). Próximo item do roadmap após GM/RTM desenhado:
  **0.36 mapa/biomas/design + preparação de lançamento**
  (rotina autónoma do roadmap), sem dinheiro real nem publicar
  sem decisão do Renan.
