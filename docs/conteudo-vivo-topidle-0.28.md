# Conteúdo Vivo + Lançamento TopIdle Pronto — Typemon Online 0.28.0

Tema do sprint 14: conteúdo vivo original de retenção (Rota Viva Prisma
semanal) + lançamento TopIdle pronto a executar (kit, prontidão no jogo,
site e deploy repo atualizados), com auditoria minuciosa de telas/fluxos.
**Sem publicar, sem cadastrar contas, sem pagar, sem dinheiro real/Pix,
sem segredos, sem copiar.** Save **v18 aditivo**; contas Galático, menu
uma-mão, leilão, VIP pré-lançamento, Typelog, ultimates, Supremos,
online, package e assinatura preservados.

## Estado live verificado (só leitura, 2026-12-27 WET)

Backend oficial: https://typemon-online-server.onrender.com

- **18:30** — `GET /health` 200 `version: "0.26.0"` (uptime 1212 s,
  Postgres, `payments_enabled: false`, Galático online 0);
  `GET /api/status` 200, captura oficial ligada, `public_site_url: null`,
  TopIdle `configured: false`. Ou seja: mesmo após o push 0.27.0
  `051d3d1e87cf1852fa9ea74ff9c5244539f46d1f`, o Render ainda não tinha
  redeployado.
- **18:37** — `GET /health` 200 **`version: "0.27.0"`** (uptime 362 s);
  `GET /api/status` 200 com `social`, `topidle.reward` (5 Prismas
  virtuais + 1× Isca Prisma, `virtual_only: true`) e features
  `social_polish_confirmacao_2_toques`/`topidle_kit_final`.
  **O redeploy entrou durante o sprint** (~18:31; auto-deploy atrasado
  ou Manual Deploy do coordenador/Renan — não dá para distinguir só
  leitura, e não se inventa).
- Conclusão honesta: online público **validado na 0.27.0**; falta o
  push + redeploy desta 0.28.0, site público com endereço oficial,
  cadastro TopIdle e playtest em 2 aparelhos.

### Diagnóstico autoDeploy (deploy repo)

- O `render.yaml` já tinha `branch: main` + `autoDeploy: true` nos dois
  serviços e foi atualizado para 0.28.0 com este diagnóstico. Se o
  serviço foi criado à mão (não via Blueprint), o Render **não lê** o
  `render.yaml`: as definições vivem no painel.
- Padrão observado em 3 sprints: push → live antigo durante minutos →
  redeploy entra atrasado (0.25→0.26 às ~18:10; 0.26→0.27 às ~18:31).
  Causas prováveis, por ordem: (1) auto-deploy lento/fila do plano
  grátis; (2) Manual Deploy do coordenador; (3) Auto-Deploy desligado
  no painel. Sem acesso ao painel não se afirma qual foi.
- Correção/confirmação (Renan/coordenador, ~2 min, sem custo):
  Render → `typemon-online-server` → **Settings → Build & Deploy**:
  Branch `main`, Root Directory `server`, Build `npm ci --omit=dev`,
  Start `npm start`, Health Check `/health`, **Auto-Deploy: Yes**.
  Depois do push 0.28: seguir Events/Logs e confirmar
  `GET /health` → `version: "0.28.0"`, `payments_enabled: false`,
  `database: "postgres"`; `GET /api/status` → `live_content.rota_viva`
  + `topidle.reward`. Se não disparar em ~10 min: **Manual Deploy →
  Deploy latest commit**. Nunca apagar serviço/base Neon (contas e
  progresso vivem lá).

## Conteúdo vivo — Rota Viva Prisma (`live_content_system.gd`)

Novo módulo puro `TypemonLive` + save v18 aditivo (migração não concede
nada; baseline do progresso atual).

- **Bioma em destaque semanal**: rotação determinística dos 6 biomas
  pela semana ISO (ciclo de 6 semanas, igual para todos, espelhada no
  `/api/status` do backend como `live_content`). Semana atual
  (2026-W52): Rota das Clareiras Cantantes, Floresta Prisma.
- **6 NPCs guias originais** (Lume, Salma, Runa, Fagulha, Alva, Aira),
  cada um com fala, dica de tipos e **presente semanal idempotente**
  (item do Market, 1×/semana).
- **3 missões calmas/semana** (de um conjunto de 6, rotação
  determinística) por delta das estatísticas reais: capturas,
  vitórias, batalhas, evolução, drops, POI. **Sem FOMO**: completa sem
  reclamar é entregue automaticamente na virada; semanas saltadas sem
  dívida; relógio recuado seguro; histórico das últimas 12 rotas.
- **Coleção permanente do bioma**: famílias desse bioma na coleção real
  (10/bioma), marcos 2/5/8 com recompensa única por bioma/marco —
  nada desaparece quando a rota roda.
- **Diário de campo**: 6 páginas originais dos guias; abre com 2
  famílias do bioma ou quando está em destaque (convite, não pedágio).
- **Onde vive**: Menu → Jogar → 🧭 Rota Viva Prisma (visível sem
  scroll), atalho no lobby com a rota da semana, ligação em Objetivos,
  ajuda contextual nova (Rota Viva + TopIdle). Uma-mão, barras de
  progresso legíveis, feedback + legendas de som ao reclamar, estados
  vazios úteis (coleção a zero, diário fechado, histórico vazio).

### Balanceamento (simulação determinística)

Gerado por `tests/live_balance_sim.gd` (reproduzível):

| Semana | Bioma em destaque | Rota | Missões | Teto moedas | Teto Prismas |
|---|---|---|---|---|---|
| 2027-W01 | Caverna Prisma | Rota dos Ecos de Cristal | Treino, Olho, Capturas | 1400 | 6 |
| 2027-W02 | Vulcão Prisma | Rota da Cinza Dourada | Nova forma, Mapa, Vitórias | 1900 | 8 |
| 2027-W03 | Vale Nevado Prisma | Rota da Aurora Silenciosa | Olho, Capturas, Treino | 1400 | 6 |
| 2027-W04 | Ilhas do Céu Prisma | Rota das Cartas ao Vento | Mapa, Vitórias, Nova forma | 1900 | 8 |
| 2027-W05 | Floresta Prisma | Rota das Clareiras Cantantes | Capturas, Treino, Olho | 1400 | 6 |
| 2027-W06 | Praia Prisma | Rota da Maré de Pérolas | Vitórias, Nova forma, Mapa | 1900 | 8 |

Ciclo completo (6 semanas, tudo reclamado): **9.900 moedas + 42 Prismas
virtuais + 18 itens de missão + 6 presentes de NPC** (média semanal
1.650 moedas + 7,0 Prismas). Coleção permanente: 3.600 moedas + 17
Prismas por bioma (única); 21.600 + 102 para completar os 6. Leitura:
a rota soma retenção nova sem inflacionar a economia (comparar:
objetivos semanais 0.25 pagam 600–1.100 moedas/2–5 Prismas cada,
4/semana); metas calmas (6 capturas/8 vitórias/12 batalhas) cabem em
sessões curtas. Sem dinheiro real.

## Lançamento TopIdle pronto

- **Prontidão no jogo** (Social → 🚀 Lançamento online): auditoria de
  8 itens com estado real e próximo passo (backend, versão/redeploy,
  site público, cadastro, webhook, conta Galático, voto de teste,
  conteúdo vivo) + score — nunca inventa URL/id/segredo.
- **Kit final** `docs/topidle-0.28/`: textos PT atualizados com a Rota
  Viva, capa/ícone, 15 capturas (incl. rota/prontidão), checklist de
  cadastro com estado live real. `docs/play-store-0.28/` idem.
- **Site** (`site/`): cartão Rota Viva, estado 0.28.0, `app.js` anuncia
  a rota da semana a partir de `live_content` do `/api/status` (com
  fallback honesto se o servidor estiver atrás), botões Jogar/APK/Votar
  continuam configuráveis e desativados sem endereço/cadastro reais.
- **Backend** `/api/status`: `live_content` (semana, bioma/rota atual e
  seguinte, `no_fomo: true`) + features `rota_viva_semanal`,
  `conteudo_vivo_sem_fomo`, `topidle_pronto`. Sem segredos/PII;
  pagamentos desativados por constante. Webhook TopIdle inalterado
  (HMAC, idempotente, `vote.test` não paga, 503 sem segredo).
- **Sem cadastrar/pagar/segredos/URL inventada** — cadastro, domínio,
  id/segredo no painel e voto de teste continuam do Renan.

## Auditoria minuciosa (tela/fluxo) aplicada

- Login: rodapé de versão deixou de estar fixo em 0.27.0 (passou a
  dinâmico — nunca fica atrás outra vez); estado live real no texto.
- Menu Jogar: Rota Viva visível sem scroll (logo após Missões);
  botões do menu home 118→106 px de altura (4 linhas cabem melhor,
  alvos continuam grandes para uma mão).
- Lobby: atalho 🧭 Rota Viva + linha da rota da semana; atalhos
  compactados (92×52) para o botão Entrar não cortar.
- Votar: linha do identificador só aparece quando o botão de votar
  está ligado (antes sugeria voto possível sem cadastro).
- Lançamento: prontidão 8 itens + diagnóstico de redeploy com horas
  reais; Objetivos/Ajuda ligam à Rota Viva e ao TopIdle.
- Acessibilidade/performance: ícones + texto (nunca só cor), barras
  ●○ com números, texto escalável herdado, legendas de som nos
  feedbacks da rota, zero pedidos de rede novos no cliente (rota é
  local/determinística; backend só anuncia no status já existente).

## Limites honestos

- Push GitHub 0.28, redeploy Render, site público/domínio, cadastro
  TopIdle (+ id/segredo no painel), voto de teste e playtest em
  2 aparelhos reais continuam do Renan/coordenador (passos acima).
- Live validado é **0.27.0**; novidades 0.28 (`live_content`, kit
  pronto) chegam no próximo redeploy. Cliente/site dizem a versão real.
