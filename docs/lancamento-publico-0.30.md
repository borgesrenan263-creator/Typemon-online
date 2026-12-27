# Typemon Online 0.30.0 — Lançamento Público Pronto 1.0-beta

Sprint contínuo 16 (2026-12-27). Arte, código e textos originais.
Sem publicar, sem cadastrar, sem pagar, sem segredos, sem dinheiro
real/Pix. Contas Galático, menu uma-mão, leilão, VIP pré-lançamento,
Typelog, ultimates, Supremos, online, package
`com.typemononline.game` e assinatura preservados; save **v20 aditivo**
(instala por cima mantendo o save).

## Live verificado (só leitura, sem inventar)

- 18:55 WET: `GET /health`+`/api/status` 200 **0.28.0** (uptime
  753 s, Postgres, Rota Viva, prémio TopIdle, pagamentos desativados)
  — push 0.29.0 `4fa9657` ainda aguardava redeploy.
- 19:02 WET: já **0.29.0** (uptime 429 s → redeploy ~18:55;
  `/api/status` com `world_presence.positions: true`, Rota Viva
  Floresta Prisma 2026-W52, online 0, TopIdle por configurar). Mesmo
  padrão: auto-deploy atrasado ~10–30 min ou Manual Deploy; só
  leitura não distingue.
- Para a 0.30: push do deploy repo (lista em `docs/push-github-0.30.md`)
  → confirmar no painel Render Auto-Deploy=Yes/Branch=main/Root=server
  ou Manual Deploy → `/health` **0.30.0** e `/api/status` com
  `public_beta.journey: true`. Até lá o cliente 0.30 funciona com o
  servidor 0.29: jornada/auditoria são do cliente/save, sem fingir
  anúncio do servidor.

## Jornada de estreia 1.0-beta (o coração da 0.30)

- **8 marcos do progresso real** (`public_beta_system.gd`, save v20):
  falar com o Prof. Lume, primeira captura, equipa de 3, primeira
  insígnia de ginásio, descobrir um lugar, Rota Viva, conta Galático
  e mundo habitado. Nada é inventado: cada marco lê missões/stats/
  equipa/insígnias/POIs/Rota Viva/personagem reais do save.
- **Próxima melhor ação** destacada na página (Jogar → Jornada de
  estreia), no lobby (linha ✦ Estreia x/8 + atalho) e com botão direto
  para o sistema certo (lugares/mapa/tipos/missões/viagem/Rota
  Viva/online/mapa habitado). Primeira captura e primeiro ginásio têm
  texto guiado (enfraquecer+Catchboll, cura/tipos/itens, perder nunca
  tira itens/Prismas).
- **Recompensa única por marco** (moedas + Prismas virtuais + item),
  reclamável quando quiser — nada expira, sem FOMO. Veteranos veem
  os marcos já feitos como reclamáveis e são dirigidos a reclamar/
  conteúdo vivo, sem repetir o tutorial à força. Reclamar sem fazer
  ou duplicado é recusado sem custo.
- **Tutorial/ajuda**: tutorial guiado pulável de 6 passos preservado;
  ajuda ganha tópico «Jornada de estreia (1.0-beta)»; página liga
  tutorial, lançamento e voto TopIdle opcional.
- **Retenção/conteúdo vivo/social preservados e ligados**: objetivos
  semanais/conquistas/coleções, Rota Viva semanal, temporada mensal,
  mundo habitado com treinadores reais — a jornada aponta para eles
  em vez de duplicar sistemas.

## Auditoria minuciosa 1.0-beta

- **No jogo** (página da estreia): uma-mão (mão principal, altura dos
  alvos), acessibilidade (texto %, alto contraste, daltonismo,
  flashes, legendas; ícones+padrões além da cor), feedback
  (volumes por canal, vibração, legenda visual por som), performance
  (qualidade, culling, polls com travão, poupança de bateria),
  estados vazios honestos e erros sem perda (captura oficial sem
  resposta não gasta Catchboll; save com checksum+backups; cold
  start mantém local jogável). Cada linha reflete as definições
  reais e diz onde mudar.
- **Lobby corrigido**: com as linhas de Rota Viva/mundo habitado/
  estreia, os atalhos e o botão «Entrar no Mundo» ficavam abaixo da
  dobra a 1560×720. Textos encurtados, sprites/separação compactados
  — atalhos (com ✦ Estreia) e Entrar visíveis na captura 241.
- **Prontidão de lançamento: 10 itens** (novo item 1.0-beta ligado/
  aguardando redeploy) + checklist 1.0-beta na página de lançamento
  e na estreia: servidor, site, TopIdle, Play, sem dinheiro real.
- **Backend**: `/api/status` com `public_beta` (label 1.0-beta,
  jornada, 8 marcos, tutorial pulável, primeira captura/ginásio
  guiados, retenção sem FOMO, auditoria, vazios/erros, pagamentos
  desativados) + features `public_beta_1_0`/`jornada_estreia`/
  `auditoria_acessibilidade`. Sem PII/segredos; progresso é do save.
- **Site**: anuncia jornada 1.0-beta no cartão e a partir de
  `public_beta` do status; versão/cliente 0.30.0; botões só com
  config real (sem URL inventada).

## Lançamento (kits finais, nada cadastrado/pago)

- `docs/topidle-0.30/` (README/checklist/capa/ícone/capturas incl.
  estreia/lobby) e `docs/play-store-0.30/` (ficha/assets/12 capturas).
- Voto TopIdle: bónus opcional de 5 Prismas virtuais + 1× Isca via
  webhook assinado (duplicado 409); sem cadastro nenhum URL é
  anunciado. Play: conta/keystore/AAB/publicação são do Renan.
- `render.yaml` 0.30 com diagnóstico do redeploy; lista exata de push
  em `docs/push-github-0.30.md`.
- Continua do Renan/coordenador: push + redeploy Render, site público,
  cadastro TopIdle + id/segredo só no painel, voto de teste, playtest
  novo jogador + 2 aparelhos.

## Testes e builds

Backend Node **61 PASS / 0 FAIL / 1 skip** (deploy repo idem), Godot
**32 testes, 2.952 PASS / 0 FAIL** (novo `v300_test.gd`: 39 checks),
**E2E Godot↔backend local 26/26** (com `public_beta` no status), site
**99 checks**, capturas `237–246-*.png` inspecionadas. APK
`build/android/typemon-online.apk`: **77.784.141 bytes** (+16.555),
versionCode 33, versionName 0.30.0, package `com.typemononline.game`,
permissão única INTERNET, assinatura debug v2+v3 verificada, sha256
`e23a669607a6ed956d6608f097edce8654e87118f237b08a94a8df65815620f8`.
Web `build/web/`: **83.670.979 bytes** (+16.388).
