// Página oficial do Typemon Online (0.25.0): liga botões só ao que
// estiver configurado em config.js; estado do servidor via /api/status.
// Sem rastreio, sem cookies, sem segredos.
(function () {
  "use strict";
  var cfg = window.TYPEMON_CONFIG || {};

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
  fetch(cfg.apiUrl.replace(/\/$/, "") + "/api/status")
    .then(function (r) { return r.json(); })
    .then(function (data) {
      if (!statusText) return;
      if (data.maintenance) {
        statusText.textContent = "Servidor Galático em manutenção — o modo local continua disponível.";
      } else {
        statusEl.classList.add("online");
        statusText.textContent =
          "Servidor Galático no ar (v" + data.version + ") • " +
          data.online + " jogador(es) online • captura oficial ligada.";
      }
    })
    .catch(function () {
      if (statusText) {
        statusText.textContent =
          "Servidor Galático a acordar ou indisponível agora — tenta de novo daqui a pouco.";
      }
    });
})();
