/* ÚNICO lugar para configurar o site e a ligação com o back-end (ETAPA-32, L6 e lista de espera).
   Não guarde segredo aqui: este arquivo é público. */
window.OCA_CONFIG = {
  /* MODO DO SITE — a chave que vira a página da leitura sem refazer nada:
     "espera"  = a leitura é apresentada e /leitura/ recolhe e-mails na lista de espera (sem preço fechado
                 de compra, sem botão de compra, sem formulário de pedido). É o modo de agora (decisão de 12/11).
     "aberta"  = venda aberta: preço, botões de compra e o formulário do pedido aparecem; a lista some.
                 Só quando a Lambda de pedidos, a conta PJ e o cadastro da atividade estiverem prontas.
     "fechada" = nem venda nem lista: /leitura/ diz "ainda não abrimos". */
  MODO: "espera",

  /* (antigo) Lambda `oceuavisa-pedidos` da ETAPA-32: substituída pela Lambda do pagamento (PAGAMENTO_URL),
     que recebe o pedido e o Pix. Fica vazia. */
  API_URL: "",

  /* Function URL da Lambda `oceuavisa-lista-espera` (https, sem barra no fim), impressa pelo
     `ferramentas/leitura/aws/implantar.sh tudo`. Vazia = a lista em MODO DEMONSTRAÇÃO (nada é enviado). */
  LISTA_URL: "https://hpcwv4ieyo7z4o5dle4eyhbgri0gpqxp.lambda-url.us-east-1.on.aws",  /* implantada em 12/11/2026 */

  /* PREÇO NAS PÁGINAS (decisão pendente do Eduardo, ver README "Preço e pagamento"):
     "mostrar"  = /leitura/, Perguntas e Obrigado citam o preço previsto (R$ 29,90) e o pagamento.
     "esconder" = essas menções somem e entra um texto neutro ("o valor será informado quando os pedidos abrirem"). */
  PRECO: "mostrar",

  /* CUPOM DE FUNDADOR da lista de espera (decisão de 20/11): quem entra na lista ganha um código na hora, e a
     primeira leitura sai por PRECO_LANCAMENTO em vez de PRECO_CHEIO (preço aprovado em 11/11).
     Trocar o preço = mudar PRECO_CHEIO/PRECO_LANCAMENTO aqui E PRECO_CHEIO/PRECO_CUPOM em
     ferramentas/leitura/aws/lista_espera.py (a Lambda grava o preço no cupom; a tela de obrigado mostra o dela).
     /leitura/ troca os números sozinha; a home (index.html) e privacidade.html (30 dias) têm o número
     escrito no HTML: `grep -n "cupom\|29,90" index.html privacidade.html` e troque lá também. */
  CUPOM_DIAS: 30,     /* validade: dias depois da abertura dos pedidos */

  /* COMPRA COM PIX (Woovi, 28/11): o formulário de /leitura/ manda POST /pedido à Lambda do pagamento e mostra o
     Pix no resumo (ativos/leitura.js). false = o formulário fica em demonstração (não cobra).
     LANÇAR (só com o ok do Eduardo): MODO "aberta" + PIX_LIGADO true + `implantar_pagamento.sh publico producao`.
     Em localhost, `/leitura/?pix=1` liga o formulário e a compra para conferir (contra o ambiente da Lambda). */
  PIX_LIGADO: false,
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

  /* Cupom de fundador (só o texto antigo de /leitura/ no modo "espera"). Decisão do Eduardo, 28/11/2026: sem cupom
     na venda ("não teve nenhum verdadeiro, tudo foi teste"); R$ 9,90 para todos e a Lambda ignora o código. */
  PRECO_LANCAMENTO: "R$ 29,90",
  PRECO_CHEIO: "R$ 49,90"
};
/* compatibilidade com o interruptor antigo */
window.OCA_CONFIG.VENDA_ABERTA = window.OCA_CONFIG.MODO === "aberta";

document.documentElement.setAttribute("data-preco", window.OCA_CONFIG.PRECO === "esconder" ? "esconder" : "mostrar");

/* Sem este script o site fica no modo seguro: sem venda e sem lista (data-venda ausente = fechada). */
(function () {  /* em localhost, ?pix=1 abre a venda para conferir (nunca no domínio) */
  var local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if (local && /[?&]pix=1\b/.test(location.search)) { window.OCA_CONFIG.MODO = "aberta"; window.OCA_CONFIG.VENDA_ABERTA = true; }
})();
document.documentElement.setAttribute("data-venda",
  ["aberta", "espera"].indexOf(window.OCA_CONFIG.MODO) >= 0 ? window.OCA_CONFIG.MODO : "fechada");
