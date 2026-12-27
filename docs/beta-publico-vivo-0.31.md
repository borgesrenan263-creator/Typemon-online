# Beta Público Vivo + Comunidade — 0.31.0 (sprint 17)

## Estado live verificado (só leitura, 2026-12-27 WET)

- 19:08 — `/health` ainda **0.29.0** (uptime ~13 min) após o push
  0.30.0 `4e73772`.
- 19:10 — `/health` já **0.30.0** (uptime 70 s → redeploy ~19:09,
  Postgres, `payments_enabled: false`, Galático online 0 jogadores).
- `/api/status` 0.30.0: `public_beta.journey=true` (8 marcos),
  `world_presence.positions=true`, Rota Viva `2026-W52` Floresta Prisma,
  prémio TopIdle 5 Prismas + 1× Isca, `public_site_url: null`,
  TopIdle por configurar. Redeploy atrasado ~10–30 min, como antes.
- A 0.31.0 fica live após push do deploy repo + redeploy Render
  (confirmar Auto-Deploy=Yes/Branch=main/Root=server no painel, ou
  Manual Deploy → Deploy latest commit) até `/health` dizer 0.31.0 e
  `/api/status` trazer `community.event_id`.

## Comunidade viva (`community_system.gd`, save v21 aditivo)

- **Evento comunitário semanal** determinístico (semana ISO, rotação de
  4): Festival das Capturas (10 capturas), Mutirão de Vitórias
  (15 vitórias), Semana da Exploração (20 batalhas), Colheita Prisma
  (8 drops). A contribuição pessoal é o **delta real** das estatísticas
  desde a baseline da semana — migração nunca concede nada.
- **3 patamares pessoais** (25/50/100%): recompensa única por
  semana/patamar (moedas + Prismas virtuais + item), reclamar explícito
  e idempotente; **na virada da semana, patamares completos por
  reclamar são entregues automaticamente** — sem FOMO, sem dívida,
  relógio recuado mantém a semana guardada, histórico de 12 semanas.
- **Objetivo global real** (servidor): meta semanal por evento
  (500/750/1000/400) somando contribuições enviadas por personagens
  reais. Offline ou servidor antigo: a página diz «por confirmar» e o
  evento local continua jogável — nenhum total fictício.
- **Hub da comunidade** numa página (Social → Comunidade viva): evento,
  objetivo global, clã local (fundado/vazio honesto, NPC identificados),
  ranked local (rating/escalão, NPC nomeados), temporada do mês, Rota
  Viva e mundo habitado — cada um com atalho de uma mão.
- Próxima melhor ação calma, auditoria uma-mão/acessibilidade/
  performance/feedback-legendas/vazios-erros e checklist beta público
  vivo com estado real (redeploy/site/TopIdle/Play do Renan).

## Backend 0.31.0

- Tabela aditiva `community_contributions` (SQLite + Postgres via
  schema comum): PK `(character_id, week_key)`.
- `GET /api/community` — evento da semana + total/contribuidores reais.
- `POST /api/community/contribute` — autenticado, personagem do próprio
  utilizador (404 para alheio), valor validado, **teto por
  personagem/semana** (50/60/80/40), guarda o **máximo** (reenvio
  idempotente, nunca duplica nem reduz), auditoria, manutenção respeitada.
- `/api/status` ganha bloco `community` + features
  `comunidade_viva`, `evento_comunitario_semanal`, `objetivo_global`.
- Privacidade: o total público é agregado sem nomes; a contribuição só
  é enviada quando o jogador toca em enviar (site/privacidade atualizados).

## Site/kits

- Site anuncia comunidade viva e lê `community` do `/api/status`
  (evento + objetivo global real quando o servidor 0.31 estiver live).
- Kits finais `docs/topidle-0.31/` e `docs/play-store-0.31/` com
  capturas da comunidade; checklist de lançamento atualizado.
  Sem cadastrar/pagar/segredos/URL inventada.

## Preservado

Save aditivo (v20→v21), contas Galático, menu uma-mão, leilão, VIP
pré-lançamento, Typelog, ultimates, Supremos, online, package
`com.typemononline.game` e assinatura. Sem publicar, sem dinheiro
real/Pix, sem contas externas, arte/textos originais.

## Limitações honestas

- Objetivo global só tem total real após redeploy 0.31 **e**
  contribuições reais enviadas; a foto 249 usa total de exemplo
  injetado para a UI (assinalado no script de capturas).
- Clã/ranked continuam locais/NPC identificados; clã online real e
  ranked online continuam fora (PvP amigável real já existe no Galático).
- Push GitHub/redeploy, site público, cadastro TopIdle, Play Store e
  playtest com jogadores reais continuam do Renan/coordenador.
