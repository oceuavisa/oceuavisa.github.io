/* Prévia grátis "Uma pergunta para 2027" (E5): a página /amostra/.
   Contrato da API: ferramentas/leitura/aws/AMOSTRA-CONTRATO.md (Lambda `oceuavisa-amostra`).
     POST {AMOSTRA_URL}/amostra         cria a prévia (200 / 409 / 422 crise / 429 / 503 …)
     POST {AMOSTRA_URL}/amostra/estado  {token}, consultado a cada 3 s
     POST {AMOSTRA_URL}/amostra/cupom   {token, codigo, instagram}  (cupom D14 dos Stories)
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
  var DICAS = {
    recebido: "Já guardamos o seu pedido.",
    ligando_servidor: "O estúdio dorme para não gastar à toa. Acordar leva até uns 7 minutos, só na primeira prévia do dia.",
    na_fila: "As cartas são sorteadas por um programa, nunca pela IA. Você pode conferir o sorteio depois.",
    mapa: "O céu do momento em que você nasceu, calculado com efemérides.",
    transitos: "O que os planetas vão fazer com o seu mapa até o meio de 2027.",
    roteiro: "A Lira e o Tales escrevem a resposta para a sua pergunta, chamando você pelo nome.",
    conferindo: "Uma última leitura do texto, para não escapar nada que não deva.",
    voz: "As vozes são geradas por IA, falando o seu nome.",
    video: "A cada parte pronta, o vídeo já começa a tocar aqui embaixo.",
    pronto: "Boa leitura."
  };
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
    if (!ufs.length) return "Não achei essa cidade. Confira a grafia e escolha na lista que aparece enquanto você escreve.";
    if (uf && ufs.indexOf(uf) < 0) return "Não achei essa cidade em " + uf + ". Ela existe em: " + ufs.join(", ") + ".";
    if (!uf && ufs.length > 1) return "Há mais de uma cidade com esse nome (" + ufs.join(", ") + "). Escreva com o estado, assim: " + texto.trim() + ", " + ufs[0] + ".";
    return null;
  }
  /* até `n` cidades cujo nome começa com o que a pessoa digitou (sem acento, sem caixa) */
  function sugerirCidades(texto, lista, n) {
    var q = semAcento(texto).replace(/[\s,\/\-]+[a-z]{2}$/, ""), out = [];
    if (q.length < 2 || !lista) return out;
    for (var i = 0; i < lista.length && out.length < (n || 8); i++) if (semAcento(lista[i]).indexOf(q) === 0) out.push(lista[i]);
    return out;
  }

  function validar(v, hoje, cidades) {
    var e = {};
    hoje = hoje || new Date();
    var nome = (v.nome || "").trim();
    if (!nome) e.nome = "Diga o seu primeiro nome. É assim que a Lira vai chamar você.";
    else if (!NOME.test(nome)) e.nome = "Use só letras (até 40), sem números nem símbolos.";
    if (!EMAIL.test((v.email || "").trim())) e.email = "Escreva um e-mail válido, como nome@exemplo.com.";
    var idade = idadeEm(v.data, hoje);
    if (idade === null) e.data = "Escolha o dia em que você nasceu.";
    else if (idade < 0 || idade > 120) e.data = "Confira o ano de nascimento.";
    else if (idade < 18) e.data = "A prévia é só para maiores de 18 anos.";
    if (!v.sem_hora && !/^\d{2}:\d{2}$/.test(v.hora || "")) e.hora = "Informe a hora ou marque \"Não sei a hora\".";
    var cidade = (v.cidade || "").trim();
    if (cidade.length < 2 || cidade.length > 80) e.cidade = "Escreva a cidade onde você nasceu, por exemplo Gravataí, RS.";
    else { var ec = checarCidade(cidade, cidades); if (ec) e.cidade = ec; }
    var p = (v.pergunta || "").trim();
    if (p.length < 6) e.pergunta = "Escreva a sua pergunta (pelo menos uma frase curta).";
    else if (p.length > 200) e.pergunta = "A pergunta pode ter até 200 caracteres.";
    if (!v.maior_18) e.maior_18 = "Marque que você tem 18 anos ou mais.";
    if (!v.ia_entretenimento) e.ia_entretenimento = "Marque que você entendeu que é conteúdo de IA, para reflexão e entretenimento.";
    if (!v.consentimento_previa) e.consentimento_previa = "Precisamos do seu aceite aos termos e ao uso dos dados para fazer a prévia.";
    return e;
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

  /* Rótulo de cada passo na tela de espera (a fila e a parte do vídeo mudam o texto). */
  function rotulo(i, e) {
    var base = PASSOS[i - 1][1];
    if (i === 3 && e && e.etapa === "na_fila" && e.fila && e.fila.posicao > 1)
      return "Esperando a sua vez: você é a " + e.fila.posicao + "ª da fila" + (e.fila.total ? " (de " + e.fila.total + ")" : "");
    if (i === 9 && e && e.etapa === "video" && e.partes && e.partes.length) {
      var t = e.partes[0].total || e.partes.length;
      return "Montando o vídeo, parte " + Math.min(e.partes.length + 1, t) + " de " + t;
    }
    return base;
  }

  /* Qual situação a página mostra, dado o status e o corpo de uma resposta de POST /amostra. */
  function classificarErro(status, j) {
    j = j || {};
    if (status === 0) return { tipo: "rede" };
    if (j.erro === "crise" || j.crise) return { tipo: "crise", telefones: j.telefones && j.telefones.length ? j.telefones : ["188", "190", "192"] };
    if (status === 409 && j.erro === "ja_fez") return { tipo: "ja_fez" };
    if (status === 503 && (j.erro === "dia" || j.erro === "pausado")) return { tipo: "fechado", volta_em: j.volta_em || "" };
    if (status === 429) return { tipo: "limite" };
    if (status === 403) return { tipo: "robo" };
    if (status === 422) return { tipo: "campo", campo: j.campo || "" };
    return { tipo: "outro" };
  }

  /* ---------- conversão para a leitura completa (E8) ----------
     Tudo depende só do config.js: com PIX_LIGADO true e MODO "aberta" o botão leva a /leitura/ com os dados
     preenchidos; senão vira "Me avise quando abrir" (lista de espera, com consentimento próprio). */
  var CHAVE_DADOS = "oca_previa_dados";        /* sessionStorage: os dados do formulário, só até fechar a aba */
  var CHAVE_PREENCHE = "oca_leitura_preenche"; /* sessionStorage: o que /leitura/ lê e apaga (ativos/preencher-da-previa.js) */
  function modoConversao(cfg, forcarVenda) {
    cfg = cfg || {};
    return forcarVenda || (cfg.PIX_LIGADO === true && cfg.MODO === "aberta") ? "venda" : "espera";
  }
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
  /* corpo de POST {LISTA_URL}/inscrever (lista.js): o e-mail da prévia, a caixa de consentimento própria e a origem */
  function corpoLista(email, consentimento, origem, isca) {
    return { email: String(email || "").trim(), maior18: true, consentimento: consentimento === true, novidades: false,
      origem: origem || {}, pagina: "/amostra/", site: isca || "" };
  }

  /* campo da API → id do campo no formulário */
  var CAMPO_ID = { nome: "a-nome", pronuncia: "a-pron", email: "a-email", nascimento: "a-data", data: "a-data", hora: "a-hora",
    cidade: "a-cidade", pergunta: "a-pergunta", menor: "a-data" };

  var API = { PASSOS: PASSOS, DICAS: DICAS, validar: validar, normalizarInstagram: normalizarInstagram, tokenDoHash: tokenDoHash,
    aparelhoNovo: aparelhoNovo, passoDe: passoDe, tempoTexto: tempoTexto, rotulo: rotulo, classificarErro: classificarErro,
    idadeEm: idadeEm, CAMPO_ID: CAMPO_ID, checarCidade: checarCidade, sugerirCidades: sugerirCidades,
    modoConversao: modoConversao, preenchimento: preenchimento, corpoLista: corpoLista, CHAVE_DADOS: CHAVE_DADOS, CHAVE_PREENCHE: CHAVE_PREENCHE };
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
    $("hero-amostra").hidden = id === "t-prog" || id === "t-crise" || id === "t-aviso";
    if ($("exemplo")) $("exemplo").hidden = $("hero-amostra").hidden;   /* exemplo (Lira, Tales, vídeo da Marina) só junto do topo */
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

  /* ---------- formulário ---------- */
  var enviando = false;
  function erroCampo(id, msg) {
    var el = $("e-" + id); if (el) { el.textContent = msg || ""; el.classList.toggle("on", !!msg); }
    var c = $(id); if (c) c.setAttribute("aria-invalid", msg ? "true" : "false");
  }
  var IDS = { nome: "a-nome", email: "a-email", data: "a-data", hora: "a-hora", cidade: "a-cidade", pergunta: "a-pergunta",
    maior_18: "a-18", ia_entretenimento: "a-ia", consentimento_previa: "a-consent" };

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
  }

  function valores() {
    return { nome: $("a-nome").value, pronuncia: $("a-pron").value.trim(), email: $("a-email").value, data: $("a-data").value,
      hora: $("a-hora").value, sem_hora: $("a-semhora").checked, cidade: $("a-cidade").value, pergunta: $("a-pergunta").value,
      maior_18: $("a-18").checked, ia_entretenimento: $("a-ia").checked, consentimento_previa: $("a-consent").checked,
      novidades_email: $("a-novidades").checked };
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

  var turnstileToken = "";
  function iniciarTurnstile() {
    if (!CFG.TURNSTILE_SITEKEY) return;
    var s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; s.async = true;
    s.onload = function () {
      raiz.turnstile.render("#turnstile", { sitekey: CFG.TURNSTILE_SITEKEY, callback: function (t) { turnstileToken = t; } });
    };
    document.head.appendChild(s);
  }

  function enviarForm(ev) {
    ev.preventDefault();
    if (enviando) return;
    var v = valores(), erros = validar(v, undefined, cidades);
    Object.keys(IDS).forEach(function (k) { erroCampo(IDS[k], erros[k] || ""); });
    $("f-erro").hidden = true;
    var primeiro = Object.keys(IDS).filter(function (k) { return erros[k]; })[0];
    if (primeiro) { $(IDS[primeiro]).focus(); return; }
    enviando = true;
    var btn = $("a-enviar"); btn.disabled = true; btn.textContent = "Enviando…";
    var corpo = { versao: "amostra-v1", nome: v.nome.trim(), pronuncia: v.pronuncia, email: v.email.trim(),
      nascimento: { data: v.data, hora: v.sem_hora ? "" : v.hora, cidade: v.cidade.trim() }, sem_hora: v.sem_hora,
      pergunta: v.pergunta.trim(),
      aceites: { maior_18: true, ia_entretenimento: true, consentimento_previa: true, novidades_email: v.novidades_email },
      aparelho: aparelho(), turnstile: turnstileToken, utm: utm(), site: $("a-site").value };
    post("/amostra", corpo).then(function (r) {
      enviando = false; btn.disabled = false; btn.textContent = "Ver a minha prévia";
      if (r.status === 200 && r.json.ok) {
        guardarAba(CHAVE_DADOS, { nome: v.nome.trim(), email: v.email.trim(), data: v.data, hora: v.sem_hora ? "" : v.hora, sem_hora: v.sem_hora, cidade: v.cidade.trim(), pergunta: v.pergunta.trim() });
        guardar(CHAVE_TOKEN, r.json.token);
        history.replaceState(null, "", "/amostra/#t=" + r.json.token);
        abrirProgresso(r.json.token, r.json);
        return;
      }
      var c = classificarErro(r.status, r.json), msg = r.json.mensagem;
      if (c.tipo === "crise") { $("a-pergunta").value = ""; crise(c.telefones); }
      else if (c.tipo === "ja_fez") {
        var t = ler(CHAVE_TOKEN);
        if (t) { history.replaceState(null, "", "/amostra/#t=" + t); abrirProgresso(t, null); }
        else aviso("Você já fez a sua prévia", msg || "A prévia é uma por pessoa, e esta já foi usada com o seu mapa, e-mail ou aparelho. Se você a fez neste aparelho, abra o link que guardou.", true);
      }
      else if (c.tipo === "fechado") aviso(r.json.erro === "dia" ? "As prévias de hoje acabaram" : "Prévias em pausa", (msg || "Voltamos em breve.") + (c.volta_em ? " Volte " + c.volta_em + "." : ""), true);
      else if (c.tipo === "campo" && IDS[c.campo] === undefined && CAMPO_ID[c.campo]) {
        var id = CAMPO_ID[c.campo]; erroCampo(id, msg || "Confira este campo."); $(id).focus();
      }
      else {
        var e = $("f-erro");
        e.textContent = msg || (c.tipo === "rede" ? "Não consegui falar com o servidor. Confira a sua internet e tente de novo." : "Algo deu errado. Tente de novo em alguns minutos.");
        e.hidden = false; e.focus && e.setAttribute("tabindex", "-1"); e.focus();
        if (c.tipo === "campo" && c.campo && CAMPO_ID[c.campo]) $(CAMPO_ID[c.campo]).setAttribute("aria-invalid", "true");
      }
    });
  }

  function crise(tels) {
    var ul = $("crise-tels"); ul.textContent = "";
    var rot = { "188": "CVV (conversa gratuita, 24 horas)", "190": "Polícia Militar (risco imediato)", "192": "SAMU (emergência de saúde)" };
    tels.forEach(function (n) {
      var li = document.createElement("li"), a = document.createElement("a");
      a.href = "tel:" + n; a.textContent = n; a.className = "crise-num";
      li.appendChild(a); li.appendChild(document.createTextNode(" " + (rot[n] || ""))); ul.appendChild(li);
    });
    mostrar("t-crise");
  }

  /* ---------- progresso ---------- */
  var token = null, timer = null, falhas = 0, ultimo = null, expirou = false;
  var partes = [], parteAtual = 0, finalUrl = "", trocouFonte = false;

  function montarPassos() {
    var ol = $("passos"); ol.textContent = "";
    PASSOS.forEach(function (p, i) {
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
        aviso("Esta prévia expirou", r.json.mensagem || "As prévias ficam disponíveis por 7 dias. Os dados e o vídeo já foram apagados.", true); return;
      }
      if (r.status === 404 || r.status === 400) {
        guardar(CHAVE_TOKEN, null); history.replaceState(null, "", "/amostra/");
        aviso("Não achei essa prévia", "O link está incompleto ou a prévia não existe mais. Você pode fazer a sua pelo formulário.", true); return;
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
    $("p-titulo").textContent = erro ? "Não deu certo desta vez" : pronto ? (e.nome ? e.nome + ", a sua prévia está pronta" : "A sua prévia está pronta") : (e.nome ? e.nome + ", estamos preparando a sua prévia" : "Estamos preparando a sua prévia");
    $("quadro-passos").hidden = pronto;
    PASSOS.forEach(function (p, i) {
      var n = i + 1, li = $("p" + n);
      var estado = erro ? (n < Math.max(1, ultimoPasso) ? "feito" : "pendente") : n < passo ? "feito" : n === passo ? (pronto ? "feito" : "atual") : "pendente";
      li.className = estado;
      li.setAttribute("aria-current", estado === "atual" ? "step" : "false");
      li.querySelector(".p-txt").textContent = rotulo(n, e);
    });
    if (!erro) ultimoPasso = passo;
    var dica = DICAS[e.etapa] || "";
    var tempo = tempoTexto(e.tempo_estimado_s);
    $("p-dica").textContent = dica;
    $("p-tempo").textContent = !pronto && !erro && tempo ? "Falta " + tempo + "." : "";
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
  var cartasKey = "";
  function renderCartas(cartas, sorteioUrl) {
    var k = JSON.stringify(cartas);
    $("bloco-cartas").hidden = !cartas.length;
    if (!cartas.length || k === cartasKey) return;
    cartasKey = k;
    var box = $("cartas"); box.textContent = "";
    cartas.forEach(function (c) {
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
      });
      box.appendChild(b);
    });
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
    var tot = lista.length, txt = finalUrl ? "Vídeo completo" : "Parte " + (parteAtual + 1) + " de " + (lista[0].total || tot) + (tot < (lista[0].total || tot) ? " (as outras estão a caminho)" : "");
    $("video-legenda").textContent = txt;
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
    var t = copiou ? "Legenda copiada: no Instagram, cole na legenda e marque @oceuavisa." : "No Instagram, marque @oceuavisa na legenda.";
    if (chave === "stories") t += " Mantenha o #publi e deixe o Stories no ar por pelo menos 12 horas, senão o cupom não sai.";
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
      (navigator.clipboard ? navigator.clipboard.writeText(t.value) : Promise.reject()).then(function () { $("pp-copiado").textContent = "Texto copiado."; },
        function () { t.focus(); t.select(); $("pp-copiado").textContent = "Selecionado: use Cmd+C (ou Ctrl+C)."; });
    };
    if (d.showModal) { if (!d.open) d.showModal(); } else d.setAttribute("open", "");
  }

  /* ---------- fim da prévia: leitura completa (E8) ---------- */
  var FORCAR_VENDA = local && query.get("pix") === "1";
  function renderConversao(e) {
    var venda = modoConversao(CFG, FORCAR_VENDA) === "venda";
    $("conv-venda").hidden = !venda;
    $("conv-espera").hidden = venda;
    if (venda) $("conv-texto").textContent = (e.nome ? e.nome + ", a" : "A") + " leitura completa tem 3 perguntas, mapa e trânsitos de 6 meses, vídeo e PDF" + (CFG.PRECO_VENDA ? " por " + CFG.PRECO_VENDA : "") + ". Já levamos os seus dados e a sua pergunta para o pedido.";
    else if (!$("avise-ok").hidden || !$("form-avise").hidden) return;
    else $("conv-texto").textContent = (e.nome ? e.nome + ", a" : "A") + " leitura completa (3 perguntas, mapa e trânsitos de 6 meses, vídeo e PDF) ainda não abriu. Deixe o seu e-mail e a gente avisa quando abrir.";
  }

  function irParaLeitura() {
    var c = ultimo && ultimo.cupom && ultimo.cupom.estado === "confirmado" ? ultimo.cupom.cupom : "";
    guardarAba(CHAVE_PREENCHE, preenchimento(lerAba(CHAVE_DADOS), ultimo, c));
    location.href = "/leitura/" + (query.get("pix") === "1" && local ? "?pix=1" : "") + "#form";
  }

  function abrirAvise() {
    var dados = lerAba(CHAVE_DADOS) || {};
    $("form-avise").hidden = false; $("conv-avise").hidden = true;
    if (dados.email && !$("avise-email").value) $("avise-email").value = dados.email;
    $("avise-email").focus();
  }

  function enviarAvise(ev) {
    ev.preventDefault();
    var email = $("avise-email").value.trim(), er = $("e-avise-email"), ec = $("e-avise-consent");
    er.textContent = ""; ec.textContent = ""; $("avise-erro").hidden = true;
    var ok = true;
    if (!EMAIL.test(email)) { er.textContent = "Confira o e-mail: algo como nome@exemplo.com."; ok = false; }
    if (!$("avise-consent").checked) { ec.textContent = "Para entrar na lista, marque a autorização do uso do e-mail."; ok = false; }
    if (!ok) { (EMAIL.test(email) ? $("avise-consent") : $("avise-email")).focus(); return; }
    var b = $("avise-enviar"); b.disabled = true; b.textContent = "Enviando…";
    var url = (CFG.LISTA_URL || "").replace(/\/+$/, "");
    var corpo = corpoLista(email, true, utm(), $("avise-site").value);
    var envio = !url ? Promise.resolve({ status: 200, json: { ok: true } })   /* sem LISTA_URL: demonstração, nada é enviado */
      : fetch(url + "/inscrever", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
          credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, json: j }; }); })
          .catch(function () { return { status: 0, json: {} }; });
    envio.then(function (r) {
      b.disabled = false; b.textContent = "Quero ser avisada(o)";
      if (r.status === 200 && r.json.ok) { $("form-avise").hidden = true; $("avise-ok").hidden = false; $("avise-ok").focus(); return; }
      $("avise-erro").textContent = r.status === 429 ? "Muitas tentativas seguidas. Espere alguns minutos e tente de novo."
        : r.status === 0 ? "Sem conexão com o servidor. Confira a internet e tente de novo." : (r.json && r.json.erro) || "Não deu certo agora. Tente de novo em instantes.";
      $("avise-erro").hidden = false;
    });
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
      if (c.estado === "recebido") t = "Recebemos o seu pedido com " + (c.instagram || "o seu @") + ". Conferimos duas vezes por dia. Volte a esta página (guarde o link): o resultado aparece aqui. Não mandamos direct.";
      else if (c.estado === "confirmado") t = "Confirmado! " + (c.cupom ? "O seu cupom de leitura completa grátis é " : "A sua leitura completa está garantida.");
      else if (c.estado === "negado") t = "Não conseguimos confirmar o seu Story" + (c.motivo ? ": " + c.motivo : ".") + " Se foi engano, escreva para oceuavisa@gmail.com com o seu código.";
      $("cupom-texto").textContent = t;
      var cod = $("cupom-cod"); cod.hidden = !(c.estado === "confirmado" && c.cupom); cod.textContent = c.cupom || "";
      $("cupom-regra").textContent = c.regra || "";
      $("cupom-regra").hidden = !c.regra;
    }
  }

  function enviarCupom(ev) {
    ev.preventDefault();
    var ig = normalizarInstagram($("c-ig").value), er = $("e-c-ig");
    if (!ig) { er.textContent = "Escreva o seu @ do Instagram, só o nome de usuário (ex.: @maria.silva)."; er.classList.add("on"); $("c-ig").setAttribute("aria-invalid", "true"); $("c-ig").focus(); return; }
    er.classList.remove("on"); $("c-ig").setAttribute("aria-invalid", "false"); $("c-erro").hidden = true;
    var b = $("c-enviar"); b.disabled = true; b.textContent = "Enviando…";
    post("/amostra/cupom", { token: token, codigo: (ultimo && ultimo.codigo) || "", instagram: ig }).then(function (r) {
      b.disabled = false; b.textContent = "Pedir a minha leitura grátis";
      if (r.status === 200 && r.json.ok) { renderCupom(Object.assign({}, ultimo, { cupom: r.json.cupom })); ultimo.cupom = r.json.cupom; proxima(60000); return; }
      var m = r.json.mensagem || (r.status === 0 ? "Não consegui falar com o servidor. Tente de novo." : "Não deu para registrar. Tente de novo.");
      $("c-erro").textContent = m; $("c-erro").hidden = false;
    });
  }

  /* ---------- início ---------- */
  function iniciar() {
    montarPassos();
    var f = $("form-amostra");
    f.addEventListener("submit", enviarForm);
    $("a-pergunta").addEventListener("input", function () { $("a-cont").textContent = this.value.length + "/200"; });
    $("a-semhora").addEventListener("change", function () { $("a-hora").disabled = this.checked; if (this.checked) { $("a-hora").value = ""; erroCampo("a-hora", ""); } });
    $("a-data").max = new Date().toISOString().slice(0, 10);
    $("video").addEventListener("ended", aoTerminar);
    $("video").addEventListener("error", aoFalhar);
    $("v-baixar").addEventListener("click", function () { baixar("final", "previa-o-ceu-avisa.mp4"); });
    $("v-compartilhar").addEventListener("click", compartilhar);
    $("conv-comprar").addEventListener("click", irParaLeitura);
    $("conv-avise").addEventListener("click", abrirAvise);
    $("form-avise").addEventListener("submit", enviarAvise);
    $("s-baixar").addEventListener("click", function () { baixar("stories", "previa-stories.mp4"); });
    $("s-compartilhar").addEventListener("click", compartilhar);
    $("form-cupom").addEventListener("submit", enviarCupom);
    $("a-link-copiar").addEventListener("click", function () {
      var i = $("a-link-guardar"); i.select();
      (navigator.clipboard ? navigator.clipboard.writeText(i.value) : Promise.reject()).then(function () { $("a-link-ok").textContent = "Link copiado."; }, function () { document.execCommand && document.execCommand("copy"); $("a-link-ok").textContent = "Selecionado: copie o link."; });
    });
    $("p-erro-nova").addEventListener("click", function () { clearTimeout(timer); history.replaceState(null, "", "/amostra/"); mostrar("t-form"); });
    $("aviso-voltar").addEventListener("click", function () { history.replaceState(null, "", "/amostra/"); mostrar("t-form"); });
    $("crise-voltar").addEventListener("click", function () { mostrar("t-form"); });
    document.addEventListener("visibilitychange", function () { if (!document.hidden && token && ultimo && ultimo.etapa !== "pronto" && ultimo.etapa !== "erro") proxima(300); });

    if (!BASE || ANTES_DA_ABERTURA) {
      if (ANTES_DA_ABERTURA) { $("fechada-texto").textContent = "A prévia grátis abre em " + quando(ABRE) + ". Volte então: é uma pergunta sua sobre 2027, respondida em vídeo."; }
      else { $("fechada-texto").textContent = "A prévia grátis ainda não está no ar. Volte em breve: é uma pergunta sua sobre 2027, respondida em vídeo."; }
      if (ANTES_DA_ABERTURA) iniciarContagem();
      mostrar("t-fechada"); raiz.scrollTo(0, 0);
      return;
    }
    iniciarTurnstile();
    iniciarCidades();
    var t = tokenDoHash(location.hash) || ler(CHAVE_TOKEN);
    if (t) { abrirProgresso(t, null); return; }
    $("t-form").hidden = false;
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar); else iniciar();
})(typeof window !== "undefined" ? window : globalThis);
