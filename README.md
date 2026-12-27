# Typemon Online

![Capa do Typemon Online](assets/capa.svg)

**RPG de coleção original em português** — explora Neo Brisa Serena e 6
biomas vivos, captura e evolui **180 espécies** em 60 famílias, vence
ginásios e a Torre Prisma, e joga online no servidor **Galático**.

🌌 **Backend oficial LIVE:** https://typemon-online-server.onrender.com
(`GET /health` · `GET /api/status` live **0.33.0** verificado a 2026-12-27 19:54 WET, painel GM/tickets ligados, pagamentos desativados; 0.34.0 (ledger Prisma em dupla entrada, calendário de login de 30 dias com Lendário S + 10 Prismas no dia 30, presença anti-AFK, voto com Catchboll, VIP 7d por 10 Prismas) após o próximo push+redeploy — painel em `/admin`, detalhe em `docs/ledger-recompensas-0.34.md`)

> **Sem dinheiro real.** Prismas são moeda virtual do jogo; compras,
> vendas e pagamentos reais estão desativados. Arte, código, nomes e
> textos são 100% originais.

## O jogo

| Cidade e biomas | Batalha e captura |
|---|---|
| ![Cidade](assets/screenshots/cidade.svg) | ![Batalha](assets/screenshots/batalha.svg) |
| **Typelog — 180 espécies** | **Objetivos sem FOMO** |
| ![Typelog](assets/screenshots/typelog.svg) | ![Objetivos](assets/screenshots/objetivos.svg) |

- **180 espécies / 60 famílias** com arte pintada própria, shiny,
  animação, ranks D–SSS, naturezas, habilidades e ultimates.
- **Mundo vivo:** cidade habitada + Floresta, Praia, Céu, Vulcão,
  Caverna e Neve, com POIs, segredos, clima, dia/noite e NPCs.
- **Progressão:** história com 6 ginásios e Campeã Prisma, missões
  diárias/semanais, Temporada Prisma mensal, Torre de 20 andares,
  objetivos semanais, conquistas, coleções e **Rota Viva Prisma semanal**
  (bioma em destaque, NPC guia, missões calmas, coleção permanente e
  diário de campo) — **retenção sem FOMO**
  (recompensas completas são entregues automaticamente na virada).
- **Online Galático:** contas, presença por bioma, chat moderado com
  frases rápidas, PvP amigável, trocas com dupla confirmação, Market e
  leilão entre jogadores com escrow, notificações com atalho,
  confirmação em 2 toques nas ações de economia, Supremos de edição
  limitada com serial global e **captura oficial anti-forja** (o
  servidor rola encontro e cada tentativa).
- **Jornada de estreia 1.0-beta:** 8 marcos guiados do progresso
  real (primeira captura/ginásio incluídos), próxima ação no lobby,
  recompensas únicas sem FOMO e auditoria de acessibilidade no jogo.
- **Comunidade viva:** evento semanal (capturas/vitórias/exploração/
  colheita) com patamares pessoais e objetivo global real somando
  contribuições de treinadores reais — sem jogadores fictícios,
  sem rankings de vergonha e sem FOMO.
- **Clã online + ranked seguro:** clãs de jogadores reais com chat
  moderado, liderança e pontos da semana da comunidade; leaderboard
  ranked só com opt-in, sem Prismas em jogo e anti-farm por par.
- **Acessível e uma-mão:** menu pelo polegar, daltonismo com padrões,
  alto contraste, texto escalável, legendas de sons, reduzir
  efeitos/flashes, tutorial guiado pulável e ajuda contextual.
- **Clientes:** APK Android e build web (Godot 4) com fallback local
  honesto sem rede — o servidor oficial já vem pré-preenchido no login.

![Login Galático](assets/screenshots/login-galatico.svg)

## Arquitetura

```
Cliente Godot 4 (APK Android + Web)
        │  HTTPS · JSON · token de sessão
        ▼
Backend Node.js (este repositório: server/)
  contas · personagens · encontros/captura oficial · carteira ledger
  presença/chat/PvP/trocas · Market/leilão escrow · Supremos
  status/métricas/manutenção · webhook TopIdle (voto → bónus virtual)
        │
        ▼
Postgres (Neon) em produção · SQLite em dev/testes
```

- `server/` — API autoritativa (`pg` é a única dependência). O cliente
  nunca credita moeda nem forja espécies: catálogo oficial, ledger,
  idempotência e rate limits no servidor.
- `site/` — página oficial estática (landing, privacidade/termos,
  estado ao vivo via `/api/status`), sem rastreio nem cookies.
- `render.yaml` — Blueprint Render: Web Service Node + Static Site.
- `docs/` — guias de hospedagem, lançamento, beta/RGPD e TopIdle.
- `assets/` — capa, ícone e screenshots **SVG originais leves** (texto,
  entram no push; PNG/JPG locais não são referenciados).

## Como rodar (local)

```sh
cd server
npm ci
npm test          # suite completa (SQLite temporário)
npm start         # http://127.0.0.1:8787  (GET /health)
```

Variáveis de exemplo em `server/.env.example`. **Nunca** commitar
segredos: `DATABASE_URL`, `ADMIN_TOKEN` e segredos de webhook vivem
só no painel do provedor.

## Deploy (Render + Neon)

1. Criar projeto Postgres grátis no **Neon** (Europa) e copiar a
   connection string com `?sslmode=require`.
2. No **Render**, criar Blueprint a partir do `render.yaml` deste
   repositório (backend Node Free + site estático Free).
3. Preencher no painel: `DATABASE_URL` (Neon) e guardar o
   `ADMIN_TOKEN` gerado num gestor de senhas. `PUBLIC_SITE_URL` e
   `ALLOWED_ORIGINS` quando o endereço oficial do site existir.
4. Confirmar `GET /health` → `version: 0.29.0` e `GET /api/status` → 200
   com `world_presence.positions` + `live_content.rota_viva`,
   `payments_enabled: false`, `database: postgres`.
5. Pushes para `main` redeployam automaticamente no Render.

Guia completo e runbook: `docs/hospedagem-render.md` e
`docs/lancamento-online-0.24.md`. Checklist TopIdle:
`docs/topidle-0.29/checklist-lancamento.md`.

> O plano grátis do Render dorme após ~15 min sem uso; o primeiro
> pedido pode demorar ~1 min a acordar o serviço.

## Roadmap

- ✅ Mundo vivo, história, batalha/caça, arte premium das 180 espécies
- ✅ Backend/online autoritativo, economia segura, beta/RGPD
- ✅ Temporada Prisma, clã/ranked locais, captura oficial, site oficial
- ✅ **0.25.0** — polimento de lançamento, retenção sem FOMO, tutorial/ajuda
- ✅ **0.26.0** — online público validado: compatibilidade/cold start,
  onboarding, README/site em SVG (push só-texto sem imagens quebradas),
  `autoDeploy` explícito no Blueprint
- ✅ **0.27.0** — lançamento TopIdle (kit final, URL oficial, checklist)
- ✅ **0.28.0** — conteúdo vivo (Rota Viva semanal sem FOMO) + TopIdle pronto
  + social polish (presença/chat/PvP/trocas/Market/notificações,
  confirmação 2 toques, fetch por página); live 0.26.0 validado
- ✅ **0.29.0** — mundo habitado (treinadores reais no mapa, posição
  consentida, convites PvP/troca, balões de chat, culling) + lançamento
- ⏳ Push+redeploy Render 0.29.0 → cadastro TopIdle → validação 2 aparelhos
- ⏳ Site público/domínio + cadastro TopIdle + voto de teste (webhook pronto)
- ⏳ Guildas/ranked online reais, novas famílias/biomas sazonais
- ⏳ Play Store (conta de desenvolvedor e keystore de release do autor)

Histórico por versão: [CHANGELOG.md](CHANGELOG.md).

## Licença e avisos

Código, arte, nomes e textos **originais**, © o autor. Todos os
direitos reservados — ver [LICENSE](LICENSE). Este repositório é
público para transparência e deploy; não é uma licença de reutilização
comercial da marca/arte. Sem afiliação com qualquer outra franquia de
coleção de monstros. Prismas são virtuais e sem valor monetário;
nenhuma compra/venda com dinheiro real está ativa.
