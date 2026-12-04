/* Formulário da leitura (ETAPA-32 §2.2) + o Pix do pedido (Woovi, 28/11/2026).
   Sem cookie, sem localStorage, sem rastreador: nada do que a pessoa digita é guardado no navegador.
   A API é a Lambda do pagamento (OCA_CONFIG.PAGAMENTO_URL): POST /pedido e o polling GET /cobranca/<id>.
   Só compra de verdade com PIX_LIGADO = true; em localhost, /leitura/?pix=1 liga para conferir. Senão: demonstração. */
(function () {
  "use strict";
  var CFG = window.OCA_CONFIG || {};
  var local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var forcar = local && new URLSearchParams(location.search).get("pix") === "1";
  var URL_PED = (CFG.PAGAMENTO_URL || "").replace(/\/+$/, "");
  var DEMO = !(URL_PED && (CFG.PIX_LIGADO === true || forcar));
  var $ = function (id) { return document.getElementById(id); };
  var form = $("form"), resumo = $("resumo");
  var dados = null;

  if (DEMO) { $("demo").hidden = false; $("aviso-demo").hidden = false; }

  /* ---------- "não sei a hora" ---------- */
  $("semhora").addEventListener("change", function () {
    var sem = this.checked;
    $("bloco-semhora").hidden = !sem;
    $("hora").disabled = sem;
    if (sem) { $("hora").value = ""; limpa("hora"); } else { $("ciente-hora").checked = false; limpa("ciente-hora"); }
  });

  /* ---------- contadores ---------- */
  [1, 2, 3].forEach(function (n) {
    var t = $("p" + n);
    t.addEventListener("input", function () { $("c" + n).textContent = t.value.length + "/200"; $("crise").hidden = !algumaCrise(); });
  });

  /* ---------- triagem de perguntas ----------
     Triagem PRELIMINAR no navegador, só para a pessoa trocar a pergunta na hora.
     A decisão que vale é a do back-end (compliance de entrada, entrega L2): a Lambda roda
     as mesmas regras (e mais) antes de criar a cobrança, e não confia nesta checagem. */
  function norm(s) { return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
  var CRISE = /(suicid|me matar|vou me matar|tirar a minha vida|tirar minha vida|acabar com a minha vida|acabar com minha vida|quero morrer|nao quero mais viver|nao quero viver|me machucar|me ferir|me cortar|automutila|autolesao|ele me bate|me agride|sofrendo violencia)/;
  var BLOQUEIOS = [
    [/\b(morr(e|er|eu|erei|era|em|te)|falec\w*|obito|enterro|velorio|vai morrer|vou morrer)\b/, "morte (de quem for)"],
    [/\b(doenca\w*|cancer|tumor|diagnostic\w*|gravidez|gravida|engravid\w*|gestacao|tratamento|cirurgia|exame (medico|de sangue)|remedio|depressao|covid)\b/, "doença, diagnóstico, gravidez ou tratamento"],
    [/(processo judicial|processo (na|da) justica|processo trabalhista|processo criminal|acao judicial|ganhar a causa|ganhar o processo|sentenca|julgamento|tribunal)/, "resultado de processo judicial"],
    [/\b(aposta\w*|loteria|mega.?sena|quina|bet|bets|jogo do bicho|tigrinho|investi\w*|bitcoin|cripto\w*|acoes da bolsa|bolsa de valores|day trade)\b/, "aposta, loteria ou investimento"],
    [/\b(eleicao|eleicoes|eleitoral|quem vai ganhar a presidencia|votar em|candidato\w*)\b/, "eleição"],
    [/(menor de idade|meu filho de [0-9]{1,2} anos|minha filha de [0-9]{1,2} anos|crianca|adolescente|bebe)/, "menores de idade"]
  ];
  function temCrise(txt) { return CRISE.test(norm(txt)); }
  function algumaCrise() { return [1, 2, 3].some(function (n) { return temCrise($("p" + n).value); }); }
  function bloqueio(txt) {
    var t = norm(txt);
    for (var i = 0; i < BLOQUEIOS.length; i++) if (BLOQUEIOS[i][0].test(t)) return BLOQUEIOS[i][1];
    return null;
  }

  /* ---------- validação ---------- */
  function erro(id, msg) {
    var e = $("e-" + id), c = $(id);
    if (e) { e.textContent = msg; e.classList.add("on"); }
    if (c) c.setAttribute("aria-invalid", "true");
    return false;
  }
  function limpa(id) {
    var e = $("e-" + id), c = $(id);
    if (e) { e.textContent = ""; e.classList.remove("on"); }
    if (c) c.removeAttribute("aria-invalid");
  }
  function validar() {
    var ok = true, primeiro = null;
    function falha(id, msg) { erro(id, msg); ok = false; if (!primeiro) primeiro = id; }
    ["nome", "email", "cupom", "data", "hora", "cidade", "ciente-hora", "p1", "p2", "p3", "a18", "aia", "aprazo", "aconsent"].forEach(limpa);
    var g = $("erro-geral"); g.hidden = true;

    var nome = $("nome").value.trim();
    if (nome.length < 2) falha("nome", "Diga como quer ser chamada(o).");
    var email = $("email").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) falha("email", "Confira o e-mail: ele precisa ter o formato nome@exemplo.com.");

    var data = $("data").value;
    if (!data) falha("data", "Informe a data de nascimento.");
    else {
      var d = new Date(data + "T12:00:00"), hoje = new Date();
      if (isNaN(d) || d < new Date("1900-01-01T00:00:00")) falha("data", "Essa data não parece certa. Confira.");
      else if (d > hoje) falha("data", "A data de nascimento não pode ser no futuro.");
      else {
        var limite = new Date(hoje.getFullYear() - 18, hoje.getMonth(), hoje.getDate());
        if (d > limite) falha("data", "A leitura é só para maiores de 18 anos.");
      }
    }

    var sem = $("semhora").checked;
    if (!sem && !$("hora").value) falha("hora", "Informe a hora ou marque “Não sei a hora em que nasci”.");
    if (sem && !$("ciente-hora").checked) falha("ciente-hora", "Para seguir sem a hora, marque que você entendeu que a leitura fica prejudicada.");

    if ($("cidade").value.trim().length < 2) falha("cidade", "Informe a cidade de nascimento.");

    var crise = false;
    [1, 2, 3].forEach(function (n) {
      var v = $("p" + n).value.trim(), id = "p" + n;
      if (v.length < 10) { falha(id, "Escreva a pergunta (pelo menos 10 caracteres)."); return; }
      if (temCrise(v)) { crise = true; falha(id, "Não vamos fazer esta leitura. Veja o aviso abaixo e fale com alguém agora."); return; }
      var b = bloqueio(v);
      if (b) falha(id, "Esta pergunta fala de " + b + ", um assunto que a leitura não responde. Troque por outra, por exemplo pelo que você pode fazer a respeito.");
    });
    $("crise").hidden = !crise;
    if (crise) { primeiro = "crise"; }

    if (!$("a18").checked) falha("a18", "Marque que você tem 18 anos ou mais.");
    if (!$("aia").checked) falha("aia", "Marque que você entendeu que a leitura é feita por IA, para reflexão e entretenimento.");
    if (!$("aprazo").checked) falha("aprazo", "Marque que você leu o prazo e as regras de reembolso.");
    if (!$("aconsent").checked) falha("aconsent", "Sem este consentimento não conseguimos montar a leitura.");

    if (!ok) {
      g.textContent = "Faltam alguns pontos. Veja os avisos em vermelho nos campos acima.";
      g.hidden = false;
      var alvo = $(primeiro); if (alvo) { alvo.scrollIntoView({ block: "center" }); if (alvo.focus && primeiro !== "crise") alvo.focus({ preventScroll: true }); }
    }
    return ok;
  }

  function coletar() {
    var sem = $("semhora").checked;
    return {
      nome: $("nome").value.trim(),
      pronuncia: $("pron").value.trim(),
      email: $("email").value.trim(),
      cupom: $("cupom").value.trim().toUpperCase(),   /* LEITURA-XXXX do Stories: o servidor confere e pula o Pix */
      nascimento: { data: $("data").value, hora: sem ? null : $("hora").value, cidade: $("cidade").value.trim() },
      sem_hora: sem,
      /* hora da confirmação "leitura prejudicada" (§2.2): o back-end deve gravar com o pedido */
      ciente_sem_hora_em: sem ? new Date().toISOString() : null,
      perguntas: [1, 2, 3].map(function (n) { return $("p" + n).value.trim(); }),
      aceites: {
        maior_18: true, ia_entretenimento: true, prazo_reembolso: true,
        consentimento_dados: true,
        novidades_email: $("anews").checked   /* caixa separada, desmarcada por padrão */
      },
      utm: utm()
    };
  }
  function utm() {
    var q = new URLSearchParams(location.search), o = {};
    ["utm_source", "utm_medium", "utm_campaign", "utm_content"].forEach(function (k) { if (q.get(k)) o[k] = q.get(k).slice(0, 60); });
    return o;
  }

  /* ---------- prazo ----------
     Prévia no navegador: agora + o limite de segurança (60 min), no fuso de Brasília. O prazo que vale é o que a Lambda grava quando o Pix
     é confirmado (e vai no e-mail). */
  function dataEntrega() {
    var d = new Date(Date.now() + (CFG.PRAZO_MINUTOS || 60) * 60 * 1000);
    try { return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", " às"); }
    catch (e) { return ("0" + d.getDate()).slice(-2) + "/" + ("0" + (d.getMonth() + 1)).slice(-2); }
  }

  /* ---------- resumo ---------- */
  function mostrarResumo(d) {
    $("r-nome").textContent = d.nome;
    $("r-email").textContent = d.email;
    var p = d.nascimento.data.split("-");
    $("r-nasc").textContent = p[2] + "/" + p[1] + "/" + p[0] + (d.sem_hora ? ", hora desconhecida" : ", às " + d.nascimento.hora);
    $("r-cidade").textContent = d.nascimento.cidade;
    $("r-aviso-hora").hidden = !d.sem_hora;
    var ol = $("r-perguntas"); ol.textContent = "";
    d.perguntas.forEach(function (q) { var li = document.createElement("li"); li.textContent = q; ol.appendChild(li); });
    var cupom = !!d.cupom;
    $("r-preco").textContent = cupom ? "grátis, com o cupom " + d.cupom : (CFG.PRECO_VENDA || "R$ 9,90");
    $("r-no-pix").hidden = cupom;
    BOTAO = cupom ? "Usar o cupom e pedir a leitura" : "Pagar com Pix";
    $("btn-pagar").textContent = BOTAO;
    $("r-entrega").textContent = dataEntrega();
    form.hidden = true; resumo.hidden = false;
    resumo.scrollIntoView({ behavior: "smooth", block: "start" });
    $("btn-pagar").focus({ preventScroll: true });
  }

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (!validar()) return;
    dados = coletar();
    mostrarResumo(dados);
  });
  $("btn-editar").addEventListener("click", function () {
    resumo.hidden = true; form.hidden = false; $("erro-envio").textContent = "";
    $("btn-revisar").scrollIntoView({ block: "center" });
  });

  /* ---------- pagamento: POST /pedido → QR → polling até "pago" ---------- */
  var atual = null, timer = null, inicio = 0;
  var BOTAO = "Pagar com Pix";

  function falhaEnvio(msg) {
    var b = $("btn-pagar"); b.disabled = false; b.textContent = BOTAO;
    $("erro-envio").classList.add("on");
    $("erro-envio").textContent = msg || "Não deu certo agora. Tente de novo em instantes. Nada foi cobrado.";
  }

  $("btn-pagar").addEventListener("click", function () {
    var b = this; b.disabled = true; b.textContent = dados.cupom ? "Enviando o pedido…" : "Gerando o Pix…"; $("erro-envio").textContent = "";
    if (DEMO) {  /* DEMONSTRAÇÃO: não envia nem cobra nada. */
      location.href = "/obrigado/?p=DEMO-" + Math.random().toString(36).slice(2, 8).toUpperCase() + "&demo=1";
      return;
    }
    fetch(URL_PED + "/pedido", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { s: r.status, j: j }; });
    }).then(function (x) {
      if (x.s === 200 && x.j.cobranca && x.j.cobranca.id) return mostrarPix(x.j);
      if (x.s === 422 && x.j.erro_cupom) { $("btn-editar").click(); erro("cupom", x.j.erro_cupom); $("cupom").scrollIntoView({ block: "center" }); return falhaEnvio("O cupom não foi aceito (veja o aviso no campo). Nada foi cobrado."); }
      if (x.s === 422 && x.j.crise) { $("btn-editar").click(); $("crise").hidden = false; $("crise").scrollIntoView({ block: "center" }); return falhaEnvio("Não vamos fazer esta leitura, e nada foi cobrado. Fale com alguém agora: CVV 188."); }
      if (x.s === 422 && x.j.bloqueadas) return falhaEnvio("A pergunta " + x.j.bloqueadas.map(function (q) { return q.n + " (" + q.motivo + ")"; }).join(" e a ") + " fala de um assunto que a leitura não responde. Volte, troque e tente de novo. Nada foi cobrado.");
      if (x.s === 422) return falhaEnvio("Falta algum dado no pedido. Volte, confira os campos e tente de novo. Nada foi cobrado.");
      if (x.s === 429) return falhaEnvio("Muitas tentativas seguidas. Espere alguns minutos e tente de novo.");
      falhaEnvio(x.j.erro);
    }).catch(function () { falhaEnvio("Sem conexão. Confira a internet e tente de novo. Nada foi cobrado."); });
  });

  function fase(f) {
    $("pix-qr").hidden = f !== "qr";
    $("pix-ok").hidden = f !== "pago";
    $("pix-expirou").hidden = f !== "expirada";
  }

  function mostrarPix(r) {
    var c = r.cobranca;
    if (r.gratis) {  /* cupom do Stories: o pedido já nasce pago, sem Pix e sem espera */
      atual = null; parar();
      $("btn-pagar").hidden = true; $("btn-editar").hidden = true;
      $("pix-ok-titulo").textContent = "Cupom aplicado!";
      $("pix-ok-numero").textContent = r.pedido;
      $("pix-ok-email").textContent = dados.email;
      $("pix-teste").hidden = c.ambiente !== "sandbox";
      $("pagar").hidden = false; fase("pago"); $("pix-ok").focus();
      $("pagar").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    atual = c.id; inicio = Date.now();
    $("btn-pagar").hidden = true; $("btn-editar").hidden = true;
    $("pix-pedido").textContent = r.pedido;
    $("pix-ok-numero").textContent = r.pedido;
    $("pix-ok-email").textContent = dados.email;
    $("pix-teste").hidden = c.ambiente !== "sandbox";
    $("pix-valor").textContent = c.valor || r.valor;
    $("pix-copia").value = c.brcode || "";
    if (c.qr_imagem) { $("pix-img").src = c.qr_imagem; $("pix-img").hidden = false; } else { $("pix-img").hidden = true; }
    $("pagar").hidden = false; fase("qr");
    $("pagar").scrollIntoView({ behavior: "smooth", block: "start" });
    proxima();
  }

  function consultar() {
    if (!atual) return;
    fetch(URL_PED + "/cobranca/" + encodeURIComponent(atual), { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d) return proxima();
        if (d.status === "pago") { parar(); fase("pago"); $("pix-ok").focus(); return; }
        if (d.status === "expirada") { parar(); fase("expirada"); return; }
        proxima();
      })
      .catch(proxima);
  }
  function proxima() {  /* 3 s nos 2 primeiros minutos, depois 10 s; para em 35 min (o Pix vale 30) */
    var t = Date.now() - inicio;
    if (t > 35 * 60 * 1000) { parar(); fase("expirada"); return; }
    timer = setTimeout(consultar, t < 120000 ? 3000 : 10000);
  }
  function parar() { if (timer) clearTimeout(timer); timer = null; }

  $("pix-copiar").addEventListener("click", function () {
    var t = $("pix-copia"); t.select();
    var ok = function () { $("pix-copiar").textContent = "Copiado!"; setTimeout(function () { $("pix-copiar").textContent = "Copiar o código Pix"; }, 2500); };
    if (navigator.clipboard) navigator.clipboard.writeText(t.value).then(ok, function () { document.execCommand("copy"); ok(); });
    else { document.execCommand("copy"); ok(); }
  });
  $("pix-de-novo").addEventListener("click", function () {  /* um Pix novo = um pedido novo (o outro some em 2 dias) */
    atual = null; $("pagar").hidden = true;
    $("btn-pagar").hidden = false; $("btn-editar").hidden = false;
    $("btn-pagar").disabled = false; $("btn-pagar").textContent = BOTAO; $("btn-pagar").click();
  });
})();
