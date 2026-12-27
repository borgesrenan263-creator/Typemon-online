// Página oficial do Typemon Online (0.35.0): liga botões só ao que
// estiver configurado em config.js; estado do servidor via /api/status
// com fallback /health (servidor antigo) e retry de cold start.
// Sem rastreio, sem cookies, sem segredos.
(function () {
  "use strict";
  var cfg = window.TYPEMON_CONFIG || {};
  var CLIENT_VERSION = "0.35.0";

  function wire(id, url, disabledText) {
    var el = document.getElementById(id);
    if (!el) return;
    if (url) {
      el.href = url;
      el.removeAttribute("aria-disabled");
    } else {
      el.href = "#estado";
      el.setAttribute("aria-disabled", "true");
      if (disabledText) el.textContent = disabledText;
    }
  }

  wire("btn-jogar", cfg.gameUrl, "▶ Jogar no navegador (em breve)");
  wire("btn-apk", cfg.apkUrl, "⬇ APK Android (em breve)");
  var voteUrl = cfg.topidleGameId
    ? "https://topidle.com/jogo/" + encodeURIComponent(cfg.topidleGameId)
    : "";
  wire("btn-votar", voteUrl, "🗳 Votar no TopIdle (aguarda cadastro)");

  var statusEl = document.getElementById("server-status");
  var statusText = document.getElementById("server-status-text");
  if (!cfg.apiUrl) {
    if (statusText) {
      statusText.textContent =
        "Servidor Galático: backend pronto, endereço público por ligar no deploy.";
    }
    return;
  }
  var base = cfg.apiUrl.replace(/\/$/, "");

  function newer(a, b) { // a > b em semver simples
    var pa = String(a || "0").split("."), pb = String(b || "0").split(".");
    for (var i = 0; i < 3; i++) {
      var d = (parseInt(pa[i], 10) || 0) - (parseInt(pb[i], 10) || 0);
      if (d) return d > 0;
    }
    return false;
  }

  function show(data, legacy) {
    if (!statusText || !data || !data.version) return false;
    if (data.maintenance) {
      statusText.textContent =
        "Servidor Galático (v" + data.version + ") em manutenção — o modo local continua disponível.";
      return true;
    }
    if (statusEl) statusEl.classList.add("online");
    if (legacy || newer(CLIENT_VERSION, data.version)) {
      // Servidor live atrás do cliente: dizer a versão real, sem fingir
      // captura oficial/estado novo que o pacote antigo não tem.
      statusText.textContent = newer("0.24.0", data.version)
        ? "Servidor Galático no ar (v" + data.version + ", a atualizar para a v" +
          CLIENT_VERSION + " no Render) • contas e presença da versão atual; " +
          "captura oficial nova liga após o redeploy."
        : "Servidor Galático no ar (v" + data.version + ") • captura oficial, " +
          "presença, chat, PvP, trocas e Market ligados • atualização v" +
          CLIENT_VERSION + " a caminho no Render.";
    } else {
      statusText.textContent =
        "Servidor Galático no ar (v" + data.version + ") • " +
        (data.online || 0) + " jogador(es) online • captura oficial, " +
        "presença, chat moderado, PvP, trocas e Market ligados.";
    }
    // 0.30.0: TopIdle/Rota Viva/mundo habitado honestos a partir do
    // status (sem URL inventada; corrige o `extra` indefinido da 0.28).
    if (statusText && data.topidle) {
      statusText.textContent += data.topidle.configured
        ? " Voto TopIdle com recompensa virtual ligado."
        : " TopIdle pronto a cadastrar — votar será bónus virtual.";
    }
    if (statusText && data.live_content && data.live_content.route_name) {
      statusText.textContent += " 🧭 Rota Viva desta semana: " +
        data.live_content.route_name + " em " +
        data.live_content.biome_name + " (sem FOMO).";
    }
    if (statusText && data.public_beta && data.public_beta.journey) {
      statusText.textContent += " ✦ 1.0-beta: jornada de estreia de " +
        "8 marcos, tutorial pulável e auditoria de acessibilidade.";
    }
    if (statusText && data.community && data.community.event_name) {
      statusText.textContent += " 🎉 Comunidade viva: " +
        data.community.event_name + " — objetivo global " +
        (data.community.total || 0) + "/" + (data.community.goal || 0) +
        " " + (data.community.unit || "") + " (" +
        (data.community.contributors || 0) +
        " treinador(es) reais, sem FOMO).";
    }
    if (statusText && data.online_community && data.online_community.clans) {
      statusText.textContent += " ◆ Clã online real + ranked seguro " +
        "(leaderboard só com opt-in, sem Prismas em jogo, sem jogadores fictícios).";
    }
    if (statusText && data.gm && data.gm.panel) {
      statusText.textContent += " 🎫 Suporte GM: painel seguro, tickets " +
        "e anúncios in-game (Prismas virtuais, dinheiro real desligado).";
    }
    if (statusText && data.ledger_rewards &&
        data.ledger_rewards.login_calendar_days) {
      statusText.textContent += " 🎁 Recompensas: login 30 dias " +
        "(dia 30: Lendário S + 10 Prismas = VIP 7 dias), presença " +
        "ativa anti-AFK e voto com Catchboll; ledger Prisma em " +
        "dupla entrada (dinheiro real desligado).";
    }
    if (statusText && data.payments_design &&
        data.payments_design.payments_disabled) {
      statusText.textContent += " 🔒 Loja R$ em breve: catálogo BRL " +
        "(VIP R$ 10/7d, R$ 30/30d, Fundador R$ 100) com pagamentos " +
        "desativados — desenho sandbox/mock, nenhum botão cobra.";
    }
    if (statusText && data.announcements && data.announcements.length) {
      statusText.textContent += " 📣 Anúncio da equipa: " +
        data.announcements[0].title + ".";
    }
    if (statusText && data.world_presence && data.world_presence.positions) {
      statusText.textContent += " 👥 Mundo habitado: treinadores reais " +
        "aparecem no mapa (posição consentida, sem jogadores fictícios).";
    }
    return true;
  }

  function getJson(path) {
    return fetch(base + path).then(function (r) {
      return r.json().then(function (data) {
        if (!r.ok) throw new Error(path + " " + r.status);
        return data;
      });
    });
  }

  var attempt = 0;
  function check() {
    attempt += 1;
    if (statusText && attempt > 1) {
      statusText.textContent =
        "Servidor Galático a acordar (plano grátis dorme; pode demorar ~1 min) — tentativa " +
        attempt + "…";
    }
    getJson("/api/status")
      .then(function (data) { if (!show(data, false)) throw new Error("status vazio"); })
      .catch(function () {
        // Pacote antigo sem /api/status: /health diz a versão real.
        return getJson("/health").then(function (data) {
          if (!show(data, true)) throw new Error("health vazio");
        });
      })
      .catch(function () {
        if (attempt < 4) {
          setTimeout(check, attempt * 8000); // cold start: 8s/16s/24s
        } else if (statusText) {
          statusText.textContent =
            "Servidor Galático indisponível agora — o modo local continua; tenta de novo daqui a pouco.";
        }
      });
  }
  check();
})();
