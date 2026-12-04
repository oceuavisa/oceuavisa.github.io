/* /leitura/: preenche o formulário com o que a prévia grátis deixou (nome, e-mail, nascimento e a pergunta da prévia
   como pergunta 1). Quem escreve é /amostra/ (ativos/amostra.js, `irParaLeitura`), no sessionStorage desta aba, chave
   "oca_leitura_preenche"; este script lê UMA vez e apaga na hora. Nada vai por URL, cookie nem localStorage.
   Só preenche campo VAZIO (não atropela quem já digitou) e nunca marca caixa de aceite nem a ciência de "sem hora":
   essas são da pessoa. Carregue depois de leitura.js, no fim de /leitura/index.html. */
(function () {
  "use strict";
  var CHAVE = "oca_leitura_preenche", d = null;
  try { d = JSON.parse(sessionStorage.getItem(CHAVE) || "null"); sessionStorage.removeItem(CHAVE); } catch (e) { return; }
  if (!d || d.versao !== 1 || d.de !== "previa") return;
  var $ = function (id) { return document.getElementById(id); };
  function por(id, v) {
    var el = $(id);
    if (!el || v === undefined || v === null || v === "" || el.value) return;
    el.value = String(v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  por("nome", d.nome); por("email", d.email); por("data", d.data); por("cidade", d.cidade); por("p1", d.p1);
  if (d.sem_hora && $("semhora") && !$("semhora").checked) {
    $("semhora").checked = true;
    $("semhora").dispatchEvent(new Event("change", { bubbles: true }));
  } else por("hora", d.hora);
  var form = $("form");
  if (form && form.scrollIntoView) form.scrollIntoView();
  if (d.cupom) window.OCA_CUPOM_DA_PREVIA = d.cupom;  /* o resgate do cupom de 100% é da sessão da venda */
})();
