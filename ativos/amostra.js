/* Prévia grátis "Uma pergunta para 2027" (E5): a página /amostra/.
   Contrato da API: ferramentas/leitura/aws/AMOSTRA-CONTRATO.md (Lambda `oceuavisa-amostra`).
     POST {AMOSTRA_URL}/amostra         cria a prévia (200 / 409 / 422 crise / 429 / 503 …)
     POST {AMOSTRA_URL}/amostra/estado  {token}, consultado a cada 3 s
     POST {AMOSTRA_URL}/amostra/cupom   {token, codigo, instagram}  (cupom D14 dos Stories)
     POST {AMOSTRA_URL}/amostra/sorteio {pergunta, nome, aparelho} → as 3 cartas ANTES do contato (micro-etapas, 09/12)
   O formulário tem 4 passos (tema e nome → nascimento → cartas → contato e aceite), um por tela.
   O token vai só no fragmento da página (#t=…), nunca em query string, e fica no localStorage deste aparelho
   (a única coisa que a página guarda; sem cookie). A parte lógica (sem DOM) é exportada para o teste em Node:
   node ferramentas/site/tests/amostra_pagina.cjs */
(function (raiz) {
  "use strict";

  /* ---------- lógica pura (testada em Node) ---------- */
  var PASSOS = [
    ["recebido", "Recebendo os seus dados"],
    ["ligando_servidor", "Ligando o servidor das estrelas"],
    ["na_fila", "Sorteando as suas 3 cartas"],
    ["mapa", "Calculando o seu mapa"],
    ["transitos", "Lendo os trânsitos dos próximos 6 meses"],
    ["roteiro", "Escrevendo o seu roteiro"],
    ["conferindo", "Conferindo o texto"],
    ["voz", "Gravando a voz"],
    ["video", "Montando o vídeo"],
    ["pronto", "Pronto para assistir"]
  ];
  /* A tela de espera mostra 5 marcos (limpeza de 09/12), não as 10 etapas da API: as cartas já foram sorteadas e
     viradas no passo 3, então não há mais "Sorteando as suas 3 cartas". O contrato da Lambda não muda. */
  var MARCOS = [
    [["recebido", "ligando_servidor"], "Ligando o estúdio", "Na primeira prévia do dia, acordar o servidor leva até uns 7 minutos."],
    [["na_fila"], "Pedido na fila", "Suas 3 cartas já estão guardadas para a leitura."],
    [["mapa", "transitos"], "Lendo seu mapa e 2027", "Calculando o céu do seu nascimento e os próximos 6 meses."],
    [["roteiro", "conferindo"], "Escrevendo a resposta", "Lira e Tales montam o roteiro com suas cartas e seu nome."],
    [["voz", "video"], "Gravando e montando o vídeo", "Assim que a primeira parte ficar pronta, o vídeo já toca aqui."]
  ];
  var EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
  var NOME = /^[\p{L}][\p{L}' .\-]{0,39}$/u;
  var INSTAGRAM = /^[A-Za-z0-9._]{1,30}$/;

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  function idadeEm(data, hoje) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data || "");
    if (!m) return null;
    var a = +m[1], me = +m[2], d = +m[3];
    var dt = new Date(Date.UTC(a, me - 1, d));
    if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== me - 1 || dt.getUTCDate() !== d) return null;
    var idade = hoje.getFullYear() - a;
    if (hoje.getMonth() + 1 < me || (hoje.getMonth() + 1 === me && hoje.getDate() < d)) idade--;
    return idade;
  }

  /* Devolve {campo: mensagem}. Vazio = pode enviar. As regras de verdade são as da Lambda; aqui é só pressa. */
  function semAcento(t) { return String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim(); }
  /* `lista` = ["Pelotas, RS", ...] (ativos/cidades.json). Sem a lista carregada não bloqueia: a Lambda confere de novo. */
  function checarCidade(texto, lista) {
    if (!lista || !lista.length) return null;
    var m = /^(.*?)[\s,\/\-]+([A-Za-z]{2})$/.exec(semAcento(texto)), nome = m ? m[1].replace(/[\s,\/\-]+$/, "") : semAcento(texto), uf = m ? m[2].toUpperCase() : "";
    var ufs = [];
    for (var i = 0; i < lista.length; i++) {
      var k = lista[i].lastIndexOf(", ");
      if (semAcento(lista[i].slice(0, k)) === nome) ufs.push(lista[i].slice(k + 2));
    }
    if (!ufs.length) return "Cidade não encontrada. Escolha na lista ao digitar.";
    if (uf && ufs.indexOf(uf) < 0) return "Não achei em " + uf + ". Existe em: " + ufs.join(", ") + ".";
    if (!uf && ufs.length > 1) return "Há mais de uma (" + ufs.join(", ") + "). Inclua o estado, ex.: " + texto.trim() + ", " + ufs[0] + ".";
    return null;
  }
  /* até `n` cidades cujo nome começa com o que a pessoa digitou (sem acento, sem caixa) */
  function sugerirCidades(texto, lista, n) {
    var q = semAcento(texto).replace(/[\s,\/\-]+[a-z]{2}$/, ""), out = [];
    if (q.length < 2 || !lista) return out;
    for (var i = 0; i < lista.length && out.length < (n || 8); i++) if (semAcento(lista[i]).indexOf(q) === 0) out.push(lista[i]);
    return out;
  }

  /* Os campos de cada passo do formulário (micro-etapas, 09/12). */
  var CAMPOS_DO_PASSO = { 1: ["pergunta", "nome"], 2: ["data", "hora", "cidade"], 4: ["email", "aceite"] };
  /* campo da API → passo onde ele aparece */
  var PASSO_DO_CAMPO = { nome: 1, pronuncia: 1, pergunta: 1, data: 2, nascimento: 2, menor: 2, hora: 2, cidade: 2,
    email: 4, aceite: 4, maior_18: 4, ia_entretenimento: 4, consentimento_previa: 4 };

  /* Devolve {campo: mensagem} dos campos do `passo` (ou de todos). Vazio = pode seguir. As regras de verdade são as
     da Lambda; aqui é só pressa. Hora e cidade são opcionais: sem elas, o mapa sai sem ascendente e sem casas. */
  function validar(v, hoje, cidades, passo) {
    var e = {};
    hoje = hoje || new Date();
    var nome = (v.nome || "").trim();
    if (!nome) e.nome = "Escreva seu primeiro nome.";
    else if (!NOME.test(nome)) e.nome = "Use apenas letras (até 40 caracteres).";
    var p = (v.pergunta || "").trim();
    if (p.length < 6) e.pergunta = "Escolha um tema ou escreva uma pergunta curta.";
    else if (p.length > 200) e.pergunta = "Use até 200 caracteres na pergunta.";
    var idade = idadeEm(v.data, hoje);
    if (idade === null) e.data = "Informe sua data de nascimento.";
    else if (idade < 0 || idade > 120) e.data = "Confira o ano de nascimento.";
    else if (idade < 18) e.data = "A prévia é só para maiores de 18 anos.";
    if ((v.hora || "") && !/^\d{2}:\d{2}$/.test(v.hora)) e.hora = "Confira a hora ou deixe em branco.";
    var cidade = (v.cidade || "").trim();
    if (cidade) {
      if (cidade.length < 2 || cidade.length > 80) e.cidade = "Escreva cidade e estado (ex.: Gravataí, RS) ou deixe em branco.";
      else { var ec = checarCidade(cidade, cidades); if (ec) e.cidade = ec; }
    }
    if (!EMAIL.test((v.email || "").trim())) e.email = "Escreva um e-mail válido (ex.: nome@exemplo.com).";
    if (!v.aceite) e.aceite = "Marque o aceite para continuar (+18, conteúdo de IA e uso dos dados).";
    if (passo) Object.keys(e).forEach(function (k) { if ((CAMPOS_DO_PASSO[passo] || []).indexOf(k) < 0) delete e[k]; });
    return e;
  }

  /* Sem a hora ou sem a cidade, o mapa sai sem ascendente e sem casas (e a hora sozinha não serve). */
  function mapaCompleto(v) { return !!((v.hora || "").trim() && (v.cidade || "").trim()); }

  /* A pergunta como chave da reserva das cartas (a mesma pergunta reaproveita as mesmas cartas). */
  function chavePergunta(p) { return semAcento(p).replace(/[^a-z0-9]+/g, " ").trim(); }
  /* A reserva guardada ainda serve para esta pergunta? (mesma pergunta e pelo menos 10 min de folga) */
  function reservaServe(r, pergunta, agoraMs) {
    if (!r || !r.reserva || !r.cartas || r.pergunta !== chavePergunta(pergunta)) return false;
    var exp = Date.parse(r.expira_em || "");
    return isFinite(exp) && exp - (agoraMs || Date.now()) > 10 * 60 * 1000;
  }

  function corpoSorteio(v, aparelho, isca) {
    return { versao: "amostra-v2", nome: (v.nome || "").trim(), pergunta: (v.pergunta || "").trim(), aparelho: aparelho, site: isca || "" };
  }
  /* O corpo do POST /amostra. Sem hora E cidade, vai sem_hora (a Lambda também ignora a hora sem cidade). */
  function corpoPrevia(v, extra) {
    extra = extra || {};
    var completo = mapaCompleto(v);
    return { versao: "amostra-v2", nome: (v.nome || "").trim(), pronuncia: (v.pronuncia || "").trim(), email: (v.email || "").trim(),
      nascimento: { data: v.data, hora: completo ? v.hora : "", cidade: (v.cidade || "").trim() }, sem_hora: !completo,
      pergunta: (v.pergunta || "").trim(),
      aceites: { maior_18: !!v.aceite, ia_entretenimento: !!v.aceite, consentimento_previa: !!v.aceite, novidades_email: !!v.novidades_email },
      reserva: extra.reserva || undefined, aparelho: extra.aparelho, turnstile: extra.turnstile || "", utm: extra.utm || {}, site: extra.site || "" };
  }

  function normalizarInstagram(s) {
    var t = String(s || "").trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/[/?#].*$/, "").replace(/^@+/, "");
    return INSTAGRAM.test(t) ? "@" + t.toLowerCase() : null;
  }

  function tokenDoHash(h) {
    var m = /(?:^#|&)t=([A-Za-z0-9_\-.]{8,300})(?:&|$)/.exec(h || "");
    return m ? m[1] : null;
  }

  function aparelhoNovo(bytes) {
    var al = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-", s = "";
    for (var i = 0; i < 32; i++) s += al.charAt(bytes[i % bytes.length] % al.length);
    return s;
  }

  /* passo da API (1–10) → marco da tela (1–5); pronto (10) = 6, todos feitos */
  function marcoDe(passo) {
    if (passo >= 10) return 6;
    var et = (PASSOS[Math.max(1, passo) - 1] || PASSOS[0])[0];
    for (var i = 0; i < MARCOS.length; i++) if (MARCOS[i][0].indexOf(et) >= 0) return i + 1;
    return 1;
  }

  function passoDe(e) {
    if (!e) return 1;
    if (e.etapa === "erro") return 0;
    if (typeof e.passo === "number" && e.passo >= 1) return Math.min(10, e.passo);
    for (var i = 0; i < PASSOS.length; i++) if (PASSOS[i][0] === e.etapa) return i + 1;
    return 1;
  }

  function tempoTexto(s) {
    if (typeof s !== "number" || !isFinite(s) || s <= 0) return "";
    if (s < 45) return "menos de 1 minuto";
    var m = Math.round(s / 60);
    return m <= 1 ? "cerca de 1 minuto" : "cerca de " + m + " minutos";
  }

  /* Rótulo de cada marco na tela de espera (a fila e a parte do vídeo mudam o texto). */
  function rotulo(i, e) {
    var base = MARCOS[i - 1][1];
    if (i === 2 && e && e.etapa === "na_fila" && e.fila && e.fila.posicao > 1)
      return "Na fila: você é a " + e.fila.posicao + "ª" + (e.fila.total ? " de " + e.fila.total : "");
    if (i === 5 && e && e.etapa === "video" && e.partes && e.partes.length) {
      var t = e.partes[0].total || e.partes.length;
      return "Montando o vídeo (parte " + Math.min(e.partes.length + 1, t) + " de " + t + ")";
    }
    return base;
  }

  /* Qual situação a página mostra, dado o status e o corpo de uma resposta de POST /amostra. */
  function classificarErro(status, j) {
    j = j || {};
    if (status === 0) return { tipo: "rede" };
    if (j.erro === "crise" || j.crise) return { tipo: "crise", telefones: j.telefones && j.telefones.length ? j.telefones : ["188", "190", "192"] };
    if (status === 409 && j.erro === "ja_fez") return { tipo: "ja_fez" };
    if (status === 422 && j.erro === "reserva") return { tipo: "reserva" };
    if (status === 503 && (j.erro === "dia" || j.erro === "pausado")) return { tipo: "fechado", volta_em: j.volta_em || "" };
    if (status === 429) return { tipo: "limite" };
    if (status === 403) return { tipo: "robo" };
    if (status === 422) return { tipo: "campo", campo: j.campo || "" };
    return { tipo: "outro" };
  }

  /* ---------- conversão para a leitura completa (E8) ----------
     Tudo depende só do config.js: com PIX_LIGADO true e MODO "aberta" o botão leva a /leitura/ com os dados
     preenchidos. Sem a venda aberta, o bloco some. */
  var CHAVE_DADOS = "oca_previa_dados";        /* sessionStorage: os dados do formulário, só até fechar a aba */
  var CHAVE_PREENCHE = "oca_leitura_preenche"; /* sessionStorage: o que /leitura/ lê e apaga (ativos/preencher-da-previa.js) */
  /* O que /leitura/ recebe: nome, e-mail, nascimento e a pergunta da prévia como pergunta 1. `dados` vem do
     formulário (pode faltar se a pessoa reabriu o link); `estado` é a resposta de /amostra/estado. */
  function preenchimento(dados, estado, cupom) {
    dados = dados || {}; estado = estado || {};
    var p = { versao: 1, de: "previa", nome: String(estado.nome || dados.nome || "").trim(), p1: String(estado.pergunta || dados.pergunta || "").trim() };
    if (dados.email) p.email = String(dados.email).trim();
    if (dados.data) { p.data = dados.data; p.sem_hora = !!dados.sem_hora; if (!dados.sem_hora && dados.hora) p.hora = dados.hora; }
    if (dados.cidade) p.cidade = String(dados.cidade).trim();
    if (estado.codigo) p.codigo_previa = estado.codigo;
    if (cupom) p.cupom = cupom;
    return p;
  }
  /* campo da API → id do campo no formulário */
  var CAMPO_ID = { nome: "a-nome", pronuncia: "a-pron", email: "a-email", nascimento: "a-data", data: "a-data", hora: "a-hora",
    cidade: "a-cidade", pergunta: "a-pergunta", menor: "a-data", aceite: "a-aceite", maior_18: "a-aceite",
    ia_entretenimento: "a-aceite", consentimento_previa: "a-aceite" };

  var API = { PASSOS: PASSOS, MARCOS: MARCOS, marcoDe: marcoDe, validar: validar, normalizarInstagram: normalizarInstagram, tokenDoHash: tokenDoHash,
    aparelhoNovo: aparelhoNovo, passoDe: passoDe, tempoTexto: tempoTexto, rotulo: rotulo, classificarErro: classificarErro,
    idadeEm: idadeEm, CAMPO_ID: CAMPO_ID, checarCidade: checarCidade, sugerirCidades: sugerirCidades,
    preenchimento: preenchimento, CHAVE_DADOS: CHAVE_DADOS, CHAVE_PREENCHE: CHAVE_PREENCHE,
    CAMPOS_DO_PASSO: CAMPOS_DO_PASSO, PASSO_DO_CAMPO: PASSO_DO_CAMPO, mapaCompleto: mapaCompleto, chavePergunta: chavePergunta,
    reservaServe: reservaServe, corpoSorteio: corpoSorteio, corpoPrevia: corpoPrevia };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  if (typeof document === "undefined") return;

  /* ---------- a página ---------- */
  var CFG = raiz.OCA_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  var query = new URLSearchParams(location.search);
  var BASE = (CFG.AMOSTRA_URL || "").replace(/\/+$/, "");
  if (local && query.get("api")) BASE = query.get("api").replace(/\/+$/, "");   /* teste local: ?api=http://127.0.0.1:5763 */
  var ABRE = CFG.AMOSTRA_ABRE_EM ? new Date(CFG.AMOSTRA_ABRE_EM) : null;
  var ANTES_DA_ABERTURA = !(local && query.get("api")) && ABRE && Date.now() < ABRE.getTime();
  var CHAVE_TOKEN = "oca_amostra_token", CHAVE_APARELHO = "oca_amostra_aparelho";

  function guardarAba(k, v) { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem armazenamento: segue sem */ } }
  function lerAba(k) { try { return JSON.parse(sessionStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function guardar(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* sem armazenamento: segue sem */ } }
  function ler(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  var telas = ["t-fechada", "t-form", "t-prog", "t-crise", "t-aviso"];
  function mostrar(id) {
    telas.forEach(function (t) { $(t).hidden = t !== id; });
    /* limpeza (09/12): o topo separado só aparece na tela "Ainda não abriu"; no formulário, o passo 1 é o topo.
       O exemplo recolhido fica no passo 1 e na tela fechada; no fluxo (formulário e crise) o rodapé vira 1 linha. */
    $("hero-amostra").hidden = id !== "t-fechada";
    $("exemplo").hidden = !(id === "t-fechada" || (id === "t-form" && passoAtual === 1));
    document.body.classList.toggle("fluxo-focado", id === "t-form" || id === "t-crise");
    var alvo = $(id);
    alvo.setAttribute("tabindex", "-1");
    alvo.focus({ preventScroll: true });
    raiz.scrollTo({ top: Math.max(0, alvo.getBoundingClientRect().top + raiz.pageYOffset - 70), behavior: "smooth" });
  }

  function post(rota, corpo) {
    return fetch(BASE + rota, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
      credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, json: j }; }); })
      .catch(function () { return { status: 0, json: {} }; });
  }

  function aviso(titulo, texto, extra) {
    $("aviso-titulo").textContent = titulo;
    $("aviso-texto").textContent = texto;
    $("aviso-extra").hidden = !extra;
    mostrar("t-aviso");
  }

  /* ---------- abertura / sem serviço ---------- */
  var DIA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
  function quando(d) {
    var t = new Date(d.getTime() - 3 * 3600 * 1000);   /* horário de Brasília */
    return t.getUTCDate() + " de " + ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"][t.getUTCMonth()] +
      ", " + DIA[t.getUTCDay()] + ", às " + t.getUTCHours() + "h" + (t.getUTCMinutes() ? pad(t.getUTCMinutes()) : "");
  }

  /* Contagem regressiva até ABRE: a tela atualiza a cada segundo; o texto lido por leitor de tela, a cada minuto. Em zero, recarrega. */
  function iniciarContagem() {
    var caixa = $("contagem"), lida = $("contagem-lida"), minutoLido = -1;
    if (!caixa || !ABRE) return;
    caixa.hidden = false;
    function plural(n, um, varios) { return n + " " + (n === 1 ? um : varios); }
    function tique() {
      var falta = Math.ceil((ABRE.getTime() - Date.now()) / 1000);
      if (falta <= 0) { location.reload(); return; }
      var d = Math.floor(falta / 86400), h = Math.floor(falta % 86400 / 3600), m = Math.floor(falta % 3600 / 60), s = falta % 60;
      $("cg-d").textContent = d; $("cg-h").textContent = pad(h); $("cg-m").textContent = pad(m); $("cg-s").textContent = pad(s);
      var mm = Math.floor(falta / 60);
      if (mm !== minutoLido) { minutoLido = mm; lida.textContent = "Faltam " + plural(d, "dia", "dias") + ", " + plural(h, "hora", "horas") + " e " + plural(m, "minuto", "minutos") + "."; }
      setTimeout(tique, 1000 - (Date.now() % 1000) + 20);
    }
    tique();
  }

  /* ---------- formulário em 4 passos ---------- */
  var enviando = false, passoAtual = 1, reserva = null, viradas = 0;
  var MSG_REDE = "Sem conexão com o servidor. Confira sua internet e tente de novo.", MSG_GENERICA = "Algo deu errado. Tente novamente em alguns minutos.";
  var CHAVE_RESERVA = "oca_amostra_reserva";   /* localStorage: as cartas já tiradas (sem dado pessoal), para não sortear de novo */
  function erroCampo(id, msg) {
    var el = $("e-" + id); if (el) { el.textContent = msg || ""; el.classList.toggle("on", !!msg); }
    var c = $(id); if (c) c.setAttribute("aria-invalid", msg ? "true" : "false");
  }
  var IDS = { nome: "a-nome", pergunta: "a-pergunta", data: "a-data", hora: "a-hora", cidade: "a-cidade", email: "a-email", aceite: "a-aceite" };

  /* Autocompletar da cidade: a lista dos municípios do IBGE ("Pelotas, RS") só carrega quando a pessoa chega no campo. */
  var cidades = null;
  function iniciarCidades() {
    var campo = $("a-cidade"), dl = $("a-cidades");
    if (!campo || !dl) return;
    var carregando = false;
    function carregar() {
      if (cidades || carregando) return;
      carregando = true;
      fetch("/ativos/cidades.json").then(function (r) { return r.json(); }).then(function (l) { cidades = l; sugerir(); }, function () { carregando = false; });
    }
    function sugerir() {
      dl.textContent = "";
      sugerirCidades(campo.value, cidades, 8).forEach(function (c) { var o = document.createElement("option"); o.value = c; dl.appendChild(o); });
    }
    campo.addEventListener("focus", carregar);
    campo.addEventListener("input", function () { carregar(); sugerir(); });
    $("a-opcional").addEventListener("toggle", function () { if (this.open) carregar(); });
  }

  function valores() {
    return { nome: $("a-nome").value, pronuncia: $("a-pron").value.trim(), email: $("a-email").value, data: $("a-data").value,
      hora: $("a-hora").value, cidade: $("a-cidade").value, pergunta: $("a-pergunta").value,
      aceite: $("a-aceite").checked, novidades_email: $("a-novidades").checked };
  }

  function utm() {
    var o = {}, ok = /^[A-Za-z0-9._\-]{1,80}$/;
    ["utm_source", "utm_medium", "utm_campaign", "utm_content"].forEach(function (k) { var v = (query.get(k) || "").trim(); if (ok.test(v)) o[k] = v; });
    return o;
  }

  function aparelho() {
    var a = ler(CHAVE_APARELHO);
    if (!a || !/^[A-Za-z0-9_\-]{16,64}$/.test(a)) {
      var b = new Uint8Array(32); (raiz.crypto || {}).getRandomValues ? raiz.crypto.getRandomValues(b) : b.forEach(function (_, i) { b[i] = Math.floor(Math.random() * 256); });
      a = aparelhoNovo(b); guardar(CHAVE_APARELHO, a);
    }
    return a;
  }

  /* Contador anônimo de etapas (ativos/metrica.js): só o nome da etapa, nunca o conteúdo. Cada nome conta 1 vez
     por página aberta. Passos: p1-viu, p1-tema-<tema>, p1-ok, p2-ok (+ p2-com-hora, p2-com-cidade), p3-cartas,
     p3-virou-1…3, p3-ok, p4-email, clicou-enviar, enviou, resp-<tipo>, sorteio-<tipo>, erro-<campo>, voltou-<n>. */
  function etapa(nome) { try { if (raiz.OCA_ETAPA) raiz.OCA_ETAPA(nome); } catch (e) { /* nunca quebra a página */ } }
  function medirFormulario() {
    var f = $("form-amostra");
    if (!f) return;
    f.addEventListener("focusin", function () { etapa("comecou"); });
    f.addEventListener("input", function () { etapa("digitou"); });
    $("a-email").addEventListener("input", function () { etapa("p4-email"); });
    if (raiz.IntersectionObserver) {
      var io = new IntersectionObserver(function (ents) {
        ents.forEach(function (en) { if (en.isIntersecting) { etapa("p1-viu"); io.disconnect(); } });
      });
      io.observe($("f1"));
    }
  }

  var turnstileToken = "", turnstileIniciado = false;
  function iniciarTurnstile() {
    if (!CFG.TURNSTILE_SITEKEY || turnstileIniciado) return;
    turnstileIniciado = true;
    var s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; s.async = true;
    s.onload = function () {
      raiz.turnstile.render("#turnstile", { sitekey: CFG.TURNSTILE_SITEKEY, callback: function (t) { turnstileToken = t; } });
    };
    document.head.appendChild(s);
  }

  /* Os títulos com {nome} (textos do Antigravity) */
  function preencherNome() {
    var n = ($("a-nome").value || "").trim().split(/\s+/)[0] || "";
    Array.prototype.forEach.call(document.querySelectorAll("#form-amostra [data-modelo]"), function (h) {
      var m = h.getAttribute("data-modelo");
      if (!h.getAttribute("data-sem-nome")) h.setAttribute("data-sem-nome", h.textContent);
      h.textContent = n ? m.replace("{nome}", n) : h.getAttribute("data-sem-nome");
    });
  }

  function irPasso(n, foco) {
    passoAtual = n;
    [1, 2, 3, 4].forEach(function (i) { $("f" + i).hidden = i !== n; });
    $("f-hero").hidden = n !== 1;
    $("f-passo-txt").textContent = "Passo " + n + " de 4";
    $("f-barra").style.width = (n * 25) + "%";
    preencherNome();
    if (n === 4) iniciarTurnstile();
    mostrar("t-form");
    var alvo = foco ? $(foco) : (n === 1 ? $("f-hero") : $("f" + n)).querySelector(".f-titulo");
    if (alvo) { if (!foco) alvo.setAttribute("tabindex", "-1"); alvo.focus({ preventScroll: true }); }
  }

  function mostrarErros(erros, campos) {
    campos.forEach(function (k) { if (IDS[k]) erroCampo(IDS[k], erros[k] || ""); });
    var primeiro = campos.filter(function (k) { return erros[k]; })[0];
    if (primeiro) {
      etapa("erro-" + primeiro.replace(/_/g, "-"));
      if (primeiro === "hora" || primeiro === "cidade") $("a-opcional").open = true;
      $(IDS[primeiro]).focus();
    }
    return !primeiro;
  }

  /* O aviso só aparece com UM dos dois opcionais preenchido (os dois em branco é escolha válida, não erro). */
  function atualizarSemMapa() { var v = valores(); $("a-semmapa").hidden = !!(v.hora || "").trim() === !!(v.cidade || "").trim(); }
  /* "Pronúncia diferente?" só depois que a pessoa começa a escrever o nome */
  function atualizarPron() { $("f1-pron").hidden = !$("a-nome").value.trim() && !$("a-pron").value.trim(); }

  /* passo 1: tema → pergunta pronta e editável */
  function escolherTema(b) {
    Array.prototype.forEach.call(document.querySelectorAll(".tema"), function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
    var campo = $("a-pergunta"), pronta = b.getAttribute("data-pergunta");
    $("campo-pergunta").hidden = false;
    var anterior = campo.getAttribute("data-pronta") || "";
    if (pronta) { if (!campo.value.trim() || campo.value === anterior) campo.value = pronta; }
    else if (campo.value === anterior) campo.value = "";
    campo.setAttribute("data-pronta", pronta);
    $("a-cont").textContent = campo.value.length + "/200";
    erroCampo("a-pergunta", "");
    etapa("p1-tema-" + b.getAttribute("data-tema"));
    if (!pronta) campo.focus();
    else if (!$("a-nome").value.trim()) $("a-nome").focus();
  }

  function passo1() {
    var v = valores();
    if (!(v.pergunta || "").trim()) $("campo-pergunta").hidden = false;
    if (!mostrarErros(validar(v, undefined, cidades, 1), CAMPOS_DO_PASSO[1])) return;
    etapa("p1-ok");
    irPasso(2);
  }

  function lerReserva() { try { return JSON.parse(ler(CHAVE_RESERVA) || "null"); } catch (e) { return null; } }

  /* passo 2 → sorteio no servidor (ou as cartas já tiradas para a mesma pergunta) → passo 3 */
  function passo2() {
    if (enviando) return;
    var v = valores();
    $("f2-erro").hidden = true;
    if (!mostrarErros(validar(v, undefined, cidades, 2), CAMPOS_DO_PASSO[2])) return;
    etapa("p2-ok"); if (v.hora) etapa("p2-com-hora"); if (v.cidade.trim()) etapa("p2-com-cidade");
    var r = lerReserva();
    if (reservaServe(r, v.pergunta)) { reserva = r; abrirCartas(); return; }
    enviando = true;
    var btn = $("f2-ok"), txt = btn.textContent; btn.disabled = true; btn.textContent = "Sorteando…";
    post("/amostra/sorteio", corpoSorteio(v, aparelho(), $("a-site").value)).then(function (resp) {
      enviando = false; btn.disabled = false; btn.textContent = txt;
      if (resp.status === 200 && resp.json.ok) {
        etapa("sorteio-ok");
        reserva = { reserva: resp.json.reserva, expira_em: resp.json.expira_em, cartas: resp.json.cartas, semente: resp.json.semente,
          sorteio_url: resp.json.sorteio_url, pergunta: chavePergunta(v.pergunta) };
        guardar(CHAVE_RESERVA, JSON.stringify(reserva));
        abrirCartas(); return;
      }
      var c = classificarErro(resp.status, resp.json);
      etapa("sorteio-" + c.tipo.replace(/_/g, "-"));
      if (tratarRecusa(c, resp)) return;
      var e = $("f2-erro");
      e.textContent = resp.json.mensagem || (c.tipo === "rede" ? MSG_REDE : MSG_GENERICA);
      e.hidden = false;
    });
  }

  /* passo 3: as cartas viradas para baixo; a pessoa toca e vira */
  function abrirCartas() {
    viradas = 0;
    var box = $("f-cartas");
    box.textContent = "";
    reserva.cartas.forEach(function (c) { box.appendChild(cartaBotao(c, function (virou) {
      if (!virou) return;
      viradas++; etapa("p3-virou-" + Math.min(3, viradas));
      if (box.querySelectorAll(".carta.virada").length === reserva.cartas.length) { $("f3-depois").hidden = false; $("f3-ok").classList.add("pulsa"); }
    })); });
    $("f3-depois").hidden = true; $("f3-ok").classList.remove("pulsa");
    var a = $("f-link-sorteio"), ok = reserva.sorteio_url && /^\/sorteio\/\?seed=[0-9a-f]{8,64}$/.test(reserva.sorteio_url);
    if (ok) a.href = reserva.sorteio_url;
    $("f-sorteio-nota").hidden = !ok;
    etapa("p3-cartas");
    irPasso(3);
  }

  /* Recusas comuns ao sorteio e ao envio. Devolve true se já mostrou algo. */
  function tratarRecusa(c, r) {
    var msg = r.json.mensagem;
    if (c.tipo === "crise") { $("a-pergunta").value = ""; guardar(CHAVE_RESERVA, null); reserva = null; crise(c.telefones); return true; }
    if (c.tipo === "ja_fez") {
      var t = ler(CHAVE_TOKEN);
      if (t) { history.replaceState(null, "", "/amostra/#t=" + t); abrirProgresso(t, null); }
      else aviso("Você já fez a sua prévia", msg || "A prévia grátis é 1 por pessoa e já foi usada neste mapa, e-mail ou aparelho. Se fez aqui, abra o link que guardou.", true);
      return true;
    }
    if (c.tipo === "fechado") { aviso(r.json.erro === "dia" ? "As prévias de hoje acabaram" : "Prévias em pausa", (msg || "Voltamos em breve.") + (c.volta_em && (msg || "").indexOf(c.volta_em) < 0 ? " Volte " + c.volta_em + "." : ""), true); return true; }
    if (c.tipo === "reserva") {
      guardar(CHAVE_RESERVA, null); reserva = null;
      irPasso(2); var e = $("f2-erro"); e.textContent = msg || "Suas cartas expiraram. Sorteie novamente."; e.hidden = false; return true;
    }
    if (c.tipo === "campo" && CAMPO_ID[c.campo]) {
      var n = PASSO_DO_CAMPO[c.campo] || passoAtual, id = CAMPO_ID[c.campo];
      if (n !== passoAtual) irPasso(n, id);
      if (id === "a-hora" || id === "a-cidade") $("a-opcional").open = true;
      erroCampo(id, msg || "Confira este campo."); $(id).focus();
      if (c.campo === "pergunta" || c.campo === "nome") { guardar(CHAVE_RESERVA, null); reserva = null; }
      return true;
    }
    return false;
  }

  function enviarForm(ev) {
    ev.preventDefault();
    if (passoAtual !== 4) { if (passoAtual === 1) passo1(); else if (passoAtual === 2) passo2(); else irPasso(4); return; }
    if (enviando) return;
    var v = valores(), erros = validar(v, undefined, cidades);
    $("f-erro").hidden = true;
    etapa("clicou-enviar");
    /* um campo de outro passo com problema (raro: a pessoa voltou e mexeu) leva ao passo dele */
    var outro = Object.keys(erros).filter(function (k) { return PASSO_DO_CAMPO[k] !== 4; })[0];
    if (outro) { etapa("erro-" + outro); irPasso(PASSO_DO_CAMPO[outro], IDS[outro]); erroCampo(IDS[outro], erros[outro]); return; }
    if (!mostrarErros(erros, CAMPOS_DO_PASSO[4])) return;
    if (!reservaServe(reserva, v.pergunta)) { guardar(CHAVE_RESERVA, null); reserva = null; passo2(); return; }
    etapa("enviou");
    enviando = true;
    var btn = $("a-enviar"), txt = btn.textContent; btn.disabled = true; btn.textContent = "Enviando…";
    var corpo = corpoPrevia(v, { reserva: reserva.reserva, aparelho: aparelho(), turnstile: turnstileToken, utm: utm(), site: $("a-site").value });
    post("/amostra", corpo).then(function (r) {
      enviando = false; btn.disabled = false; btn.textContent = txt;
      if (r.status === 200 && r.json.ok) {
        etapa("resp-ok");
        var completo = mapaCompleto(v);
        guardarAba(CHAVE_DADOS, { nome: v.nome.trim(), email: v.email.trim(), data: v.data, hora: completo ? v.hora : "", sem_hora: !completo, cidade: v.cidade.trim(), pergunta: v.pergunta.trim() });
        guardar(CHAVE_TOKEN, r.json.token); guardar(CHAVE_RESERVA, null);
        history.replaceState(null, "", "/amostra/#t=" + r.json.token);
        abrirProgresso(r.json.token, r.json);
        return;
      }
      var c = classificarErro(r.status, r.json);
      etapa("resp-" + c.tipo.replace(/_/g, "-"));
      if (tratarRecusa(c, r)) return;
      var e = $("f-erro");
      e.textContent = r.json.mensagem || (c.tipo === "rede" ? MSG_REDE : MSG_GENERICA);
      e.hidden = false; e.setAttribute("tabindex", "-1"); e.focus();
    });
  }

  function iniciarForm() {
    var f = $("form-amostra");
    f.addEventListener("submit", enviarForm);
    Array.prototype.forEach.call(document.querySelectorAll(".tema"), function (b) { b.addEventListener("click", function () { escolherTema(b); }); });
    $("a-pergunta").addEventListener("input", function () { $("a-cont").textContent = this.value.length + "/200"; });
    $("f1-ok").addEventListener("click", passo1);
    $("f2-ok").addEventListener("click", passo2);
    $("f3-ok").addEventListener("click", function () { etapa("p3-ok"); irPasso(4); });
    Array.prototype.forEach.call(document.querySelectorAll(".f-voltar"), function (b) {
      b.addEventListener("click", function () { var n = +b.getAttribute("data-volta"); etapa("voltou-" + n); irPasso(n); });
    });
    ["a-hora", "a-cidade"].forEach(function (id) { $(id).addEventListener("input", atualizarSemMapa); $(id).addEventListener("change", atualizarSemMapa); });
    /* Enter no nome ou na data avança o passo (no celular, "ir" do teclado) */
    $("a-nome").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); passo1(); } });
    $("a-data").max = new Date().toISOString().slice(0, 10);
    $("a-nome").addEventListener("input", atualizarPron);
    atualizarSemMapa(); atualizarPron();
  }

  function crise(tels) {
    var ul = $("crise-tels"); ul.textContent = "";
    var rot = { "188": "CVV — gratuito, 24h (também por chat em ", "190": "Polícia Militar — risco imediato", "192": "SAMU — emergência de saúde" };
    tels.forEach(function (n) {
      var li = document.createElement("li"), a = document.createElement("a");
      a.href = "tel:" + n; a.textContent = n; a.className = "crise-num";
      li.appendChild(a); li.appendChild(document.createTextNode(" " + (rot[n] || "")));
      if (n === "188") {   /* o 188 leva também ao chat do CVV (o parágrafo que repetia os 3 números saiu) */
        var w = document.createElement("a"); w.href = "https://www.cvv.org.br"; w.rel = "noopener"; w.textContent = "cvv.org.br";
        li.appendChild(w); li.appendChild(document.createTextNode(")"));
      }
      ul.appendChild(li);
    });
    mostrar("t-crise");
  }

  /* ---------- progresso ---------- */
  var token = null, timer = null, falhas = 0, ultimo = null, expirou = false;
  var partes = [], parteAtual = 0, finalUrl = "", trocouFonte = false;

  function montarPassos() {
    var ol = $("passos"); ol.textContent = "";
    MARCOS.forEach(function (p, i) {
      var li = document.createElement("li"); li.id = "p" + (i + 1);
      li.innerHTML = '<span class="p-marca" aria-hidden="true"></span><span class="p-txt"></span>';
      ol.appendChild(li);
    });
  }

  function abrirProgresso(t, criada) {
    token = t; falhas = 0; expirou = false; partes = []; parteAtual = 0; finalUrl = ""; ultimo = null;
    $("a-link-guardar").value = location.origin + "/amostra/#t=" + t;
    mostrar("t-prog");
    if (criada) renderCartas(criada.cartas || [], criada.sorteio_url);
    consultar();
  }

  function proxima(ms) { clearTimeout(timer); timer = setTimeout(consultar, ms); }

  function consultar() {
    clearTimeout(timer);
    post("/amostra/estado", { token: token }).then(function (r) {
      if (r.status === 410 || (r.json && r.json.erro === "expirada")) {
        guardar(CHAVE_TOKEN, null); history.replaceState(null, "", "/amostra/");
        aviso("Esta prévia expirou", r.json.mensagem || "As prévias ficam no ar por 7 dias. O vídeo e os dados já foram apagados.", true); return;
      }
      if (r.status === 404 || r.status === 400) {
        guardar(CHAVE_TOKEN, null); history.replaceState(null, "", "/amostra/");
        aviso("Prévia não encontrada", "O link está incompleto ou expirou. Você pode fazer uma nova prévia pelo formulário.", true); return;
      }
      if (r.status !== 200 || !r.json.ok) {
        falhas++;
        $("p-rede").hidden = falhas < 2;
        proxima(Math.min(30000, 3000 * (falhas + 1))); return;
      }
      falhas = 0; $("p-rede").hidden = true;
      renderEstado(r.json);
      var e = r.json;
      if (e.etapa === "erro") return;
      if (e.etapa === "pronto") { if (e.cupom && e.cupom.estado === "recebido") proxima(60000); return; }
      proxima(document.hidden ? 10000 : (e.servidor === "sem_servico" ? 15000 : 3000));
    });
  }

  function renderEstado(e) {
    ultimo = e;
    var passo = passoDe(e), erro = e.etapa === "erro";
    $("p-nome").textContent = e.nome || "";
    $("p-pergunta").textContent = e.pergunta || "";
    $("p-codigo").textContent = e.codigo || "";
    $("bloco-codigo").hidden = !e.codigo;
    var pronto = e.etapa === "pronto";
    $("p-titulo").textContent = erro ? "Não deu certo desta vez" : pronto ? (e.nome ? e.nome + ", seu vídeo está pronto" : "Seu vídeo está pronto") : (e.nome ? e.nome + ", preparando o seu vídeo" : "Preparando o seu vídeo");
    $("quadro-passos").hidden = pronto;
    var marco = erro ? marcoDe(ultimoPasso) : marcoDe(passo);
    MARCOS.forEach(function (m, i) {
      var n = i + 1, li = $("p" + n);
      var estado = erro ? (n < marco ? "feito" : "pendente") : n < marco ? "feito" : n === marco ? "atual" : "pendente";
      li.className = estado;
      li.setAttribute("aria-current", estado === "atual" ? "step" : "false");
      li.querySelector(".p-txt").textContent = rotulo(n, e);
    });
    if (!erro) ultimoPasso = passo;
    var tempo = tempoTexto(e.tempo_estimado_s);
    $("p-dica").textContent = !pronto && !erro && marco <= MARCOS.length ? MARCOS[marco - 1][2] : "";
    $("p-tempo").textContent = !pronto && !erro && tempo ? "Tempo estimado: " + tempo + "." : "";
    $("p-frio").hidden = !(e.etapa === "ligando_servidor" || e.servidor === "ligando" || e.servidor === "desligado") || pronto || erro;
    $("p-semservico").hidden = e.servidor !== "sem_servico" || pronto || erro;
    $("roda").classList.toggle("parada", pronto || erro);
    $("p-erro").hidden = !erro;
    if (erro) {
      var er = e.erro || {};
      $("p-erro-texto").textContent = er.mensagem || "Algo falhou no nosso estúdio.";
      $("p-erro-nova").hidden = !er.pode_tentar_de_novo;
      guardar(CHAVE_TOKEN, er.pode_tentar_de_novo ? null : ler(CHAVE_TOKEN));
    }
    renderCartas(e.cartas || [], e.sorteio_url);
    renderTexto(e.texto || []);
    renderVideo(e);
    $("t-pronto").hidden = !pronto;
    if (pronto) { renderCupom(e); renderConversao(e); preparar(); }
  }
  var ultimoPasso = 1;

  /* ---------- cartas ---------- */
  /* Uma carta virada para baixo, que vira com um toque (passo 3 do formulário e tela da prévia). */
  function cartaBotao(c, aoVirar) {
    var b = document.createElement("button");
    b.type = "button"; b.className = "carta"; b.setAttribute("aria-pressed", "false");
    b.setAttribute("aria-label", "Virar a carta: " + (c.posicao_rotulo || ""));
    var inv = c.orientacao === "invertida";
    b.innerHTML = '<span class="carta-int"><span class="carta-costas"><span class="carta-rot"></span><span class="carta-estrela" aria-hidden="true">✦</span><span class="carta-dica">Toque para virar</span></span>' +
      '<span class="carta-frente"><span class="carta-pos"></span><strong class="carta-nome"></strong><span class="carta-ori"></span></span></span>';
    b.querySelector(".carta-rot").textContent = c.posicao_rotulo || "";
    b.querySelector(".carta-pos").textContent = c.posicao_rotulo || "";
    b.querySelector(".carta-nome").textContent = c.nome || "";
    b.querySelector(".carta-ori").textContent = inv ? "invertida" : "direita";
    b.addEventListener("click", function () {
      var v = b.classList.toggle("virada");
      b.setAttribute("aria-pressed", v ? "true" : "false");
      b.setAttribute("aria-label", v ? c.posicao_rotulo + ": " + c.nome + ", " + (inv ? "invertida" : "direita") : "Virar a carta: " + c.posicao_rotulo);
      if (aoVirar) aoVirar(v);
    });
    return b;
  }
  var cartasKey = "";
  function renderCartas(cartas, sorteioUrl) {
    var k = JSON.stringify(cartas);
    $("bloco-cartas").hidden = !cartas.length;
    if (!cartas.length || k === cartasKey) return;
    cartasKey = k;
    var box = $("cartas"); box.textContent = "";
    /* a pessoa já virou as cartas no passo 3: aqui elas chegam de frente (ainda dá para virar de novo) */
    cartas.forEach(function (c) { var b = cartaBotao(c); b.click(); box.appendChild(b); });
    var a = $("link-sorteio");
    if (sorteioUrl && /^\/sorteio\/\?seed=[0-9a-f]{8,64}$/.test(sorteioUrl)) { a.href = sorteioUrl; a.hidden = false; } else a.hidden = true;
  }

  /* ---------- texto ---------- */
  var textoKey = "";
  function renderTexto(falas) {
    $("bloco-texto").hidden = !falas.length;
    var k = JSON.stringify(falas);
    if (!falas.length || k === textoKey) return;
    textoKey = k;
    var box = $("texto-falas"); box.textContent = "";
    falas.forEach(function (f) {
      var p = document.createElement("p"), q = document.createElement("strong");
      q.textContent = (f.quem === "tales" ? "Tales" : f.quem === "lira" ? "Lira" : f.quem || "") + ": ";
      p.appendChild(q); p.appendChild(document.createTextNode(f.texto || "")); box.appendChild(p);
    });
  }

  /* ---------- vídeo ---------- */
  function renderVideo(e) {
    var v = $("video");
    var lista = e.final && e.final.url ? [{ url: e.final.url, duracao_s: e.final.duracao_s, final: true }]
      : (e.partes || []).slice().sort(function (a, b) { return a.n - b.n; });
    $("bloco-video").hidden = !lista.length;
    if (!lista.length) return;
    var tinhaFinal = !!finalUrl;
    partes = lista; finalUrl = e.final && e.final.url ? e.final.url : "";
    var estaTocando = v.currentSrc && !v.paused && !v.ended;
    if (!v.getAttribute("data-fonte")) { v.src = lista[0].url; v.setAttribute("data-fonte", "1"); parteAtual = 0; }
    else if (!estaTocando && !tinhaFinal && finalUrl && v.currentTime < 1) { v.src = finalUrl; parteAtual = 0; }   /* final pronto e ninguém assistindo ainda */
    var tot = lista.length, total = lista[0].total || tot;
    $("video-legenda").textContent = finalUrl ? "" : "Parte " + (parteAtual + 1) + " de " + total + (tot < total ? " · o restante está chegando" : "");
    $("video-legenda").hidden = !!finalUrl;
    $("v-baixar").hidden = !finalUrl;
  }

  function aoTerminar() {
    if (finalUrl || parteAtual + 1 >= partes.length) return;
    var v = $("video"); parteAtual++; v.src = partes[parteAtual].url; v.play().catch(function () {});
    $("video-legenda").textContent = "Parte " + (parteAtual + 1) + " de " + (partes[0].total || partes.length);
  }

  /* Os links assinados valem 15 min: se der erro ao tocar, pede o estado de novo e retoma de onde estava. */
  function aoFalhar() {
    var v = $("video"), t = v.currentTime || 0, tocava = !v.paused;
    if (!token) return;
    post("/amostra/estado", { token: token }).then(function (r) {
      if (r.status !== 200 || !r.json.ok) return;
      ultimo = r.json;
      var e = r.json, lista = e.final && e.final.url ? [e.final] : (e.partes || []).slice().sort(function (a, b) { return a.n - b.n; });
      var item = e.final && e.final.url ? lista[0] : lista[Math.min(parteAtual, lista.length - 1)];
      if (!item) return;
      partes = lista; finalUrl = e.final && e.final.url ? e.final.url : "";
      v.src = item.url; v.currentTime = t; if (tocava) v.play().catch(function () {});
    });
  }

  function renovarEAbrir(url, aoAbrir) {
    /* links expiram: antes de baixar, pega um novo */
    return post("/amostra/estado", { token: token }).then(function (r) {
      var e = r.status === 200 && r.json.ok ? r.json : ultimo;
      var u = aoAbrir(e) || url; return u;
    });
  }

  function baixar(chave, nomeArq) {
    /* download_url vem com Content-Disposition: attachment (baixa mesmo de outro domínio); url é para tocar/compartilhar */
    renovarEAbrir("", function (e) { return e && e[chave] && (e[chave].download_url || e[chave].url); }).then(function (u) {
      if (!u) return;
      var a = document.createElement("a"); a.href = u; a.download = nomeArq; a.rel = "noopener"; a.target = "_blank";
      document.body.appendChild(a); a.click(); a.remove();
    });
  }

  /* ---------- compartilhar (vídeo e corte dos Stories) ---------- */
  var LINHA_PUBLI = "#publi · ganhei uma leitura de @oceuavisa";
  function textoDoPost(url) {
    return "Ganhei uma prévia de graça do @oceuavisa: uma pergunta para 2027, respondida em vídeo pela Lira e pelo Tales.\n" + LINHA_PUBLI + "\n" + url;
  }
  /* O arquivo é buscado antes do clique (Safari só deixa compartilhar logo depois do toque). Só onde o navegador sabe
     compartilhar arquivo; no desktop sem isso nem baixa à toa. */
  var arquivoCache = { chave: "", promessa: null };
  /* A folha de compartilhar do sistema só vale no celular/tablet (toque): no computador ela não leva ao Instagram
     (o macOS e o Windows oferecem Mail, AirDrop…), então lá abre o painel com o passo a passo. */
  function ehToque() { try { return !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches); } catch (e) { return false; } }
  function sabeArquivo() { return !!(navigator.canShare && typeof File === "function" && ehToque()); }
  function buscarArquivo(chave, nome) {
    if (arquivoCache.chave === chave && arquivoCache.promessa) return arquivoCache.promessa;
    arquivoCache.chave = chave;
    arquivoCache.promessa = renovarEAbrir("", function (e) { return e && e[chave] && e[chave].url; }).then(function (u) {
      if (!u) return null;
      return fetch(u).then(function (r) { if (!r.ok) throw new Error("http"); return r.blob(); }).then(function (b) { return new File([b], nome, { type: "video/mp4" }); });
    }).catch(function () { arquivoCache.promessa = null; return null; });
    return arquivoCache.promessa;
  }
  function chaveDoCorte() { return ultimo && ultimo.stories && ultimo.stories.url ? ["stories", "previa-stories.mp4"] : ["final", "previa-o-ceu-avisa.mp4"]; }
  function preparar() { if (sabeArquivo() && ultimo && ultimo.etapa === "pronto") { var c = chaveDoCorte(); buscarArquivo(c[0], c[1]); } }

  /* Copia a legenda e abre a folha SÓ com o arquivo: com text/url junto o iOS (e às vezes o Android) esconde o Instagram
     ou descarta o vídeo. Depois da folha, um aviso diz o que colar. */
  function copiarTexto(t) {
    try { return navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(t).then(function () { return true; }, function () { return false; }) : Promise.resolve(false); }
    catch (e) { return Promise.resolve(false); }
  }
  function avisoPosCompartilhar(chave, copiou) {
    var el = $(chave === "stories" ? "s-copiado" : "v-copiado");
    var t = chave === "stories"
      ? (copiou ? "Legenda copiada: cole nos Stories, marque @oceuavisa, mantenha o #publi e deixe no ar por 12 horas." : "Nos Stories, marque @oceuavisa, mantenha o #publi e deixe no ar por 12 horas.")
      : (copiou ? "Legenda copiada: cole nos Stories e marque @oceuavisa." : "Nos Stories, marque @oceuavisa na legenda.");
    el.textContent = t; el.hidden = false;
  }
  async function compartilhar() {
    var c = chaveDoCorte(), url = location.origin + "/amostra/", texto = textoDoPost(url);
    if (sabeArquivo()) {
      var f = await buscarArquivo(c[0], c[1]);
      try {
        if (f && navigator.canShare({ files: [f] })) {
          /* a cópia começa no toque e o share vem logo depois (a ativação do toque ainda vale) */
          var copiou = await Promise.race([copiarTexto(texto), new Promise(function (r) { setTimeout(function () { r(false); }, 400); })]);
          avisoPosCompartilhar(c[0], copiou);
          await navigator.share({ files: [f] }); return;
        }
      } catch (e) { if (e && e.name === "AbortError") return; /* a pessoa fechou a folha: não é erro */ }
    }
    abrirPainel(c[0], c[1], texto);
  }

  function qrDe(url) {
    var box = $("pp-qr"); box.textContent = "";
    if (typeof qrcode !== "function") return;
    try { var q = qrcode(0, "M"); q.addData(url); q.make(); box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); } catch (e) { /* sem QR: o resto do painel funciona */ }
  }
  function abrirPainel(chave, nome, texto) {
    var d = $("painel-post");
    $("pp-texto").value = texto; $("pp-copiado").textContent = "";
    qrDe(location.origin + "/amostra/#t=" + token);
    $("pp-baixar").onclick = function () { baixar(chave, nome); };
    $("pp-copiar").onclick = function () {
      var t = $("pp-texto");
      (navigator.clipboard ? navigator.clipboard.writeText(t.value) : Promise.reject()).then(function () { $("pp-copiado").textContent = "Legenda copiada."; },
        function () { t.focus(); t.select(); $("pp-copiado").textContent = "Selecionado: use Ctrl+C ou Cmd+C."; });
    };
    if (d.showModal) { if (!d.open) d.showModal(); } else d.setAttribute("open", "");
  }

  /* ---------- fim da prévia: leitura completa (E8) ---------- */
  var FORCAR_VENDA = local && query.get("pix") === "1";
  function renderConversao(e) {
    var venda = FORCAR_VENDA || (CFG.PIX_LIGADO === true && CFG.MODO === "aberta");
    $("bloco-conversao").hidden = !venda;
    $("conv-texto").textContent = "3 perguntas, mapa, trânsitos de 6 meses, vídeo e PDF" + (CFG.PRECO_VENDA ? " por " + CFG.PRECO_VENDA : "") + ". Já levamos seus dados para o pedido.";
  }

  function irParaLeitura() {
    /* o cupom do Stories é secreto: chega só no e-mail, a página não o conhece (08/12/2026) */
    guardarAba(CHAVE_PREENCHE, preenchimento(lerAba(CHAVE_DADOS), ultimo, ""));
    location.href = "/leitura/" + (query.get("pix") === "1" && local ? "?pix=1" : "") + "#form";
  }

  /* ---------- corte para Stories e cupom ---------- */
  function renderCupom(e) {
    var temStories = !!(e.stories && e.stories.url);
    $("bloco-stories").hidden = !temStories;
    $("s-codigo").textContent = e.codigo || "";
    var c = e.cupom, form = $("form-cupom"), st = $("cupom-estado");
    form.hidden = !!c; st.hidden = !c;
    if (c) {
      var t = "";
      if (c.estado === "recebido") t = "Pedido recebido (" + (c.instagram || "seu @") + "). Conferimos 2x por dia — volte a esta página para ver o status (não mandamos direct).";
      else if (c.estado === "confirmado") t = "Confirmado! Enviamos seu cupom da leitura completa grátis para o e-mail da prévia. Confira também spam e Promoções.";
      else if (c.estado === "negado") t = "Não conseguimos confirmar seu Story" + (c.motivo ? ": " + c.motivo + "." : ".") + " Se foi engano, escreva para oceuavisa@gmail.com com o seu código.";
      $("cupom-texto").textContent = t;
      var cod = $("cupom-cod"); cod.hidden = true; cod.textContent = "";
      $("cupom-regra").textContent = c.regra || "";
      $("cupom-regra").hidden = !c.regra;
    }
  }

  function enviarCupom(ev) {
    ev.preventDefault();
    var ig = normalizarInstagram($("c-ig").value), er = $("e-c-ig");
    if (!ig) { er.textContent = "Escreva só seu usuário do Instagram (ex.: @maria.silva)."; er.classList.add("on"); $("c-ig").setAttribute("aria-invalid", "true"); $("c-ig").focus(); return; }
    er.classList.remove("on"); $("c-ig").setAttribute("aria-invalid", "false"); $("c-erro").hidden = true;
    var b = $("c-enviar"); b.disabled = true; b.textContent = "Enviando…";
    post("/amostra/cupom", { token: token, codigo: (ultimo && ultimo.codigo) || "", instagram: ig }).then(function (r) {
      b.disabled = false; b.textContent = "Enviar meu @";
      if (r.status === 200 && r.json.ok) { renderCupom(Object.assign({}, ultimo, { cupom: r.json.cupom })); ultimo.cupom = r.json.cupom; proxima(60000); return; }
      var m = r.json.mensagem || (r.status === 0 ? MSG_REDE : "Não foi possível registrar agora. Tente de novo.");
      $("c-erro").textContent = m; $("c-erro").hidden = false;
    });
  }

  /* ---------- início ---------- */
  function iniciar() {
    montarPassos();
    iniciarForm();
    $("video").addEventListener("ended", aoTerminar);
    $("video").addEventListener("error", aoFalhar);
    $("v-baixar").addEventListener("click", function () { baixar("final", "previa-o-ceu-avisa.mp4"); });
    $("v-compartilhar").addEventListener("click", compartilhar);
    $("conv-comprar").addEventListener("click", irParaLeitura);
    $("s-baixar").addEventListener("click", function () { baixar("stories", "previa-stories.mp4"); });
    $("s-compartilhar").addEventListener("click", compartilhar);
    $("form-cupom").addEventListener("submit", enviarCupom);
    function copiarLink(ok, txtOk) {
      var i = $("a-link-guardar"); i.select();
      (navigator.clipboard ? navigator.clipboard.writeText(i.value) : Promise.reject()).then(function () { $(ok).textContent = txtOk; }, function () { document.execCommand && document.execCommand("copy"); $(ok).textContent = "Link selecionado: copie agora."; });
    }
    $("a-link-copiar").addEventListener("click", function () { copiarLink("a-link-ok", "Link copiado."); });
    $("p-copiar-link").addEventListener("click", function () { copiarLink("p-link-ok", "Link copiado (vale por 7 dias)."); });
    $("p-erro-nova").addEventListener("click", function () { clearTimeout(timer); history.replaceState(null, "", "/amostra/"); irPasso(1); });
    $("aviso-voltar").addEventListener("click", function () { history.replaceState(null, "", "/amostra/"); irPasso(1); });
    $("crise-voltar").addEventListener("click", function () { irPasso(1, "a-pergunta"); });
    document.addEventListener("visibilitychange", function () { if (!document.hidden && token && ultimo && ultimo.etapa !== "pronto" && ultimo.etapa !== "erro") proxima(300); });

    if (!BASE || ANTES_DA_ABERTURA) {
      if (ANTES_DA_ABERTURA) { $("fechada-texto").textContent = "A prévia grátis abre em " + quando(ABRE) + ". Volte para fazer sua pergunta sobre 2027 e assistir à resposta em vídeo."; }
      else { $("fechada-texto").textContent = "A prévia grátis ainda não está no ar. Volte em breve para fazer sua pergunta sobre 2027."; }
      if (ANTES_DA_ABERTURA) iniciarContagem();
      mostrar("t-fechada"); raiz.scrollTo(0, 0);
      return;
    }
    iniciarCidades();
    var t = tokenDoHash(location.hash) || ler(CHAVE_TOKEN);
    if (t) { etapa("ja-tinha-link"); abrirProgresso(t, null); return; }
    irPasso(1); raiz.scrollTo(0, 0);
    medirFormulario();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar); else iniciar();
})(typeof window !== "undefined" ? window : globalThis);
