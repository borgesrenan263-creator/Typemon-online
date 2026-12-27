'use strict';

/**
 * Painel GM / Concierge 0.35.0 — página web servida pelo backend em
 * GET /admin (shell sem dados) + /admin/app.js + /admin/styles.css.
 *
 * Segurança: nenhum dado nem segredo no shell; tudo exige login admin
 * (utilizador+senha RBAC ou ADMIN_TOKEN bootstrap) e a sessão admin
 * (token opaco, 8h) fica só em sessionStorage do browser do GM.
 * Dinheiro real DESLIGADO: o painel mostra payments_enabled=false e
 * não tem nenhum botão de cobrança/Pix/checkout.
 */

const HTML = `<!DOCTYPE html>
<html lang="pt">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Typemon Online — Painel GM / Concierge</title>
<link rel="stylesheet" href="/admin/styles.css">
</head>
<body>
<header class="topbar">
  <div>
    <h1>◆ Typemon Online — Painel GM</h1>
    <p class="sub">Concierge do Galático · moeda virtual apenas ·
      <strong>pagamentos reais desligados</strong></p>
  </div>
  <div id="session-box" class="session-box" hidden>
    <span id="session-label"></span>
    <button id="logout-btn" type="button">Sair</button>
  </div>
</header>

<main>
  <section id="login-card" class="card" aria-labelledby="login-title">
    <h2 id="login-title">Entrar como GM</h2>
    <p>Usa a tua conta admin (papel owner/gm/moderador/suporte/leitura).
       O token bootstrap do servidor também entra como owner — nunca o
       partilhes nem o ponhas no cliente do jogo.</p>
    <form id="login-form">
      <label>Utilizador admin
        <input id="login-username" autocomplete="username" maxlength="32">
      </label>
      <label>Senha admin
        <input id="login-password" type="password" autocomplete="current-password">
      </label>
      <button type="submit" class="primary">Entrar</button>
    </form>
    <details>
      <summary>Entrar com token bootstrap (owner)</summary>
      <form id="bootstrap-form">
        <label>ADMIN_TOKEN do servidor
          <input id="bootstrap-token" type="password" autocomplete="off">
        </label>
        <button type="submit">Entrar como owner</button>
      </form>
    </details>
    <p id="login-error" class="error" role="alert"></p>
  </section>

  <div id="panel" hidden>
    <nav class="tabs" aria-label="Secções do painel">
      <button data-tab="dashboard" class="tab active" type="button">Dashboard</button>
      <button data-tab="players" class="tab" type="button">Jogadores</button>
      <button data-tab="tickets" class="tab" type="button">Tickets</button>
      <button data-tab="announcements" class="tab" type="button">Anúncios</button>
      <button data-tab="listings" class="tab" type="button">Leilão/Market</button>
      <button data-tab="supremes" class="tab" type="button">Supremos</button>
      <button data-tab="ledger" class="tab" type="button">Ledger/Recompensas</button>
      <button data-tab="payments" class="tab" type="button">Pagamentos (mock)</button>
      <button data-tab="audit" class="tab" type="button">Auditoria</button>
      <button data-tab="admins" class="tab" type="button">Admins</button>
    </nav>
    <p id="panel-error" class="error" role="alert"></p>
    <p id="panel-ok" class="ok" role="status"></p>

    <section id="tab-dashboard" class="tabpage">
      <div class="row"><h2>Dashboard</h2>
        <button id="refresh-dashboard" type="button">Atualizar</button></div>
      <div id="dashboard-cards" class="cards"></div>
      <h3>Alertas anti-fraude (só leitura — nunca punem sozinhos)</h3>
      <ul id="dashboard-alerts" class="list"></ul>
      <h3>Online agora (presença real, TTL 90s)</h3>
      <ul id="dashboard-online" class="list"></ul>
      <h3>Flags abertas / denúncias de chat</h3>
      <ul id="dashboard-flags" class="list"></ul>
    </section>

    <section id="tab-players" class="tabpage" hidden>
      <h2>Jogadores</h2>
      <form id="player-search-form" class="row">
        <label class="grow">Buscar por nome, e-mail, id ou personagem
          <input id="player-search" maxlength="80" placeholder="ex.: renan">
        </label>
        <button type="submit" class="primary">Buscar</button>
      </form>
      <ul id="player-results" class="list"></ul>
      <div id="player-detail"></div>
    </section>

    <section id="tab-tickets" class="tabpage" hidden>
      <div class="row"><h2>Tickets de suporte</h2>
        <label>Estado
          <select id="ticket-status">
            <option value="open">Abertos</option>
            <option value="answered">Respondidos</option>
            <option value="closed">Fechados</option>
            <option value="all">Todos</option>
          </select></label>
        <button id="refresh-tickets" type="button">Atualizar</button></div>
      <ul id="ticket-results" class="list"></ul>
      <div id="ticket-detail"></div>
    </section>

    <section id="tab-announcements" class="tabpage" hidden>
      <h2>Anúncios in-game</h2>
      <form id="announcement-form" class="card">
        <label>Título <input id="ann-title" maxlength="80" required></label>
        <label>Texto <textarea id="ann-body" maxlength="280" required></textarea></label>
        <label>Começa <input id="ann-starts" type="datetime-local"></label>
        <label>Termina <input id="ann-ends" type="datetime-local"></label>
        <button type="submit" class="primary">Criar anúncio</button>
        <p class="hint">Sem links. O cliente mostra o anúncio ativo na
          página de suporte/anúncios e no estado do servidor.</p>
      </form>
      <ul id="announcement-results" class="list"></ul>
    </section>

    <section id="tab-listings" class="tabpage" hidden>
      <div class="row"><h2>Leilão / Market</h2>
        <button id="refresh-listings" type="button">Atualizar</button></div>
      <p class="hint">Cancelar devolve o escrow (lance) e o ativo ao
        vendedor, sem duplicar Prismas/itens. Exige motivo + confirmação.</p>
      <ul id="listing-results" class="list"></ul>
    </section>

    <section id="tab-supremes" class="tabpage" hidden>
      <div class="row"><h2>Supremos (registo/serial/dono)</h2>
        <button id="refresh-supremes" type="button">Atualizar</button></div>
      <p class="hint">Revogar/transferir exige papel owner/gm, motivo e
        confirmação. Revogar não cria exemplar novo nem liberta supply.</p>
      <ul id="supreme-results" class="list"></ul>
    </section>

    <section id="tab-ledger" class="tabpage" hidden>
      <div class="row"><h2>Ledger Prisma + recompensas (0.34.0)</h2>
        <button id="refresh-ledger" type="button">Atualizar</button>
        <button id="reconcile-ledger" type="button">Reconciliar (owner/gm)</button>
        <button id="export-ledger-csv" type="button">Exportar CSV (BRL)</button>
        <button id="export-ledger-json" type="button">Exportar JSON (BRL)</button></div>
      <p class="hint">Dupla entrada em moeda VIRTUAL: emissão,
        recompensas, escrow, tesouraria (taxas 5% + VIP por Prismas)
        e queima. Referência contabilística 1 Prisma = R$ 1,00;
        nenhum dinheiro real entra ou sai (payments_disabled).
        Calendário de login 30 dias (dia 30: Lendário S + 10
        Prismas = VIP 7 dias), presença ativa anti-AFK e voto com
        Catchboll são reclamados no jogo e auditáveis abaixo.</p>
      <div id="ledger-cards" class="cards"></div>
      <h3>Contas do sistema</h3>
      <ul id="ledger-accounts" class="list"></ul>
      <h3>Divergências de reconciliação</h3>
      <ul id="ledger-divergences" class="list"></ul>
      <h3>Transações recentes</h3>
      <ul id="ledger-tx" class="list mono"></ul>
      <h3>Reclamações de recompensa recentes (login/presença/voto)</h3>
      <ul id="ledger-claims" class="list"></ul>
      <h3>Reembolsos/chargeback (workflow virtual/mock)</h3>
      <p class="hint">Aprovar só lança Prismas virtuais no ledger;
        nenhum reembolso real é pago. Exige owner/gm, motivo e
        confirmação.</p>
      <ul id="ledger-refunds" class="list"></ul>
    </section>

    <section id="tab-payments" class="tabpage" hidden>
      <div class="row"><h2>Pagamentos desenhados — sandbox/mock (0.35.0)</h2>
        <button id="refresh-payments" type="button">Atualizar</button>
        <button id="export-payments-csv" type="button">Exportar CSV (BRL mock)</button>
        <button id="export-payments-json" type="button">Exportar JSON (BRL mock)</button></div>
      <p class="hint">Dinheiro real <strong>DESLIGADO</strong>
        (payments_disabled): catálogo BRL em breve (Prismas, VIP
        R$ 10/7d e R$ 30/30d, Fundador R$ 100), ordens mock com
        estados criada/pendente/paga/expirada/cancelada/
        reembolsada/chargeback, crédito só após webhook assinado
        local ligado ao ledger. Sandbox só corre fora de
        produção; nenhum botão cobra dinheiro real. Papéis:
        leitura owner/gm/leitura, gerir só owner/gm, tudo auditado.</p>
      <div id="payments-cards" class="cards"></div>
      <h3>Alertas</h3>
      <ul id="payments-alerts" class="list"></ul>
      <h3>Ordens mock recentes</h3>
      <ul id="payments-orders" class="list"></ul>
      <h3>Reversões mock (reembolso/chargeback)</h3>
      <ul id="payments-reversals" class="list"></ul>
      <h3>Reconciliação provedor ↔ ordens/ledger (ficheiro mock)</h3>
      <p class="hint">Cola linhas JSON do ficheiro de liquidação
        mock rotulado: [{"provider_ref":"mock_...","amount_cents":1000,"status":"paid"}].
        Divergências são nomeadas; a ação fica auditada.</p>
      <label>Linhas do provedor (JSON)
        <textarea id="payments-provider-rows" rows="4">[]</textarea></label>
      <div class="actions">
        <button id="reconcile-payments" type="button">Reconciliar (mock)</button>
        <button id="daily-close-payments" type="button">Fecho diário (mock, owner/gm)</button>
      </div>
      <ul id="payments-reconciliation" class="list"></ul>
      <h3>Fechos diários mock</h3>
      <ul id="payments-closes" class="list"></ul>
      <h3>Checklist de ativação (Renan — nenhum passo feito)</h3>
      <ul id="payments-checklist" class="list"></ul>
      <h3>Termos desenhados (compra/reembolso/privacidade/idade)</h3>
      <ul id="payments-terms" class="list"></ul>
    </section>

    <section id="tab-audit" class="tabpage" hidden>
      <div class="row"><h2>Auditoria GM (append-only, hash-chain)</h2>
        <button id="verify-audit" type="button">Verificar cadeia</button>
        <button id="refresh-audit" type="button">Atualizar</button></div>
      <p id="audit-verify-result" class="hint"></p>
      <ul id="audit-results" class="list mono"></ul>
    </section>

    <section id="tab-admins" class="tabpage" hidden>
      <h2>Utilizadores admin (só owner)</h2>
      <form id="admin-create-form" class="card">
        <label>Utilizador <input id="admin-username" maxlength="32" required></label>
        <label>Senha (mín. 12) <input id="admin-password" type="password" required></label>
        <label>Papel
          <select id="admin-role">
            <option value="gm">GM</option>
            <option value="moderador">Moderador</option>
            <option value="suporte">Suporte</option>
            <option value="leitura">Leitura</option>
            <option value="owner">Owner</option>
          </select></label>
        <button type="submit" class="primary">Criar admin</button>
      </form>
      <ul id="admin-results" class="list"></ul>
    </section>
  </div>
</main>
<footer><p>Typemon Online 0.35.0 · Painel GM · Moeda oficial: Real brasileiro (R$/BRL) — VIP R$ 10/7d · R$ 30/30d · Fundador R$ 100 (só referência). Prismas são virtuais;
  dinheiro real só com regularização fiscal em Portugal, provedor
  oficial, termos e decisão expressa do Renan (checklist 0.35).</p></footer>
<script src="/admin/app.js"></script>
</body>
</html>`;

const CSS = `:root{color-scheme:dark;--bg:#0d1220;--card:#171f33;--line:#2b3a5c;
--text:#eef2ff;--muted:#a9b6d8;--accent:#57d9c5;--warn:#ffb454;--err:#ff7a7a}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,Segoe UI,Roboto,sans-serif;
background:var(--bg);color:var(--text);line-height:1.45}
.topbar{display:flex;justify-content:space-between;gap:1rem;align-items:start;
padding:1rem 1.25rem;border-bottom:1px solid var(--line);flex-wrap:wrap}
h1{font-size:1.35rem;margin:0}.sub{color:var(--muted);margin:.25rem 0 0}
main{max-width:1100px;margin:0 auto;padding:1rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;
padding:1rem;margin:1rem 0}label{display:block;margin:.6rem 0;color:var(--muted)}
input,select,textarea{width:100%;padding:.6rem;border-radius:10px;margin-top:.25rem;
border:1px solid var(--line);background:#0b1020;color:var(--text);font:inherit}
button{padding:.55rem 1rem;border-radius:10px;border:1px solid var(--line);
background:#22304f;color:var(--text);font:inherit;cursor:pointer;min-height:44px}
button.primary{background:var(--accent);color:#06251f;font-weight:700;border:0}
button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{
outline:3px solid var(--warn);outline-offset:2px}
.tabs{display:flex;gap:.4rem;flex-wrap:wrap;margin:1rem 0}
.tab.active{background:var(--accent);color:#06251f;font-weight:700}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.7rem}
.stat{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:.8rem}
.stat b{font-size:1.5rem;display:block}.stat span{color:var(--muted)}
.list{list-style:none;padding:0}.list li{background:var(--card);
border:1px solid var(--line);border-radius:12px;padding:.7rem .9rem;margin:.5rem 0}
.row{display:flex;gap:.7rem;align-items:end;flex-wrap:wrap}.grow{flex:1}
.error{color:var(--err);min-height:1.2em}.ok{color:var(--accent);min-height:1.2em}
.hint{color:var(--muted)}.mono{font-family:ui-monospace,monospace;font-size:.85rem;
word-break:break-all}footer{color:var(--muted);padding:1rem;text-align:center}
.badge{display:inline-block;border:1px solid var(--line);border-radius:999px;
padding:.05rem .55rem;margin-left:.4rem;color:var(--muted);font-size:.85rem}
.actions{display:flex;gap:.4rem;flex-wrap:wrap;margin-top:.5rem}
@media (max-width:640px){.topbar{padding:.8rem}main{padding:.7rem}}`;

const JS = `'use strict';
var token = sessionStorage.getItem('typemon_gm_token') || '';
var me = null;
function el(id){return document.getElementById(id);}
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){
  return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function showError(msg){el('panel-error').textContent=msg||'';}
function showOk(msg){el('panel-ok').textContent=msg||'';}
async function api(path, options){
  options=options||{};
  var res=await fetch(path,{method:options.method||'GET',
    headers:Object.assign({'Content-Type':'application/json',
      'Authorization':'Bearer '+token},options.headers||{}),
    body:options.body?JSON.stringify(options.body):undefined});
  var data={}; try{data=await res.json();}catch(e){}
  if(!res.ok){var err=(data.error&&data.error.message)||('Erro '+res.status);
    throw new Error(err);}
  return data;
}
function reasonAndConfirm(action){
  var reason=prompt(action+' — motivo (obrigatório, fica na auditoria):');
  if(!reason||!reason.trim())return null;
  if(!confirm(action+'\\nMotivo: '+reason+'\\nConfirmar?'))return null;
  return reason.trim();
}
async function loadMe(){
  if(!token)return false;
  try{var data=await api('/api/admin/auth/me');me=data.admin;
    el('login-card').hidden=true;el('panel').hidden=false;
    el('session-box').hidden=false;
    el('session-label').textContent=me.username+' · '+me.role;
    await loadDashboard();return true;
  }catch(e){token='';sessionStorage.removeItem('typemon_gm_token');return false;}
}
async function login(body){
  var res=await fetch('/api/admin/auth/login',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  var data={};try{data=await res.json();}catch(e){}
  if(!res.ok)throw new Error((data.error&&data.error.message)||'Login recusado.');
  token=data.token;sessionStorage.setItem('typemon_gm_token',token);
  await loadMe();
}
el('login-form').addEventListener('submit',async function(ev){
  ev.preventDefault();el('login-error').textContent='';
  try{await login({username:el('login-username').value.trim(),
    password:el('login-password').value});}
  catch(e){el('login-error').textContent=e.message;}
});
el('bootstrap-form').addEventListener('submit',async function(ev){
  ev.preventDefault();el('login-error').textContent='';
  try{await login({admin_token:el('bootstrap-token').value});}
  catch(e){el('login-error').textContent=e.message;}
});
el('logout-btn').addEventListener('click',async function(){
  try{await api('/api/admin/auth/logout',{method:'POST',body:{}});}catch(e){}
  token='';me=null;sessionStorage.removeItem('typemon_gm_token');
  el('panel').hidden=true;el('session-box').hidden=true;el('login-card').hidden=false;
});
document.querySelectorAll('.tab').forEach(function(btn){
  btn.addEventListener('click',function(){
    document.querySelectorAll('.tab').forEach(function(b){b.classList.remove('active');});
    btn.classList.add('active');
    document.querySelectorAll('.tabpage').forEach(function(p){p.hidden=true;});
    el('tab-'+btn.dataset.tab).hidden=false;showError('');showOk('');
    var loaders={dashboard:loadDashboard,tickets:loadTickets,
      announcements:loadAnnouncements,listings:loadListings,
      supremes:loadSupremes,audit:loadAudit,admins:loadAdmins,ledger:loadLedger,payments:loadPayments};
    if(loaders[btn.dataset.tab])loaders[btn.dataset.tab]().catch(function(e){showError(e.message);});
  });
});
function stat(label,value){return '<div class="stat"><b>'+esc(value)+'</b><span>'+esc(label)+'</span></div>';}
async function loadDashboard(){
  var d=await api('/api/admin/gm/dashboard');var m=d.metrics;
  el('dashboard-cards').innerHTML=
    stat('Contas',m.accounts)+stat('Personagens',m.characters)+
    stat('Online agora',m.online)+stat('Capturas oficiais',m.captures_official)+
    stat('Prismas (saldos)',m.prismas_total)+stat('Moedas (saldos)',m.moedas_total)+
    stat('Escrow leilão',m.auction_escrow)+stat('Clãs',m.clans)+
    stat('Tickets abertos',m.tickets_open)+stat('Flags abertas',m.flags_open)+
    stat('Leilões ativos',m.auctions_active)+stat('Market ativo',m.market_active)+
    stat('Supremos reclamados',m.supremes_claimed)+stat('VIP ativos',m.vip_active)+
    stat('Fundadores',m.founders)+stat('Pagamentos reais',d.payments_enabled?'LIGADOS':'desligados')+
    stat('Moeda oficial','R$ (BRL)');
  el('dashboard-alerts').innerHTML=d.alerts.length?d.alerts.map(function(a){
    return '<li>⚠ '+esc(a.message)+'</li>';}).join(''):'<li>Sem alertas. ✓</li>';
  el('dashboard-online').innerHTML=d.online_players.length?d.online_players.map(function(p){
    return '<li>● '+esc(p.character_name)+' (@'+esc(p.username)+') — '+esc(p.location)+'</li>';}).join('')
    :'<li>Ninguém online agora (sem jogadores inventados).</li>';
  var flags=(d.open_flags||[]).map(function(f){
    return '<li>Flag '+esc(f.severity)+' · '+esc(f.flag_type)+' · conta '+esc(f.user_id)+
      ' <button data-resolve-flag="'+esc(f.id)+'">Resolver</button></li>';});
  var reports=(d.open_chat_reports||[]).map(function(r){
    return '<li>Denúncia chat: “'+esc(r.message_body)+'”</li>';});
  el('dashboard-flags').innerHTML=(flags.concat(reports).join(''))||'<li>Nada por rever. ✓</li>';
  document.querySelectorAll('[data-resolve-flag]').forEach(function(b){
    b.addEventListener('click',async function(){
      var reason=reasonAndConfirm('Resolver flag');if(!reason)return;
      try{await api('/api/admin/gm/flags/'+b.dataset.resolveFlag+'/resolve',
        {method:'POST',body:{reason:reason,confirm:true}});
        showOk('Flag resolvida.');await loadDashboard();}
      catch(e){showError(e.message);}
    });
  });
}
el('refresh-dashboard').addEventListener('click',function(){
  loadDashboard().catch(function(e){showError(e.message);});});
el('player-search-form').addEventListener('submit',async function(ev){
  ev.preventDefault();showError('');
  try{var d=await api('/api/admin/gm/players?search='+
      encodeURIComponent(el('player-search').value.trim()));
    el('player-results').innerHTML=d.players.length?d.players.map(function(p){
      return '<li><strong>'+esc(p.username)+'</strong> · '+esc(p.email)+
        (p.banned?'<span class="badge">banido</span>':'')+
        (p.muted?'<span class="badge">mute</span>':'')+
        (p.online?'<span class="badge">online</span>':'')+
        '<br>Personagens: '+esc(p.characters.map(function(c){return c.name;}).join(', ')||'—')+
        '<div class="actions"><button data-player="'+esc(p.id)+'">Detalhe</button></div></li>';
    }).join(''):'<li>Sem resultados (nenhum jogador inventado).</li>';
    document.querySelectorAll('[data-player]').forEach(function(b){
      b.addEventListener('click',function(){loadPlayer(b.dataset.player);});});
  }catch(e){showError(e.message);}
});
async function loadPlayer(userId){
  try{var d=await api('/api/admin/gm/players/'+encodeURIComponent(userId));
    var p=d.player;
    var chars=p.characters.map(function(c){
      return '<li>'+esc(c.name)+' · '+esc(c.prismas)+' Prismas · '+esc(c.moedas)+
        ' moedas · '+esc(c.typemons)+' Typemon'+(c.clan_name?' · clã '+esc(c.clan_name):'')+
        '<div class="actions"><button data-reward="'+esc(c.id)+'">Recompensa GM</button></div></li>';
    }).join('');
    el('player-detail').innerHTML='<div class="card"><h3>'+esc(p.user.username)+
      ' ('+esc(p.user.email)+')</h3><p>Estado: '+esc(p.user.status)+
      ' · VIP: '+esc(p.entitlements.vip.status)+' · Fundador: '+
      esc(p.entitlements.founder.status)+'</p><ul class="list">'+chars+'</ul>'+
      '<div class="actions">'+
      '<button data-mod="ban">Banir</button><button data-mod="unban">Desbanir</button>'+
      '<button data-mod="mute">Mute chat</button><button data-mod="unmute">Desmutar</button>'+
      '<button data-ent="vip_30">Conceder VIP 30 (admin interno)</button>'+
      '<button data-ent-revoke="vip">Revogar VIP</button>'+
      '<button data-ent="founder_pack">Conceder Fundador (admin interno — sem teste público)</button>'+
      '<button data-ent-revoke="founder">Revogar Fundador</button></div>'+
      '<h4>Histórico (moderação/auditoria)</h4><ul class="list mono">'+
      (p.history.map(function(h){return '<li>#'+esc(h.seq)+' '+esc(h.action)+
        ' por '+esc(h.actor_name)+' ('+esc(h.actor_role)+') — '+esc(h.reason)+'</li>';}).join('')
        ||'<li>Sem ações GM registadas.</li>')+'</ul></div>';
    document.querySelectorAll('[data-mod]').forEach(function(b){
      b.addEventListener('click',async function(){
        var action=b.dataset.mod;var reason=reasonAndConfirm(action);if(!reason)return;
        var body={reason:reason,confirm:true};
        if(action==='ban'){var days=prompt('Duração em dias (vazio = permanente):');
          if(days)body.duration_days=Number(days);}
        if(action==='mute'){body.hours=Number(prompt('Horas de mute:','24'))||24;}
        try{await api('/api/admin/gm/players/'+userId+'/'+action,{method:'POST',body:body});
          showOk(action+' aplicado.');await loadPlayer(userId);}
        catch(e){showError(e.message);}
      });});
    document.querySelectorAll('[data-reward]').forEach(function(b){
      b.addEventListener('click',async function(){
        var kind=prompt('Recompensa: prismas, moedas ou item','prismas');if(!kind)return;
        var body={character_id:b.dataset.reward,confirm:true,
          idempotency_key:'gm-panel-'+Date.now()+'-'+Math.random().toString(36).slice(2,10)};
        if(kind==='item'){body.item_id=prompt('item_id:');body.quantity=Number(prompt('Quantidade:','1'));}
        else{body.currency=kind;body.amount=Number(prompt('Quantidade:','100'));}
        var reason=reasonAndConfirm('Recompensa GM');if(!reason)return;body.reason=reason;
        try{var r=await api('/api/admin/gm/rewards',{method:'POST',body:body});
          showOk(r.duplicate?'Já tinha sido entregue (idempotente).':'Recompensa entregue.');
          await loadPlayer(userId);}
        catch(e){showError(e.message);}
      });});
    document.querySelectorAll('[data-ent]').forEach(function(b){
      b.addEventListener('click',async function(){
        var reason=reasonAndConfirm('Conceder '+b.dataset.ent+' (admin interno; VIP teste público é 1 dia/1x, Fundador sem grátis)');if(!reason)return;
        try{await api('/api/admin/entitlements/grant',{method:'POST',body:{
          user_id:userId,product_id:b.dataset.ent,source:'admin',reason:reason,
          idempotency_key:'gm-panel-ent-'+Date.now()+'-'+Math.random().toString(36).slice(2,10)}});
          showOk('Entitlement concedido (sem pagamento).');await loadPlayer(userId);}
        catch(e){showError(e.message);}
      });});
    document.querySelectorAll('[data-ent-revoke]').forEach(function(b){
      b.addEventListener('click',async function(){
        var reason=reasonAndConfirm('Revogar '+b.dataset.entRevoke);if(!reason)return;
        try{await api('/api/admin/gm/entitlements/revoke',{method:'POST',body:{
          user_id:userId,kind:b.dataset.entRevoke,reason:reason,confirm:true}});
          showOk('Entitlement revogado.');await loadPlayer(userId);}
        catch(e){showError(e.message);}
      });});
  }catch(e){showError(e.message);}
}
async function loadTickets(){
  var status=el('ticket-status').value;
  var d=await api('/api/admin/gm/tickets?status='+encodeURIComponent(status));
  el('ticket-results').innerHTML=d.tickets.length?d.tickets.map(function(t){
    return '<li><strong>'+esc(t.subject)+'</strong> <span class="badge">'+esc(t.category)+
      '</span><span class="badge">'+esc(t.status)+'</span><br>@'+esc(t.username)+
      ' · '+esc(t.created_at)+'<div class="actions"><button data-ticket="'+
      esc(t.id)+'">Abrir</button></div></li>';}).join('')
    :'<li>Sem tickets neste estado. ✓</li>';
  document.querySelectorAll('[data-ticket]').forEach(function(b){
    b.addEventListener('click',function(){loadTicket(b.dataset.ticket);});});
}
async function loadTicket(id){
  try{var d=await api('/api/admin/gm/tickets/'+encodeURIComponent(id));var t=d.ticket;
    el('ticket-detail').innerHTML='<div class="card"><h3>'+esc(t.subject)+'</h3>'+
      '<p>@'+esc(t.username)+' · '+esc(t.category)+' · '+esc(t.status)+'</p>'+
      '<ul class="list">'+t.messages.map(function(m){
        return '<li><strong>'+(m.author_type==='admin'?'GM ':'Jogador ')+
          esc(m.author_name)+':</strong> '+esc(m.body)+'</li>';}).join('')+'</ul>'+
      '<label>Resposta<textarea id="ticket-reply" maxlength="1000"></textarea></label>'+
      '<div class="actions"><button id="ticket-send" class="primary">Responder</button>'+
      '<button id="ticket-close">Fechar ticket</button></div></div>';
    el('ticket-send').addEventListener('click',async function(){
      try{await api('/api/admin/gm/tickets/'+id+'/reply',{method:'POST',
        body:{body:el('ticket-reply').value}});showOk('Resposta enviada ao jogador.');
        await loadTicket(id);await loadTickets();}
      catch(e){showError(e.message);}});
    el('ticket-close').addEventListener('click',async function(){
      var reason=reasonAndConfirm('Fechar ticket');if(!reason)return;
      try{await api('/api/admin/gm/tickets/'+id+'/close',{method:'POST',
        body:{reason:reason,confirm:true}});showOk('Ticket fechado.');
        await loadTicket(id);await loadTickets();}
      catch(e){showError(e.message);}});
  }catch(e){showError(e.message);}
}
el('refresh-tickets').addEventListener('click',function(){
  loadTickets().catch(function(e){showError(e.message);});});
el('ticket-status').addEventListener('change',function(){
  loadTickets().catch(function(e){showError(e.message);});});
async function loadAnnouncements(){
  var d=await api('/api/admin/gm/announcements');
  el('announcement-results').innerHTML=d.announcements.length?d.announcements.map(function(a){
    return '<li><strong>'+esc(a.title)+'</strong> '+(a.active_now?
      '<span class="badge">ativo agora</span>':'<span class="badge">inativo</span>')+
      '<br>'+esc(a.body)+'<br><span class="hint">'+esc(a.starts_at)+' → '+esc(a.ends_at)+
      '</span><div class="actions"><button data-ann-toggle="'+esc(a.id)+
      '" data-enabled="'+(a.enabled?'0':'1')+'">'+(a.enabled?'Desligar':'Ligar')+
      '</button></div></li>';}).join(''):'<li>Sem anúncios criados.</li>';
  document.querySelectorAll('[data-ann-toggle]').forEach(function(b){
    b.addEventListener('click',async function(){
      var reason=reasonAndConfirm('Alterar anúncio');if(!reason)return;
      try{await api('/api/admin/gm/announcements/'+b.dataset.annToggle+'/toggle',
        {method:'POST',body:{enabled:b.dataset.enabled==='1',reason:reason,confirm:true}});
        await loadAnnouncements();}
      catch(e){showError(e.message);}});});
}
el('announcement-form').addEventListener('submit',async function(ev){
  ev.preventDefault();
  var body={title:el('ann-title').value,body:el('ann-body').value,confirm:true};
  if(el('ann-starts').value)body.starts_at=new Date(el('ann-starts').value).toISOString();
  if(el('ann-ends').value)body.ends_at=new Date(el('ann-ends').value).toISOString();
  var reason=reasonAndConfirm('Criar anúncio');if(!reason)return;body.reason=reason;
  try{await api('/api/admin/gm/announcements',{method:'POST',body:body});
    showOk('Anúncio criado.');await loadAnnouncements();}
  catch(e){showError(e.message);}
});
async function loadListings(){
  var d=await api('/api/admin/gm/listings?status=active');
  var auctions=d.auctions.map(function(a){
    return '<li>Leilão '+esc(a.asset_type)+' · '+esc(a.current_price||a.starting_price)+
      ' Prismas · vendedor @'+esc(a.seller_username)+
      '<div class="actions"><button data-cancel-auction="'+esc(a.id)+
      '">Cancelar (devolve escrow)</button></div></li>';});
  var market=d.market.map(function(m){
    return '<li>Market '+esc(m.asset_type)+' · '+esc(m.price)+' Prismas · vendedor @'+
      esc(m.seller_username)+'<div class="actions"><button data-cancel-market="'+
      esc(m.id)+'">Cancelar (devolve ativo)</button></div></li>';});
  el('listing-results').innerHTML=(auctions.concat(market).join(''))||
    '<li>Sem listagens ativas.</li>';
  document.querySelectorAll('[data-cancel-auction]').forEach(function(b){
    b.addEventListener('click',async function(){
      var reason=reasonAndConfirm('Cancelar leilão');if(!reason)return;
      try{await api('/api/admin/gm/auctions/'+b.dataset.cancelAuction+'/cancel',
        {method:'POST',body:{reason:reason,confirm:true}});
        showOk('Leilão cancelado, escrow devolvido.');await loadListings();}
      catch(e){showError(e.message);}});});
  document.querySelectorAll('[data-cancel-market]').forEach(function(b){
    b.addEventListener('click',async function(){
      var reason=reasonAndConfirm('Cancelar anúncio Market');if(!reason)return;
      try{await api('/api/admin/gm/market/'+b.dataset.cancelMarket+'/cancel',
        {method:'POST',body:{reason:reason,confirm:true}});
        showOk('Market cancelado, ativo devolvido.');await loadListings();}
      catch(e){showError(e.message);}});});
}
el('refresh-listings').addEventListener('click',function(){
  loadListings().catch(function(e){showError(e.message);});});
async function loadSupremes(){
  var d=await api('/api/admin/gm/supremes');
  el('supreme-results').innerHTML=d.supremes.length?d.supremes.map(function(s){
    return '<li><strong>'+esc(s.species_id)+'</strong> '+esc(s.serial_label)+
      ' · '+esc(s.tier)+' · dono @'+esc(s.owner_username)+
      (s.gm_state==='revoked'?'<span class="badge">revogado</span>':'')+
      '<div class="actions"><button data-sup-revoke="'+esc(s.id)+'">Revogar</button>'+
      '<button data-sup-restore="'+esc(s.id)+'">Restaurar</button>'+
      '<button data-sup-transfer="'+esc(s.id)+'">Transferir</button></div></li>';}).join('')
    :'<li>Nenhum Supremo reclamado ainda.</li>';
  function wire(attr,action,extra){
    document.querySelectorAll('['+attr+']').forEach(function(b){
      b.addEventListener('click',async function(){
        var reason=reasonAndConfirm(action+' Supremo');if(!reason)return;
        var body={reason:reason,confirm:true};
        if(extra&&!extra(body))return;
        try{await api('/api/admin/gm/supremes/'+b.getAttribute(attr)+'/'+action,
          {method:'POST',body:body});showOk('Supremo: '+action+' feito.');
          await loadSupremes();}
        catch(e){showError(e.message);}});});}
  wire('data-sup-revoke','revoke');
  wire('data-sup-restore','restore');
  wire('data-sup-transfer','transfer',function(body){
    body.to_character_id=prompt('ID do personagem destino:');return Boolean(body.to_character_id);});
}
el('refresh-supremes').addEventListener('click',function(){
  loadSupremes().catch(function(e){showError(e.message);});});
async function loadAudit(){
  var d=await api('/api/admin/gm/audit?limit=100');
  el('audit-results').innerHTML=d.events.length?d.events.map(function(e){
    return '<li>#'+esc(e.seq)+' '+esc(e.created_at)+' · '+esc(e.actor_name)+
      ' ('+esc(e.actor_role)+') · '+esc(e.action)+' → '+esc(e.target_type||'')+
      ' '+esc(e.target_id||'')+'<br>motivo: '+esc(e.reason||'—')+
      '<br>hash '+esc(String(e.entry_hash).slice(0,16))+'…</li>';}).join('')
    :'<li>Sem ações GM registadas ainda.</li>';
}
el('refresh-audit').addEventListener('click',function(){
  loadAudit().catch(function(e){showError(e.message);});});
el('verify-audit').addEventListener('click',async function(){
  try{var d=await api('/api/admin/gm/audit/verify');
    el('audit-verify-result').textContent=d.valid?
      '✓ Cadeia íntegra: '+d.checked+' registos verificados.':
      '⚠ Cadeia QUEBRADA no seq '+d.broken_at_seq+' — investigar já.';
  }catch(e){showError(e.message);}
});
async function loadAdmins(){
  var d=await api('/api/admin/gm/admins');
  el('admin-results').innerHTML=d.admins.length?d.admins.map(function(a){
    return '<li><strong>'+esc(a.username)+'</strong> · '+esc(a.role)+' · '+esc(a.status)+
      '<div class="actions"><button data-admin-toggle="'+esc(a.id)+
      '" data-status="'+esc(a.status)+'">'+(a.status==='active'?'Desativar':'Ativar')+
      '</button></div></li>';}).join(''):'<li>Sem utilizadores admin (só bootstrap).</li>';
  document.querySelectorAll('[data-admin-toggle]').forEach(function(b){
    b.addEventListener('click',async function(){
      var enable=b.dataset.status!=='active';
      var reason=reasonAndConfirm(enable?'Ativar admin':'Desativar admin');if(!reason)return;
      try{await api('/api/admin/gm/admins/'+b.dataset.adminToggle+'/'+(enable?'enable':'disable'),
        {method:'POST',body:{reason:reason,confirm:true}});await loadAdmins();}
      catch(e){showError(e.message);}});});
}
el('admin-create-form').addEventListener('submit',async function(ev){
  ev.preventDefault();
  var reason=reasonAndConfirm('Criar utilizador admin');if(!reason)return;
  try{await api('/api/admin/gm/admins',{method:'POST',body:{
    username:el('admin-username').value.trim(),password:el('admin-password').value,
    role:el('admin-role').value,reason:reason,confirm:true}});
    showOk('Admin criado.');await loadAdmins();}
  catch(e){showError(e.message);}
});
async function loadLedger(){
  var d=await api('/api/admin/gm/ledger?limit=50');var r=d.reconciliation;
  el('ledger-cards').innerHTML=
    stat('Reconciliação',r.ok?'OK ✓':'DIVERGÊNCIAS ⚠')+
    stat('Transações',r.transactions)+stat('Lançamentos',r.entries)+
    stat('Débitos = Créditos',r.total_debits+' = '+r.total_credits)+
    stat('Escrow (ledger/ativo)',r.escrow.ledger_balance+' / '+r.escrow.active_escrow)+
    stat('Tesouraria (Prismas)',r.treasury.ledger_balance)+
    stat('Tesouraria (ref. BRL)','R$ '+(r.treasury.brl_reference_cents/100).toFixed(2).replace('.',','))+
    stat('Pagamentos reais','desligados');
  el('ledger-accounts').innerHTML=r.accounts.map(function(a){
    return '<li><strong>'+esc(a.account)+'</strong> · '+esc(a.name)+
      ' · '+esc(a.balance)+' '+esc(a.currency)+
      (a.brl_reference_cents!=null?' · ref. R$ '+(a.brl_reference_cents/100).toFixed(2).replace('.',','):'')+'</li>';}).join('');
  el('ledger-divergences').innerHTML=r.divergences.length?r.divergences.map(function(x){
    return '<li>⚠ '+esc(JSON.stringify(x))+'</li>';}).join('')
    :'<li>Sem divergências: soma do ledger = saldos, escrow e taxas fecham. ✓</li>';
  el('ledger-tx').innerHTML=d.transactions.length?d.transactions.map(function(tx){
    return '<li>'+esc(tx.created_at)+' · '+esc(tx.kind)+' · '+esc(tx.reason)+
      ' · '+(tx.idempotency_key?esc(tx.idempotency_key):'')+'</li>';}).join('')
    :'<li>Sem transações ainda.</li>';
  var claims=await api('/api/admin/gm/rewards/claims?limit=50');
  el('ledger-claims').innerHTML=claims.claims.length?claims.claims.map(function(c){
    return '<li>'+esc(c.created_at)+' · '+esc(c.claim_type)+
      (c.day_number?' dia '+esc(c.day_number)+'/30 ciclo '+esc(c.cycle):'')+
      (c.milestone?' marco '+esc(c.milestone)+' min':'')+
      ' · '+esc(c.character_name)+' (@'+esc(c.username)+') · '+
      esc(JSON.stringify(c.rewards))+'</li>';}).join('')
    :'<li>Sem reclamações de recompensa ainda.</li>';
  var refunds=await api('/api/admin/gm/refunds?status=all');
  el('ledger-refunds').innerHTML=refunds.refunds.length?refunds.refunds.map(function(f){
    return '<li><strong>'+esc(f.kind)+'</strong> · '+esc(f.amount_prismas)+
      ' Prismas ('+esc(f.amount_brl)+' ref.) · '+esc(f.status)+
      ' · '+esc(f.reason)+
      (f.status==='requested'?'<div class="actions">'+
        '<button data-refund-approve="'+esc(f.id)+'">Aprovar (mock)</button>'+
        '<button data-refund-reject="'+esc(f.id)+'">Rejeitar</button></div>':'')+
      '</li>';}).join('')
    :'<li>Sem casos de reembolso/chargeback.</li>';
  document.querySelectorAll('[data-refund-approve],[data-refund-reject]').forEach(function(b){
    b.addEventListener('click',async function(){
      var approve=b.hasAttribute('data-refund-approve');
      var id=approve?b.dataset.refundApprove:b.dataset.refundReject;
      var reason=reasonAndConfirm(approve?'Aprovar reembolso mock':'Rejeitar caso');
      if(!reason)return;
      try{await api('/api/admin/gm/refunds/'+id+'/decide',{method:'POST',
        body:{decision:approve?'approve':'reject',reason:reason,confirm:true}});
        showOk('Caso decidido (virtual/mock).');await loadLedger();}
      catch(e){showError(e.message);}});});
}
el('refresh-ledger').addEventListener('click',function(){
  loadLedger().catch(function(e){showError(e.message);});});
el('reconcile-ledger').addEventListener('click',async function(){
  var reason=reasonAndConfirm('Reconciliar ledger (abertura de diferenças)');
  if(!reason)return;
  try{var d=await api('/api/admin/gm/ledger/reconcile',{method:'POST',
    body:{reason:reason,confirm:true}});
    showOk(d.ok?'Reconciliação OK ✓':'Divergências restantes — ver lista.');
    await loadLedger();}
  catch(e){showError(e.message);}});
async function exportLedger(format){
  var res=await fetch('/api/admin/gm/ledger/export?format='+format,
    {headers:{'Authorization':'Bearer '+token}});
  if(!res.ok){var d={};try{d=await res.json();}catch(e){}
    throw new Error((d.error&&d.error.message)||('Erro '+res.status));}
  var blob=await res.blob();var a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download='typemon-ledger-prisma.'+(format==='csv'?'csv':'json');
  a.click();URL.revokeObjectURL(a.href);
  showOk('Relatório BRL exportado (auditado).');
}
el('export-ledger-csv').addEventListener('click',function(){
  exportLedger('csv').catch(function(e){showError(e.message);});});
el('export-ledger-json').addEventListener('click',function(){
  exportLedger('json').catch(function(e){showError(e.message);});});

async function loadPayments(){
  var d=await api('/api/admin/gm/payments?status=all');
  var c=d.counts;
  el('payments-cards').innerHTML=
    stat('Pagamentos reais','desligados')+
    stat('Sandbox mock',d.sandbox_mock_available?'local ativo':'inativo (produção)')+
    stat('Criadas',c.created.count)+stat('Pendentes',c.pending.count)+
    stat('Pagas (mock)',c.paid.count)+
    stat('Pagas R$ (mock)','R$ '+(c.paid.amount_cents/100).toFixed(2).replace('.',','))+
    stat('Expiradas',c.expired.count)+stat('Canceladas',c.cancelled.count)+
    stat('Reembolsadas',c.refunded.count)+stat('Chargeback',c.chargeback.count);
  el('payments-alerts').innerHTML=d.alerts.length?d.alerts.map(function(a){
    return '<li>⚠ '+esc(a.message)+'</li>';}).join(''):'<li>Sem alertas. ✓</li>';
  el('payments-orders').innerHTML=d.orders.length?d.orders.map(function(o){
    return '<li><strong>'+esc(o.product_name)+'</strong> · '+esc(o.amount_brl)+
      ' · '+esc(o.status)+(o.credited?' · creditada ✓':'')+
      ' · @'+esc(o.username||'')+' · '+esc(o.method)+
      '<br><span class="hint">'+esc(o.id)+' · ref '+esc(o.provider_ref||'—')+
      ' · '+esc(o.created_at)+'</span>'+
      (o.status==='paid'?'<div class="actions">'+
        '<button data-pay-refund="'+esc(o.id)+'">Reembolsar (mock)</button>'+
        '<button data-pay-chargeback="'+esc(o.id)+'">Chargeback (mock)</button></div>':'')+
      '</li>';}).join('')
    :'<li>Sem ordens mock (sandbox só local; produção não cria ordens).</li>';
  document.querySelectorAll('[data-pay-refund],[data-pay-chargeback]').forEach(function(b){
    b.addEventListener('click',async function(){
      var kind=b.hasAttribute('data-pay-refund')?'refund':'chargeback';
      var id=kind==='refund'?b.dataset.payRefund:b.dataset.payChargeback;
      var reason=reasonAndConfirm(kind==='refund'?'Reembolsar ordem mock':'Chargeback ordem mock');
      if(!reason)return;
      try{await api('/api/admin/gm/payments/orders/'+id+'/reverse',
        {method:'POST',body:{kind:kind,reason:reason,confirm:true}});
        showOk('Reversão mock registada no ledger.');await loadPayments();}
      catch(e){showError(e.message);}});});
  el('payments-reversals').innerHTML=d.reversals.length?d.reversals.map(function(r){
    return '<li><strong>'+esc(r.kind)+'</strong> · '+esc(r.amount_brl)+
      ' · Prismas revertidos '+esc(r.prismas_reversed)+
      (r.prismas_shortfall?' · falta '+esc(r.prismas_shortfall):'')+
      (r.benefits_suspended?' · benefício suspenso':'')+
      ' · '+esc(r.source)+' · '+esc(r.created_at)+'</li>';}).join('')
    :'<li>Sem reversões mock.</li>';
  el('payments-closes').innerHTML=d.daily_closes.length?d.daily_closes.map(function(x){
    return '<li>'+esc(x.day_key)+' · ordens '+esc(x.summary.orders)+
      ' · líquido mock R$ '+((x.summary.net_cents||0)/100).toFixed(2).replace('.',',')+
      ' · por '+esc(x.closed_by)+'</li>';}).join('')
    :'<li>Sem fecho diário mock ainda.</li>';
  el('payments-checklist').innerHTML=d.activation_checklist.map(function(x){
    return '<li>□ '+esc(x)+'</li>';}).join('');
  var terms=d.terms.texts_pt;
  el('payments-terms').innerHTML=['purchase','refund','privacy','age'].map(function(k){
    return '<li>'+esc(terms[k])+'</li>';}).join('');
}
el('refresh-payments').addEventListener('click',function(){
  loadPayments().catch(function(e){showError(e.message);});});
el('reconcile-payments').addEventListener('click',async function(){
  var rows;try{rows=JSON.parse(el('payments-provider-rows').value||'[]');}
  catch(e){showError('JSON inválido nas linhas do provedor.');return;}
  try{var d=await api('/api/admin/gm/payments/reconciliation',
    {method:'POST',body:{provider_rows:rows}});var r=d.reconciliation;
    el('payments-reconciliation').innerHTML=
      '<li>'+(r.ok?'✓ Reconciliação mock OK':'⚠ Divergências mock')+
      ' · provedor pago R$ '+(r.provider_paid_cents/100).toFixed(2).replace('.',',')+
      ' · ordens pagas R$ '+(r.orders_paid_cents/100).toFixed(2).replace('.',',')+
      ' · diferença R$ '+(r.diff_cents/100).toFixed(2).replace('.',',')+'</li>'+
      r.divergences.map(function(x){
        return '<li>⚠ '+esc(JSON.stringify(x))+'</li>';}).join('');
    showOk('Reconciliação mock registada (auditada).');}
  catch(e){showError(e.message);}});
el('daily-close-payments').addEventListener('click',async function(){
  var reason=reasonAndConfirm('Fecho diário mock de hoje');if(!reason)return;
  try{var d=await api('/api/admin/gm/payments/daily-close',
    {method:'POST',body:{reason:reason,confirm:true}});
    showOk('Fecho '+d.daily_close.day+': líquido mock R$ '+
      (d.daily_close.net_cents/100).toFixed(2).replace('.',','));
    await loadPayments();}
  catch(e){showError(e.message);}});
async function exportPayments(format){
  var res=await fetch('/api/admin/gm/payments/export?format='+format,
    {headers:{'Authorization':'Bearer '+token}});
  if(!res.ok){var d={};try{d=await res.json();}catch(e){}
    throw new Error((d.error&&d.error.message)||('Erro '+res.status));}
  var blob=await res.blob();var a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download='typemon-pagamentos-mock-brl.'+(format==='csv'?'csv':'json');
  a.click();URL.revokeObjectURL(a.href);
  showOk('Relatório BRL mock exportado (auditado).');
}
el('export-payments-csv').addEventListener('click',function(){
  exportPayments('csv').catch(function(e){showError(e.message);});});
el('export-payments-json').addEventListener('click',function(){
  exportPayments('json').catch(function(e){showError(e.message);});});

loadMe();
`;

module.exports = { HTML, CSS, JS };
