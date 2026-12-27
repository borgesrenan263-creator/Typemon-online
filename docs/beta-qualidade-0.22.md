# Beta fechado + Qualidade/Performance/APK — 0.22.0 (Fases 8/9 executáveis)

Sprint contínuo 8. Tudo o que não depende de contas/publicação está
implementado e testado localmente; nada foi publicado, nenhuma conta
externa criada, nenhum AAB de loja/keystore de release gerado, nenhum
pagamento ativado. Prismas virtuais, arte/textos originais.

## Beta fechado no jogo (Menu → Conta → 🧪 Beta fechado, uma-mão)

- **Feedback local exportável** (`beta_system.gd` + página própria):
  categoria (bug/sugestão/balanceamento/arte/texto/performance/outro),
  gravidade (leve→bloqueia), título+descrição validados com explicação,
  contexto sem PII (versão/local/qualidade/nível/insígnias/coleção/
  minutos), e-mails e links mascarados ao guardar, teto de 50 mais
  recentes, lista dos guardados, apagar tudo e **exportar** (copia para
  a área de transferência + ficheiro em `user://exports/`). Nada é
  enviado automaticamente.
- **Telemetria mínima transparente, só com consentimento**: desligada
  por padrão (save novo e migrado), consentimento forjado/não-booleano
  recusado, lista fechada de 11 eventos agregados (sessão, captura,
  batalha vencida, ginásio, evolução, feedback, erro de save, qualidade
  baixa automática, torre, online) só como contadores + dia do último
  registo — sem nome/e-mail/localização/texto/IDs/hora. Resumo legível
  na página de privacidade; desligar apaga os contadores na hora.
  Eventos ligados a `_stat_add`/sessão/erro de save/qualidade automática.
- **Privacidade/RGPD + termos do beta** legíveis no jogo
  (`docs/privacidade-beta-0.22.md`): rascunho honesto com campos
  `[a preencher]` para o Renan rever antes de publicar; não é
  aconselhamento jurídico.
- **Os meus dados**: inventário local legível, exportar dados (JSON sem
  URL/IDs de conta/token), exportar backup do save (texto com checksum),
  importar backup colado (checksum obrigatório, confirmação dupla com
  resumo, save atual fica nos backups), apagar feedback+telemetria
  mantendo progresso e apagar todos os dados locais (confirmação dupla).
  Com servidor online ligado: **exportar dados do servidor** e **apagar
  a conta do servidor** (palavra-passe + confirmação dupla) pela API.

## Backend RGPD (server/, versão 0.22.0)

- `GET /api/me/data-export` — portabilidade: utilizador, personagens
  (com save_state), Typemon, inventário, ledger da carteira, recompensas,
  notificações, mensagens próprias do chat e concessões VIP/Fundador.
  Sem `password_hash`, sem hashes de sessão/token, sem dados de pagamento.
- `POST /api/me/delete-account` — exige `confirm:"APAGAR"` + palavra-passe;
  bloqueia (409) com anúncios/leilões/trocas/PvP pendentes; anonimiza
  utilizador/e-mail/palavra-passe, apaga sessões/presença/chat/bloqueios/
  notificações e o `save_state`/nome dos personagens; registos de
  economia/auditoria ficam pseudonimizados (integridade), sem nome/e-mail.
  Login antigo deixa de funcionar e o e-mail fica livre para novo registo.
- Testes: `server/test/beta-privacy.test.js` (health 0.22, export sem
  segredos, 401 sem auth, confirmação/palavra-passe, sessão revogada,
  e-mail reutilizável).

## Crash-safety do save (v12 aditivo)

- **3 backups rotativos** `.bak/.bak2/.bak3` (só rodam com save válido),
  escrita em `.tmp` relida e verificada por checksum antes do rename,
  reposição do anterior se o rename falhar, recuperação
  principal→bak→bak2→bak3→legado com aviso no jogo quando recupera,
  relatório de integridade legível (válido/corrompido, versão, tamanho,
  data), export/import de save com checksum e apagar remove tudo.
- Save v11→v12 só adiciona o bloco `beta` desligado/vazio; contas
  Galático, menu uma-mão, leilão, VIP pré-lançamento, Typelog, ultimates,
  Supremos, online, package e assinatura preservados.

## Qualidade/performance/APK

- **Import de arte otimizado sem perder qualidade visível**: as 720 artes
  de espécies/animação e os 7 fundos de bioma passaram de lossless para
  **lossy qualidade 0,85** no import do Godot. Importado total:
  77.589.988 → 49.733.058 bytes (**−27,86 MB, −36%**). Amostra de 40
  artes re-encodadas a q85: PSNR médio 42,0 dB (mín. 38,6), erro médio
  absoluto 0,96/255 — indistinguível no telemóvel (foto 165 Typelog).
  Ícones/splash de branding continuam lossless; `manifest.json` da
  animação saiu do pacote (exclude nos presets Web/Android).
- **Poupança de bateria** (teto 30 fps, desligada por padrão; a qualidade
  automática não pune os 30 fps intencionais), **vibração opcional** nos
  marcos (captura/evolução/insígnia/erro/baú) e **alvos de toque maiores**
  no menu — acessibilidade/uma-mão sem mudar o jogo de quem já joga.
- **Diagnóstico beta**: versão/qualidade/FPS/orçamento/caches, auditoria
  do perfil (saldos/time/duplicados/consentimento), integridade do save
  e verificação rápida (catálogo 180, save v12, feedback, telemetria).
- Perfil headless: suite completa + capturas em xvfb 1560×720; 60 fps em
  aparelho real continua pendente do telemóvel do Renan (honesto).

## Preparação Play Store (só documentos/assets locais)

`docs/play-store-0.22/`: ficha PT (título/descrições), classificação
etária (questionário respondido em rascunho), segurança de dados
(data safety) em rascunho, checklist completa, ícone 512, feature
graphic 1024×500 original e 8 screenshots landscape. **Sem** conta de
programador, sem keystore de release, sem AAB de loja e sem publicar —
isso é decisão/login do Renan (Fase 10).

## Limites honestos

- Beta fechado "pronto" = ferramentas no jogo/servidor + documentos;
  convidar testadores, hospedar o backend e distribuir o APK é do Renan.
- Privacidade/classificação/data-safety são rascunhos para rever
  (campos `[a preencher]`), não parecer jurídico nem submissão à loja.
- Telemetria nunca sai do aparelho sozinha: só via exportação do jogador.
- Playtest em aparelho real (FPS/bateria/vibração) continua pendente.
