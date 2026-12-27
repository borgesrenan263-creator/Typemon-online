# Polimento Final de Lançamento + Retenção sem FOMO — Typemon Online 0.25.0

Tema do sprint 11: auditar o jogo início→fim, corrigir asperezas,
adicionar retenção saudável (sem FOMO) e deixar o kit de lançamento
(TopIdle/Play/site/backend/deploy) sincronizado com o estado real.
**Sem publicar, sem criar contas, sem pagar, sem dinheiro real/Pix.**

## Auditoria início→fim (o que foi verificado/corrigido)

- **Login/cadastro/lobby:** nota de versão atualizada (0.25.0);
  estado vazio de personagens explicado; lobby com atalhos novos
  🏆 Objetivos / ❓ Ajuda, dica de tutorial e recompensas prontas no
  objetivo do lobby; painel do lobby compactado (sprites/título/botão
  Entrar) para caber em ecrãs baixos sem cortar o botão principal.
- **Mundo/batalha/captura:** textos de caça automática e carregamento
  normalizados para PT-PT ("a procurar", "A carregar", "A entrar",
  "A preparar"); captura oficial/fallback honesto da 0.24 preservados.
- **Menu/economia/social/online/beta:** categorias uma-mão intactas;
  Jogar ganha Objetivos, Conta ganha Ajuda; "Toca numa opção" (PT-PT);
  imperativos normalizados ("cola a URL", "sai/abre/entra", "exporta e
  cola"); estados offline/conectando/erro/vazio e beta/RGPD revistos
  sem regressão (suite completa verde).
- **Feedback/legendas/sons:** reclamar recompensa toca som `reward`
  com legenda; erro toca `error` com legenda explicativa.
- **Acessibilidade/performance:** barras de progresso com glifos
  legíveis (●/○, sem tofu ▰/▱ que a fonte não tinha); alvos grandes
  uma-mão mantidos; retenção é lógica pura sobre estatísticas já
  existentes (sem custo por frame).

## Retenção sem FOMO (novo `retention_system.gd`)

- **Objetivos semanais:** 4 de 8, determinísticos pela semana ISO,
  progresso por delta das estatísticas reais (baseline no início da
  semana). Ao virar a semana, recompensas completas por reclamar são
  **entregues automaticamente**; semanas saltadas não viram dívida;
  relógio recuado mantém a semana guardada. Sem streak punitivo, sem
  contadores de urgência.
- **Conquistas permanentes:** 9 marcos × 3 escalões (capturas,
  vitórias, evoluções, insígnias, POIs, segredos, espécies, shiny,
  nível), recompensa idempotente por escalão, nunca expiram.
- **Coleções:** espécies/180, famílias/60, biomas/6, tipos/11 e ranks
  S+ lidos da coleção real, com marcos reclamáveis idempotentes.
- **Tutorial guiado pulável:** 6 passos (mover, caçar, batalhar,
  capturar, menu uma-mão, sem pressa/sem dinheiro real), cada um com
  atalho para a página certa; pular/rever a qualquer momento, nunca
  bloqueia o jogo.
- **Ajuda contextual:** 10 temas curtos (captura, ranks, tipos,
  economia, leilão, online, VIP, temporada, acessibilidade, save),
  marcados como lidos.
- Página nova **Jogar → 🏆 Objetivos e conquistas** e **Conta → ❓
  Ajuda e tutorial** (uma-mão); save **v15 aditivo** (migração não
  concede nada; baseline nasce do progresso atual).

## Preparação de lançamento

- Kits atualizados com capturas do estado real: `docs/topidle-0.25/`
  (textos PT com objetivos/tutorial, capa/ícone, screenshots novas de
  objetivos/tutorial + cidade/batalha/Typelog, checklist) e
  `docs/play-store-0.25/` (ficha, feature graphic, ícone, screenshots).
- Site oficial sincronizado (0.25.0, objetivos/tutorial mencionados,
  botões continuam configuráveis/vazios sem URL inventada) — 74 checks.
- Backend 0.25.0 (versão/health/status), deploy repo sincronizado e
  testado; `render.yaml` atualizado. Segurança da 0.24 mantida
  (headers/CORS/rate limits/manutenção/métricas só admin).
- Contas Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog,
  ultimates, Supremos, online, package e assinatura preservados.

## Limites honestos

- Deploy Render/Neon, domínio, cadastro TopIdle, conta Play e
  playtest em aparelho real continuam do Renan (checklist em
  `docs/topidle-0.25/checklist-lancamento.md` e
  `docs/lancamento-online-0.24.md`).
- Retenção é local (como temporada/clã/ranked); recompensas são
  moedas/Prismas virtuais/itens — nunca dinheiro real.
