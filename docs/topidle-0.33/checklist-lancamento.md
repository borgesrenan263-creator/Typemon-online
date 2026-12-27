# Checklist de lançamento online + TopIdle — Typemon Online 0.33.0

Objetivo: pôr o Typemon Online no ar (backend Galático + versão web) e
listá-lo no TopIdle com recompensa por voto. **Estado real (2026-12-27): backend LIVE em https://typemon-online-server.onrender.com**
(health/status ok, Postgres, live **v0.31.0** verificado 19:33 WET
— 19:21 ainda v0.30.0 após o push 0.31.0 `8d37d7c`; redeploy entrou
~19:21, `/api/community` 200 objetivo global 0/1000; atualizar o
repositório com o deploy repo 0.33.0 e confirmar redeploy). Cadastro TopIdle
e qualquer pagamento continuam do Renan. O
plano grátis chega para começar — não pagar plano nesta fase.

Fontes oficiais TopIdle (consultadas em 2026-12-27):
https://topidle.com/integracao.html · https://topidle.com/como-rankear ·
https://topidle.com/termos.html

## Fase 1 — Backend Galático no Render + Neon (grátis)

Guia detalhado existente: `docs/hospedagem-render.md`. Resumo:

- [x] Criar conta no Neon (neon.tech) e um projeto Postgres grátis;
      copiar a connection string com `?sslmode=require`.
- [x] Publicar o repositório de deploy (`deploy/typemon-online-repo/`)
      num repositório GitHub do Renan (sem segredos no código).
- [x] Criar conta no Render (render.com) e um Blueprint a partir do
      `render.yaml` do repositório (plano Free, sem cartão).
- [x] Preencher no painel do Render: `DATABASE_URL` (Neon),
      `ADMIN_TOKEN` (gerado), `ALLOWED_ORIGINS` (origem da versão web,
      quando existir). Deixar `TOPIDLE_*` para a Fase 3.
- [x] Push 0.26.0 (`2ca5753`) + redeploy Render confirmado ~18:10
      (`/health` 0.26.0, `/api/status` features/min_client).
- [ ] Atualizar o repositório GitHub com o deploy repo 0.33.0 (push do
      coordenador/Renan), redeployar no Render e confirmar
      `GET /health` responde `version: 0.33.0` e `/api/status` traz
      `gm.panel/rbac` + `announcements` + `community.event_id` + `online_community.clans/ranked_opt_in` + `public_beta.journey` +
      `topidle.reward` e `payments_enabled: false`.
- [ ] Playtest mundo habitado com 2 aparelhos/contas: ver o outro no
      mapa, balão de chat, convite PvP/troca a partir do mapa, e
      desligar «Partilhar a minha posição» (some do mapa, fica na lista).
- [ ] Painel GM: abrir `/admin`, entrar com ADMIN_TOKEN bootstrap,
      criar utilizadores gm/moderador/suporte/leitura, testar ticket
      do jogo → resposta no painel → jogador vê; anúncio in-game.
- [ ] Playtest comunidade online com 2 contas reais: fundar clã,
      entrar com a segunda conta, chat de clã, enviar contribuição
      comunitária (pontos do clã sobem), ligar opt-in ranked nas duas,
      PvP amigável e confirmar leaderboard/posição (sem Prismas).
- [ ] Criar a conta de teste do Renan no jogo (servidor Galático) e
      validar presença/chat/Market com dois aparelhos ou web+APK.
- [ ] Aceitar os limites do grátis: o Render Free dorme após ~15 min
      sem uso e acorda em ~1 min; avisar os jogadores na página do jogo.

## Fase 2 — Versão web com endereço oficial

- [ ] Publicar a build web (`build/web/`) num alojamento estático
      grátis à escolha do Renan, apontando o cliente para o backend.
- [ ] Definir o **endereço oficial do jogo** (o URL que vai para o
      TopIdle). O TopIdle exige esse endereço e, para a recompensa por
      voto, comprovação de controlo do domínio (DNS, meta tag ou e-mail
      do domínio). Um URL padrão de plataforma pode não bastar para a
      verificação — confirmar no painel; se for preciso, registar um
      domínio próprio do jogo (decisão/custo do Renan).
- [ ] Garantir HTTPS no endereço oficial e, idealmente, o backend no
      mesmo domínio ou subdomínio (ex.: `api.`), porque o webhook do
      TopIdle tem de viver no domínio oficial/subdomínio, em HTTPS na
      porta 443, sem query/fragmento e sem redirects.
- [ ] Testar a versão web de ponta a ponta: login local, conta
      Galático, batalha, save no navegador.

## Fase 3 — Cadastro no TopIdle (grátis)

- [ ] Criar conta no TopIdle e cadastrar o jogo com o endereço oficial.
- [ ] Colar título, descrições e tags de `docs/topidle-0.33/README.md`;
      confirmar a categoria no formulário (recomendado: RPG/MMORPG ou
      a categoria de coleção mais específica disponível).
- [ ] Enviar capa, ícone e screenshots de `docs/topidle-0.33/`.
- [ ] Verificar o jogo (controlo do domínio) para desbloquear a
      recompensa por voto.
- [ ] Não pagar plano: o jogo grátis entra na lista da categoria, na
      busca e ganha página própria indexada; planos só mudam destaque e
      intervalo de voto.

## Fase 4 — Recompensa por voto

- [ ] No painel TopIdle (recompensa → Configurar), escolher o modo
      **identificador do jogador** (`playerIdentifier`) — assim nenhum
      e-mail é enviado ao nosso servidor.
- [ ] Em “Para o programador”, copiar o **segredo do webhook** e colar
      no Render como `TOPIDLE_WEBHOOK_SECRET` (nunca no código/chat).
      Guardar também o id do jogo como `TOPIDLE_GAME_ID`.
- [ ] Registar o endereço do webhook:
      `https://<dominio-oficial-ou-subdominio>/api/webhooks/topidle`
      (ajustar ao domínio real; sem query, sem redirects).
- [ ] Enviar o voto de teste (`vote.test`) do painel: o backend valida
      a assinatura e responde 200 sem creditar prêmio.
- [ ] No jogo (Social → Votar no TopIdle), colar o id do jogo; votar
      com a conta do Renan e confirmar: recompensa pendente de
      5 Prismas virtuais + 1× Isca Prisma aparece e reclama uma vez.
- [ ] Repetir o voto/duplicar a entrega no painel de entregas e
      confirmar que não credita duas vezes (409 já processado).
- [ ] Monitorizar as entregas do webhook no painel TopIdle nos
      primeiros dias (reentregas automáticas até 24h em erro 429/5xx).

## Fase 5 — Divulgação e operação

- [ ] Anunciar o link da página no TopIdle + endereço oficial do jogo
      (canal do Renan), deixando claro: gratuito, sem dinheiro real,
      recompensa de voto é bónus virtual.
- [ ] Recolher feedback no jogo (Conta → Beta fechado) e vigiar
      `/health`, logs do Render e entregas do TopIdle.
- [ ] Só considerar plano pago do TopIdle/Render depois de haver
      jogadores reais e com decisão explícita do Renan.

## Limites honestos

- Sem domínio oficial verificável, a recompensa por voto não liga —
  o jogo pode estar listado, mas o botão de votar no cliente continua
  desativado até haver id cadastrado.
- O backend Free dorme; o primeiro voto após o sono pode demorar a
  entregar, mas o TopIdle reentrega automaticamente.
- Prismas continuam virtuais; compra com dinheiro real continua
  desativada até regularização e provedor oficial.


> Estado 0.33.0 (2026-12-27): live v0.31.0 às 19:33 WET (community/public_beta ligados, objetivo global 0/1000; redeploy 0.31 entrou ~19:21); push do deploy repo 0.33.0 + redeploy Render (Auto-Deploy=Yes/main/server ou Manual Deploy) até /health 0.33.0, /api/community 200 e /api/status com community/online_community/public_beta/world_presence; depois site público, cadastro TopIdle, id/segredo só no painel e voto de teste (409 no duplicado). Sem cadastrar/pagar aqui.
