/* =========================================================
   CONFIGURAÇÃO DO SITE
   Este é o ÚNICO arquivo que você precisa editar para ligar
   o site ao seu Google Drive / Gmail.
   ========================================================= */

window.STORE_CONFIG = {

  /* Nome que aparece no email e no rodapé */
  storeName: "BON SAMPLE STORE",

  /* --------------------------------------------------------
     URL do seu Google Apps Script (o "backend").
     Você pega isso no passo 4 do README.md — vai ser algo como:
     https://script.google.com/macros/s/AKfycb....../exec

     Enquanto estiver vazio, o site roda em MODO DEMO:
     o formulário funciona mas nenhum email é enviado de verdade.
     -------------------------------------------------------- */
  apiUrl: "",

  /* --------------------------------------------------------
     Endereço do site principal do BONBAP.
     Preenchendo aqui, aparece um botão no topo levando para lá.
     Deixe vazio para esconder o botão.
     -------------------------------------------------------- */
  mainSiteUrl: "https://bonbap.com.br",

  /* Link do PDF de créditos (pode ser um arquivo do repo ou do Drive) */
  creditsPdfUrl: "docs/creditos.pdf",

  /* Quantas barrinhas a forma de onda desenha */
  waveBars: 240
};
