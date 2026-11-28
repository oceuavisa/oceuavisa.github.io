/* "Meus pedidos" (/pedidos/). Sem cookie e sem localStorage; só sessionStorage (some ao fechar a aba).
   Contrato (ferramentas/leitura/aws/pedidos.py, na Lambda do pagamento, OCA_CONFIG.PAGAMENTO_URL):
     POST /conta/link      {email}            → 200 {ok, mensagem}   (manda o link mágico; nunca diz se o e-mail existe)
     POST /conta/pedidos   {t}                → 200 {sessao, pedidos:[...]} · 401 (link vencido)
     POST /conta/baixar    {t, numero}        → 200 {assistir, baixar, pdf?, vale_s} · 409 (ainda não pronto)
     POST /conta/contestar {t, numero, motivo, texto} → 200 {ok, mensagem, crise}
   O token chega do e-mail no FRAGMENTO (#t=…), que o navegador não manda a servidor nenhum; sai do endereço na hora
   e segue à Lambda só por POST. */
(function () {
  "use strict";
  var CFG = window.OCA_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var URL_API = (CFG.PAGAMENTO_URL || "").replace(/\/+$/, "");
  var CHAVE = "oca-sessao";
  var sessao = null;

  function guardar(t) { sessao = t; try { sessionStorage.setItem(CHAVE, t); } catch (e) { /* sem storage: só em memória */ } }
  function esquecer() { sessao = null; try { sessionStorage.removeItem(CHAVE); } catch (e) { /* idem */ } }

  function api(rota, corpo) {
    return fetch(URL_API + rota, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
      referrerPolicy: "no-referrer", cache: "no-store"
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { s: r.status, j: j }; });
    });
  }

  function data(iso, comHora) {
    if (!iso) return "";
    var o = { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" };
    if (comHora) { o.hour = "2-digit"; o.minute = "2-digit"; }
    try { return new Date(iso).toLocaleString("pt-BR", o).replace(",", " às"); } catch (e) { return iso.slice(0, 10); }
  }

  /* ---------- entrar ---------- */
  function telaEntrar(msg) {
    $("area").hidden = true; $("entrar").hidden = false;
    if (msg) { $("link-erro").textContent = msg; $("link-erro").hidden = false; }
  }

  $("form-link").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var e = $("e-link-email"), email = $("link-email").value.trim();
    e.textContent = ""; e.classList.remove("on"); $("link-erro").hidden = true;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { e.textContent = "Confira o e-mail: ele precisa ter o formato nome@exemplo.com."; e.classList.add("on"); return; }
    if (!URL_API) { $("demo").hidden = false; return; }
    var b = $("link-btn"); b.disabled = true; b.textContent = "Enviando…";
    api("/conta/link", { email: email, site: $("link-site").value }).then(function (x) {
      b.disabled = false; b.textContent = "Mandar o link";
      if (x.s === 200) { $("form-link").hidden = true; $("link-ok").textContent = x.j.mensagem; $("link-ok").hidden = false; $("link-ok").focus(); return; }
      $("link-erro").textContent = x.s === 429 ? "Muitas tentativas seguidas. Espere alguns minutos." : (x.j.erro || "Não deu certo agora. Tente de novo em instantes.");
      $("link-erro").hidden = false;
    }).catch(function () {
      b.disabled = false; b.textContent = "Mandar o link";
      $("link-erro").textContent = "Sem conexão. Confira a internet e tente de novo."; $("link-erro").hidden = false;
    });
  });

  /* ---------- a lista ---------- */
  var PASSO = { pago: 0, em_producao: 1, em_conferencia: 2, entregue: 3 };

  function carregar(token) {
    $("entrar").hidden = true; $("area").hidden = false; $("carregando").hidden = false; $("lista").textContent = "";
    api("/conta/pedidos", { t: token }).then(function (x) {
      $("carregando").hidden = true;
      if (x.s === 401) { esquecer(); return telaEntrar(x.j.erro || "Este link venceu. Peça um novo abaixo."); }
      if (x.s !== 200) { $("carregando").hidden = false; $("carregando").textContent = "Não deu para carregar agora. Recarregue a página em instantes."; return; }
      guardar(x.j.sessao);
      if (!x.j.pedidos.length) { $("lista").innerHTML = '<p class="lead">Nenhum pedido pago com este e-mail.</p>'; return; }
      x.j.pedidos.forEach(desenhar);
    }).catch(function () { $("carregando").textContent = "Sem conexão. Recarregue a página."; });
  }

  function desenhar(p) {
    var el = $("tpl-pedido").content.firstElementChild.cloneNode(true);
    var q = function (c) { return el.querySelector(c); };
    q(".p-numero").textContent = "Pedido " + p.numero;
    q(".p-status").textContent = p.rotulo;
    var passo = PASSO.hasOwnProperty(p.status) ? PASSO[p.status] : -1;
    var lis = el.querySelectorAll(".passos li");
    for (var i = 0; i < lis.length; i++) { if (i <= passo) lis[i].className = "feito"; if (i === passo) lis[i].setAttribute("aria-current", "step"); }
    if (passo < 0) q(".passos").hidden = true;
    var info = [p.valor + " no Pix", "pago em " + data(p.pago_em, true)];
    if (p.status === "entregue") info.push("entregue em " + data(p.entregue_em, true));
    else if (passo >= 0) info.push("chega até " + data(p.prazo_em, true));
    q(".p-info").textContent = info.join(" · ");
    var ol = q(".p-perguntas ol");
    (p.perguntas || []).forEach(function (t) { var li = document.createElement("li"); li.textContent = t; ol.appendChild(li); });
    if (p.contestacao) {
      q(".p-contestacao").hidden = false;
      q(".p-contestacao").textContent = "Contestação " + (p.contestacao.status === "aberta" ? "aberta" : p.contestacao.status) +
        " em " + data(p.contestacao.em, true) + " (" + p.contestacao.motivo + "). Respondemos por e-mail em até 2 dias úteis.";
    }
    if (!p.pode_contestar) q(".p-contestar").hidden = true;
    if (p.pode_baixar) {
      q(".p-abrir-video").hidden = false;
      q(".p-abrir-video").addEventListener("click", function () { abrirVideo(p, el); });
    } else if (p.status === "entregue") {
      q(".p-info").textContent += " · o prazo de 30 dias para baixar terminou";
    }
    q(".form-contestar").addEventListener("submit", function (ev) { ev.preventDefault(); contestar(p, el); });
    $("lista").appendChild(el);
  }

  function abrirVideo(p, el) {
    var q = function (c) { return el.querySelector(c); };
    var b = q(".p-abrir-video"); b.disabled = true; b.textContent = "Abrindo…";
    api("/conta/baixar", { t: sessao, numero: p.numero }).then(function (x) {
      if (x.s === 401) { esquecer(); return telaEntrar("A sessão venceu. Peça um novo link."); }
      if (x.s !== 200) { b.disabled = false; b.textContent = x.j.erro || "Não deu certo. Tente de novo."; return; }
      b.hidden = true; q(".p-video").hidden = false;
      q(".p-player").src = x.j.assistir;
      q(".p-baixar").href = x.j.baixar;
      if (x.j.pdf) { q(".p-pdf").href = x.j.pdf; q(".p-pdf").hidden = false; }
      q(".p-validade").textContent = "Os botões valem por 1 hora (depois, recarregue a página). O vídeo fica aqui até " + data(p.disponivel_ate) + ".";
    }).catch(function () { b.disabled = false; b.textContent = "Sem conexão. Tente de novo."; });
  }

  function contestar(p, el) {
    var f = el.querySelector(".form-contestar"), erro = el.querySelector(".c-erro");
    var motivo = f.motivo.value, texto = f.texto.value.trim();
    erro.textContent = ""; erro.classList.remove("on");
    if (!motivo) { erro.textContent = "Escolha o motivo."; erro.classList.add("on"); return; }
    if (texto.length < 10) { erro.textContent = "Conte o que aconteceu (pelo menos 10 caracteres)."; erro.classList.add("on"); return; }
    var b = f.querySelector("button"); b.disabled = true; b.textContent = "Enviando…";
    api("/conta/contestar", { t: sessao, numero: p.numero, motivo: motivo, texto: texto }).then(function (x) {
      b.disabled = false; b.textContent = "Enviar a contestação";
      if (x.s === 401) { esquecer(); return telaEntrar("A sessão venceu. Peça um novo link."); }
      if (x.s !== 200) { erro.textContent = x.j.erro || "Não deu certo. Tente de novo."; erro.classList.add("on"); return; }
      f.hidden = true;
      var ok = el.querySelector(".c-ok"); ok.textContent = x.j.mensagem + " Mandamos a confirmação para o seu e-mail."; ok.hidden = false;
      if (x.j.crise) { $("crise").hidden = false; $("crise").scrollIntoView({ block: "center" }); }
    }).catch(function () { b.disabled = false; b.textContent = "Enviar a contestação"; erro.textContent = "Sem conexão."; erro.classList.add("on"); });
  }

  $("sair").addEventListener("click", function () { esquecer(); $("lista").textContent = ""; telaEntrar(); });

  /* ---------- início ---------- */
  if (!URL_API) { $("demo").hidden = false; telaEntrar(); return; }
  var m = /[#&]t=([A-Za-z0-9_\-.]+)/.exec(location.hash);
  if (m) {
    history.replaceState(null, "", location.pathname);  /* o token sai do endereço */
    carregar(m[1]);
    return;
  }
  var salvo = null;
  try { salvo = sessionStorage.getItem(CHAVE); } catch (e) { /* sem storage */ }
  if (salvo) { sessao = salvo; carregar(salvo); } else { telaEntrar(); }
})();
