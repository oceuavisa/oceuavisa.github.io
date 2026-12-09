/* ÚNICO lugar para configurar o site e a ligação com o back-end (ETAPA-32, L6).
   Não guarde segredo aqui: este arquivo é público. */
window.OCA_CONFIG = {
  /* MODO DO SITE (08/12/2026: acabou a lista de espera; o site só tem a leitura paga e a prévia grátis).
     "aberta"  = venda aberta: preço, botões de compra e o formulário do pedido aparecem.
     "fechada" = sem venda: /leitura/ diz "ainda não abrimos" (a prévia grátis segue pela trava AMOSTRA_ABRE_EM). */
  MODO: "aberta",

  /* (antigo) Lambda `oceuavisa-pedidos` da ETAPA-32: substituída pela Lambda do pagamento (PAGAMENTO_URL),
     que recebe o pedido e o Pix. Fica vazia. */
  API_URL: "",

  /* PREÇO NAS PÁGINAS (decisão pendente do Eduardo, ver README "Preço e pagamento"):
     "mostrar"  = /leitura/, Perguntas e Obrigado citam o preço previsto (R$ 29,90) e o pagamento.
     "esconder" = essas menções somem e entra um texto neutro ("o valor será informado quando os pedidos abrirem"). */
  PRECO: "mostrar",

  /* Validade do cupom grátis do Stories (texto das páginas), em dias depois da abertura da venda. */
  CUPOM_DIAS: 30,

  /* COMPRA COM PIX (Woovi, 28/11): o formulário de /leitura/ manda POST /pedido à Lambda do pagamento e mostra o
     Pix no resumo (ativos/leitura.js). false = o formulário fica em demonstração (não cobra).
     LANÇAR (só com o ok do Eduardo): MODO "aberta" + PIX_LIGADO true + `implantar_pagamento.sh publico producao`.
     Em localhost, `/leitura/?pix=1` liga o formulário e a compra para conferir (contra o ambiente da Lambda). */
  PIX_LIGADO: true,
  /* Function URL da Lambda `oceuavisa-leitura-pagamento` (ferramentas/leitura/aws/implantar_pagamento.sh url). */
  PAGAMENTO_URL: "https://6yvv5dfp4xxs3wn6vpqn5gj6my0vsgvz.lambda-url.us-east-1.on.aws",

  /* PREÇO DA VENDA (28/11): R$ 9,90 de entrada. Só MOSTRA: quem cobra é a Lambda (env PRECO_CENTAVOS de
     implantar_pagamento.sh). Trocar os dois juntos. */
  PRECO_VENDA: "R$ 9,90",
  PRAZO_MINUTOS: 60,  /* entrega na hora (01/12): o vídeo sai em poucos minutos; 60 min é o limite de segurança */

  /* PRÉVIA GRÁTIS /amostra/ ("Uma pergunta para 2027", E5).
     AMOSTRA_URL = Function URL da Lambda `oceuavisa-amostra` (`ferramentas/leitura/aws/implantar_amostra.sh url`),
       https, sem barra no fim. Vazia = a página mostra "ainda não abriu" e não envia nada.
     AMOSTRA_ABRE_EM = antes desta hora (Brasília) a página só diz quando abre. Lançamento: 09/12/2026 às 9h.
     TURNSTILE_SITEKEY = chave PÚBLICA do widget Cloudflare (vazia = sem widget; ligar junto com TURNSTILE=ligado na Lambda). */
  AMOSTRA_URL: "https://kzy6nyvlgvbubne5jy7w5k3ar40kdnfn.lambda-url.us-east-1.on.aws",  /* Lambda oceuavisa-amostra (a mesma do teste de 01/12); a página só abre na hora de AMOSTRA_ABRE_EM */
  AMOSTRA_ABRE_EM: "2026-12-09T09:00:00-03:00",
  TURNSTILE_SITEKEY: "",

  /* Preço riscado (R$ 49,90) mostrado ao lado do de entrada. Sem cupom de fundador (decisão de 28/11/2026). */
  PRECO_CHEIO: "R$ 49,90"
};
/* compatibilidade com o interruptor antigo */
window.OCA_CONFIG.VENDA_ABERTA = window.OCA_CONFIG.MODO === "aberta";

document.documentElement.setAttribute("data-preco", window.OCA_CONFIG.PRECO === "esconder" ? "esconder" : "mostrar");

/* Sem este script o site fica no modo seguro: sem venda (data-venda ausente = fechada). */
(function () {  /* em localhost, ?pix=1 abre a venda para conferir (nunca no domínio) */
  var local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if (local && /[?&]pix=1\b/.test(location.search)) { window.OCA_CONFIG.MODO = "aberta"; window.OCA_CONFIG.VENDA_ABERTA = true; }
})();
document.documentElement.setAttribute("data-venda",
  ["aberta"].indexOf(window.OCA_CONFIG.MODO) >= 0 ? window.OCA_CONFIG.MODO : "fechada");
