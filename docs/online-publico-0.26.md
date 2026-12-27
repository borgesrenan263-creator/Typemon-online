# Online Público Validado + Polish de Lançamento — Typemon Online 0.26.0

Tema do sprint 12: validar o servidor público real, alinhar
cliente/site/TopIdle à URL oficial, tratar cold start/servidor antigo
sem fingir, e deixar o README do GitHub sem imagens quebradas num
push só-texto. **Sem publicar, sem contas externas, sem pagar, sem
dinheiro real/Pix, sem expor segredos.**

## Estado live verificado (só leitura, 2026-12-27 WET)

- **17:53** — `GET /health` → 200, `version: "0.11.0"`,
  `database: "postgres"`; `GET /api/status` → **404** (rota da
  0.24.0+): o Render ainda não tinha redeployado o commit
  `ae56c1a72a2f14a3b609e9a991d29fa1851f89ec` (0.25.0, 47 ficheiros).
- **17:58** — `GET /health` → 200, **`version: "0.25.0"`**,
  `payments_enabled: false`, `maintenance: false`,
  `uptime_seconds: 310`, Galático `online: 0`; `GET /api/status` →
  **200** com captura oficial ligada, `public_site_url: null`,
  TopIdle não configurado. Ou seja: **o redeploy entrou durante o
  sprint** (auto-deploy atrasado ou manual do coordenador/Renan).
- Conclusão honesta: online público **validado na 0.25.0**; falta só
  o redeploy da 0.26.0 após o próximo push. Cliente/site mostram a
  versão real vista e distinguem servidor <0.24 (sem captura
  oficial) de 0.24/0.25 (captura já ligada, faltam novidades).

## Diagnóstico Render (por ordem de probabilidade)

1. **Auto-Deploy desligado** no serviço (criado à mão, não via
   Blueprint): pushes não disparam deploy. O `render.yaml` não tinha
   `autoDeploy` explícito — corrigido na 0.26.0 (`branch: main` +
   `autoDeploy: true` nos dois serviços), mas um serviço criado à mão
   **não lê** o `render.yaml`: tem de se confirmar no painel.
2. **Deploy falhou** (ver Events/Logs): ex. `npm ci` com lockfile,
   `DATABASE_URL` inválida, ou health check a falhar no arranque.
3. **Root Directory errado**: tem de ser `server` (build
   `npm ci --omit=dev`, start `npm start`, health `/health`).
4. Branch ligada diferente de `main`.

### Correção (Renan/coordenador, ~2 min, sem custo)

1. Render → serviço `typemon-online-server` → **Settings → Build &
   Deploy**: Branch `main`, Root Directory `server`, Build Command
   `npm ci --omit=dev`, Start Command `npm start`,
   **Auto-Deploy: Yes**.
2. **Manual Deploy → Deploy latest commit** e seguir os Logs até
   `Typemon Online backend 0.26.0 ... healthcheck: GET /health`.
3. Confirmar: `GET /health` → `version: "0.26.0"`,
   `payments_enabled: false`, `database: "postgres"`;
   `GET /api/status` → 200 com `features` e `min_client_version`.
4. Se falhar: copiar o erro dos Logs (sem segredos) para diagnóstico;
   não apagar o serviço nem a base Neon (contas/save vivem lá).
5. Depois: cadastro TopIdle + `TOPIDLE_WEBHOOK_SECRET`/`TOPIDLE_GAME_ID`
   no painel (nunca no repo) e voto de teste — checklist em
   `docs/topidle-0.26/checklist-lancamento.md`.

## Cliente 0.26.0 (Godot)

- **Compatibilidade** (`launch_system.gd`): compara versão do servidor
  com a do cliente — atual / servidor antigo / manutenção /
  desconhecido, com texto honesto (versão real, o que pode falhar,
  fallback local dito como tal, nunca `undefined`).
- **Fallback `/health`**: se `/api/status` falhar (pacote antigo), o
  cliente pede `/health`, normaliza (`legacy: true`) e mostra a
  versão real no hub online e na página Lançamento.
- **Cold start**: timeout HTTP 15 s → 50 s (Render free dorme ~15 min,
  1.º pedido até ~1 min), texto de espera por segundos decorridos,
  erro de timeout explicado com próximo passo (Atualizar).
- **Onboarding online** em 4 passos (✓/◐/○) no hub offline e na
  página Lançamento: URL oficial → servidor compatível → conta/
  personagem → captura oficial verificada. Botão **Verificar servidor
  agora** mesmo sem sessão. Save **v16 aditivo**
  (`online_onboarding`: última versão do servidor vista; migração não
  concede nada).
- Presença/chat/PvP/trocas/Market/notificações: estados vazios e
  explicações auditados (uma-mão, sem jogadores fictícios); hub
  pronto mostra também a linha de compatibilidade.
- Contas Galático, menu, leilão, VIP pré-lançamento, Typelog,
  ultimates, Supremos, package e assinatura preservados.

## Site oficial 0.26.0

- Bug corrigido: com `/api/status` 404 o site mostrava
  `vundefined • undefined jogador(es)`. Agora: valida `r.ok`+versão,
  **fallback `/health`** com aviso "a atualizar para a v0.26.0 no
  Render", e **retry de cold start** (8 s/16 s/24 s) com texto de
  espera; manutenção e indisponível explicados.
- Imagens do site em **SVG original leve** (`site/assets/*.svg`):
  refs não quebram num push só-texto nem no deploy estático a partir
  do GitHub. JPG/PNG locais ficam como extra não referenciado;
  `og:image` em SVG deve passar a URL absoluta JPG após domínio.

## GitHub/README sem imagens quebradas

- Capa/screenshots **SVG originais** (2–3 KB cada, gerados por
  `tools/generate_svg_assets.py`): `assets/capa.svg`,
  `assets/icon.svg`, `assets/screenshots/{cidade,batalha,typelog,
  objetivos,login-galatico}.svg`. README do deploy repo só referencia
  SVG (texto UTF-8, entra no snapshot).
- Lista exata do próximo push em `docs/push-github-0.26.md`.

## Backend 0.26.0

- `/api/status`: `min_client_version`, `features` (contas, presença,
  chat moderado, PvP, trocas, Market, leilão, captura oficial,
  Supremos, notificações, RGPD, TopIdle) e `cold_start_note`.
- `/health`: `min_client_version`. Sem segredos/PII, pagamentos
  continuam desativados.

## Limites honestos

- Redeploy Render, cadastro TopIdle, domínio/site público e playtest
  em 2 aparelhos reais continuam do Renan/coordenador (passos acima).
- Captura oficial/Market online **já estão no live 0.25.0**;
  novidades 0.26.0 (features/min_client) chegam no próximo redeploy.
