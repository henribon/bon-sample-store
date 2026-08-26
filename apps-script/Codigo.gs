/**
 * =========================================================
 * BON SAMPLE STORE — backend (Google Apps Script)
 *
 * O que ele faz:
 *   1. recebe o pedido do site (email + id do sample)
 *   2. confere o id no catálogo publicado (data/samples.json)
 *   3. pega o arquivo no seu Google Drive
 *   4. manda por email como LINK ou ANEXO + o PDF de créditos
 *   5. registra tudo numa planilha (opcional)
 *
 * O site NUNCA manda o ID do arquivo do Drive. Quem resolve
 * "id do sample -> arquivo" é este script, olhando o catálogo.
 * Assim ninguém consegue pedir um arquivo qualquer do seu Drive.
 * =========================================================
 */

var CONFIG = {

  /* Endereço do site publicado. O script lê o catálogo daqui.
     Precisa terminar com barra. */
  SITE_URL: 'https://SEU-USUARIO.github.io/bon-sample-store/',

  /* Nome que aparece como remetente */
  STORE_NAME: 'BON SAMPLE STORE',

  /* Email para onde vão as respostas (deixe vazio para usar o seu) */
  REPLY_TO: '',

  /* PDF de créditos que vai anexado em todo email.
     Cole aqui o ID do arquivo no Drive (deixe vazio para não anexar). */
  CREDITS_PDF_ID: '',

  /* Como entregar o sample:
       'link'       -> sempre manda o link do Drive
       'attachment' -> sempre manda o arquivo anexado
       'auto'       -> anexa se for pequeno, senão manda link  (recomendado) */
  DELIVERY: 'auto',

  /* Acima deste tamanho, 'auto' manda link em vez de anexo */
  ATTACH_MAX_MB: 20,

  /* Planilha de log (opcional). Cole o ID da planilha. */
  LOG_SHEET_ID: '',

  /* Anti-spam */
  COOLDOWN_SEGUNDOS: 40,   // intervalo mínimo entre dois pedidos do mesmo email
  LIMITE_DIARIO: 25,       // pedidos por email por dia

  /* Senha para usar as funções de administrador via URL (?token=...).
     Troque por qualquer coisa difícil de adivinhar. */
  ADMIN_TOKEN: 'troque-isto-por-algo-secreto'
};


/* =========================================================
   ENTRADA HTTP
   ========================================================= */

/** O site chama isto quando alguém pede um sample. */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return json({ ok: false, error: 'Pedido vazio.' });
    }

    var req = JSON.parse(e.postData.contents);

    /* o painel de administração pede a lista de downloads por aqui */
    if (req.action === 'downloads') {
      if (req.adminToken !== CONFIG.ADMIN_TOKEN) {
        return json({ ok: false, error: 'O ADMIN_TOKEN não confere com o que está no Codigo.gs.' });
      }
      return json(lerLog(Number(req.limite) || 200));
    }

    /* honeypot: campo invisível no formulário. Se veio preenchido, é bot. */
    if (req.company) {
      return json({ ok: true, message: 'Recebido.' });   // finge sucesso e ignora
    }

    var email = String(req.email || '').trim();
    if (!emailValido(email)) {
      return json({ ok: false, error: 'Email inválido.' });
    }
    if (req.agree !== true) {
      return json({ ok: false, error: 'É preciso aceitar dar os créditos.' });
    }

    var limite = checarLimites(email);
    if (!limite.ok) return json(limite);

    var sample = acharSample(String(req.sampleId || ''));
    if (!sample) {
      return json({ ok: false, error: 'Esse sample não existe no catálogo.' });
    }
    if (!sample.driveFileId) {
      return json({ ok: false, error: 'Esse sample ainda não tem arquivo publicado. Tenta outro!' });
    }

    if (MailApp.getRemainingDailyQuota() < 2) {
      return json({ ok: false, error: 'A cota de emails de hoje acabou. Tenta amanhã, foi mal!' });
    }

    var resultado = enviarSample(email, sample);
    registrarLog(email, sample, resultado.modo);
    marcarEnvio(email);

    return json({
      ok: true,
      modo: resultado.modo,
      message: resultado.modo === 'anexo'
        ? 'O arquivo foi junto do email.'
        : 'O link do Drive está no email.'
    });

  } catch (err) {
    return json({ ok: false, error: 'Erro no servidor: ' + err.message });
  }
}

/** Teste rápido no navegador e funções de administrador. */
function doGet(e) {
  var p = (e && e.parameter) || {};

  if (p.action === 'catalogo') {
    if (p.token !== CONFIG.ADMIN_TOKEN) return json({ ok: false, error: 'token inválido' });
    return json({ ok: true, samples: listarPasta(p.pasta) });
  }

  return json({
    ok: true,
    servico: CONFIG.STORE_NAME,
    status: 'no ar',
    emailsRestantesHoje: MailApp.getRemainingDailyQuota()
  });
}


/* =========================================================
   CATÁLOGO
   ========================================================= */

/** Lê data/samples.json do site publicado (com cache de 5 minutos). */
function carregarCatalogo() {
  var cache = CacheService.getScriptCache();
  var salvo = cache.get('catalogo');
  if (salvo) return JSON.parse(salvo);

  var url = CONFIG.SITE_URL.replace(/\/+$/, '') + '/data/samples.json';
  var resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) {
    throw new Error('não consegui ler o catálogo em ' + url +
      ' (HTTP ' + resp.getResponseCode() + '). Confira o SITE_URL aqui em cima e ' +
      'se o site já está publicado no GitHub Pages.');
  }

  var dados = JSON.parse(resp.getContentText());
  var lista = dados.samples || [];
  cache.put('catalogo', JSON.stringify(lista), 300);
  return lista;
}

function acharSample(id) {
  if (!id) return null;
  var lista = carregarCatalogo();
  for (var i = 0; i < lista.length; i++) {
    if (lista[i].id === id) return lista[i];
  }
  return null;
}

/** Limpa o cache do catálogo. Rode depois de publicar samples novos. */
function limparCacheDoCatalogo() {
  CacheService.getScriptCache().remove('catalogo');
  Logger.log('Cache do catálogo limpo.');
}


/* =========================================================
   ENVIO
   ========================================================= */

function enviarSample(email, sample) {
  var arquivo = DriveApp.getFileById(sample.driveFileId);

  /* deixa o arquivo acessível por link (não aparece em busca do Drive) */
  try {
    arquivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    /* se a conta não permitir mudar o compartilhamento, segue com anexo */
  }

  var tamanhoMB = arquivo.getSize() / (1024 * 1024);
  var modo = CONFIG.DELIVERY;
  if (modo === 'auto') modo = tamanhoMB <= CONFIG.ATTACH_MAX_MB ? 'anexo' : 'link';
  else if (modo === 'attachment') modo = 'anexo';

  var linkDownload = 'https://drive.google.com/uc?export=download&id=' + sample.driveFileId;
  var linkVer = 'https://drive.google.com/file/d/' + sample.driveFileId + '/view';

  var anexos = [];
  if (modo === 'anexo') {
    try {
      anexos.push(arquivo.getBlob());
    } catch (err) {
      modo = 'link';   // arquivo grande demais para anexar
    }
  }
  if (CONFIG.CREDITS_PDF_ID) {
    try {
      anexos.push(DriveApp.getFileById(CONFIG.CREDITS_PDF_ID).getBlob());
    } catch (err) { /* segue sem o PDF */ }
  }

  var opcoes = {
    name: CONFIG.STORE_NAME,
    htmlBody: montarEmail(sample, modo, linkDownload, linkVer),
    attachments: anexos
  };
  if (CONFIG.REPLY_TO) opcoes.replyTo = CONFIG.REPLY_TO;

  MailApp.sendEmail(email, 'Seu sample: ' + sample.name, corpoTexto(sample, linkVer), opcoes);

  return { modo: modo };
}

function corpoTexto(sample, link) {
  return sample.name + '\n\n' +
    'Baixar: ' + link + '\n\n' +
    'A única condição de uso: dá os créditos quando usar. ' +
    'O PDF em anexo explica como.\n\n' + CONFIG.STORE_NAME;
}

function montarEmail(sample, modo, linkDownload, linkVer) {
  var laranja = '#ff8a00';
  var info = [
    ['BPM', sample.bpm],
    ['TOM', sample.key],
    ['ESCALA', sample.scale],
    ['FORMATO', sample.format]
  ].filter(function (r) { return r[1] && r[1] !== '—'; });

  var celulas = info.map(function (r) {
    return '<td style="padding:8px 12px;background:#1c1c20;border:1px solid #2e2e34;' +
      'border-radius:4px;font-family:monospace">' +
      '<div style="font-size:9px;letter-spacing:1.5px;color:#77777f">' + escapar(r[0]) + '</div>' +
      '<div style="font-size:16px;color:' + laranja + '">' + escapar(r[1]) + '</div></td>' +
      '<td style="width:6px"></td>';
  }).join('');

  var blocoArquivo = modo === 'anexo'
    ? '<p style="margin:0 0 18px;color:#b6b6c0;font-size:14px;line-height:1.6">' +
      'O arquivo <b style="color:#fff">' + escapar(sample.name) + '</b> foi junto neste email, ' +
      'é só salvar. Se preferir, também dá para pegar pelo Drive:</p>'
    : '<p style="margin:0 0 18px;color:#b6b6c0;font-size:14px;line-height:1.6">' +
      'Seu sample está no Google Drive. Clique no botão para baixar:</p>';

  return '' +
  '<div style="margin:0;padding:24px 12px;background:#17171a;font-family:Segoe UI,Helvetica,Arial,sans-serif">' +
  '<div style="max-width:540px;margin:0 auto;background:#26262b;border:1px solid #121215;border-radius:8px;overflow:hidden">' +

    /* cabeçalho */
    '<div style="padding:18px 24px;background:linear-gradient(90deg,#3a3a42,#2b2b31);border-bottom:1px solid #121215">' +
      '<span style="display:inline-block;width:26px;height:26px;line-height:26px;text-align:center;' +
      'border-radius:5px;background:' + laranja + ';color:#1a1a1c;font-weight:bold;font-size:15px">B</span>' +
      '<span style="margin-left:10px;color:#e8e8ee;font-size:13px;letter-spacing:1.5px">' +
      escapar(CONFIG.STORE_NAME) + '</span>' +
    '</div>' +

    '<div style="padding:26px 24px">' +
      '<h1 style="margin:0 0 4px;font-size:21px;color:#fff">' + escapar(sample.name) + '</h1>' +
      '<p style="margin:0 0 20px;font-size:12px;color:#85858e">' +
        escapar(sample.category || '') + (sample.author ? ' · por ' + escapar(sample.author) : '') + '</p>' +

      (celulas ? '<table cellpadding="0" cellspacing="0" style="margin-bottom:22px"><tr>' + celulas + '</tr></table>' : '') +

      blocoArquivo +

      '<a href="' + linkVer + '" style="display:inline-block;padding:13px 26px;' +
      'background:' + laranja + ';color:#22160a;text-decoration:none;border-radius:4px;' +
      'font-weight:bold;font-size:13px;letter-spacing:.5px">BAIXAR O SAMPLE</a>' +

      '<p style="margin:12px 0 24px;font-size:11px;color:#67676f">' +
        'Link direto, se preferir: <a href="' + linkDownload + '" style="color:#8fd0ff">' +
        'download imediato</a></p>' +

      /* créditos */
      '<div style="padding:16px 18px;background:rgba(255,138,0,.09);border:1px solid #7a4506;border-radius:5px">' +
        '<div style="font-size:13px;color:' + laranja + ';font-weight:bold;margin-bottom:6px">A única regra: créditos</div>' +
        '<div style="font-size:13px;color:#b6b6c0;line-height:1.6">' +
          'Esse sample é de graça, inclusive para uso comercial. Em troca eu só peço que você ' +
          '<b style="color:#fff">dê os créditos</b> onde der: descrição do vídeo, Spotify, post, o que for. ' +
          (CONFIG.CREDITS_PDF_ID ? 'O PDF em anexo explica direitinho como fazer isso.' : '') +
        '</div>' +
      '</div>' +

      '<p style="margin:22px 0 0;font-size:12px;color:#85858e;line-height:1.6">' +
        'Fez alguma coisa com ele? Me manda, eu quero muito ouvir.<br>' +
        'Mais samples em <a href="' + CONFIG.SITE_URL + '" style="color:#8fd0ff">' +
        escapar(CONFIG.SITE_URL) + '</a></p>' +
    '</div>' +

    '<div style="padding:14px 24px;background:#1c1c20;border-top:1px solid #121215;' +
    'font-size:11px;color:#57575f">Você recebeu este email porque pediu este sample no site. ' +
    'Não guardo sua lista de emails para nada além do registro dos downloads.</div>' +

  '</div></div>';
}

function escapar(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}


/* =========================================================
   ANTI-SPAM
   ========================================================= */

function chaveEmail(email) {
  return Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, email.toLowerCase())
  );
}

function checarLimites(email) {
  var k = chaveEmail(email);

  /* intervalo entre pedidos */
  var cache = CacheService.getScriptCache();
  if (cache.get('cd_' + k)) {
    return { ok: false, error: 'Calma aí! Espera uns segundos antes de pedir outro sample.' };
  }

  /* limite do dia */
  var props = PropertiesService.getScriptProperties();
  var hoje = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyyMMdd');
  var contador = Number(props.getProperty('q_' + hoje + '_' + k) || 0);
  if (contador >= CONFIG.LIMITE_DIARIO) {
    return { ok: false, error: 'Você já pegou bastante coisa hoje :) Volta amanhã!' };
  }

  return { ok: true };
}

function marcarEnvio(email) {
  var k = chaveEmail(email);
  CacheService.getScriptCache().put('cd_' + k, '1', CONFIG.COOLDOWN_SEGUNDOS);

  var props = PropertiesService.getScriptProperties();
  var hoje = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyyMMdd');
  var chave = 'q_' + hoje + '_' + k;
  props.setProperty(chave, String(Number(props.getProperty(chave) || 0) + 1));
}

/**
 * Apaga os contadores de dias anteriores.
 * Crie um acionador diário para esta função (ver README, passo 6).
 */
function limparContadoresAntigos() {
  var props = PropertiesService.getScriptProperties();
  var hoje = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyyMMdd');
  var todas = props.getProperties();
  var apagadas = 0;
  Object.keys(todas).forEach(function (chave) {
    if (chave.indexOf('q_') === 0 && chave.indexOf('q_' + hoje) !== 0) {
      props.deleteProperty(chave);
      apagadas++;
    }
  });
  Logger.log('Contadores antigos apagados: ' + apagadas);
}


/* =========================================================
   LOG
   ========================================================= */

function registrarLog(email, sample, modo) {
  if (!CONFIG.LOG_SHEET_ID) return;
  try {
    var aba = SpreadsheetApp.openById(CONFIG.LOG_SHEET_ID).getSheets()[0];
    if (aba.getLastRow() === 0) {
      aba.appendRow(['Data', 'Email', 'Sample', 'ID do sample', 'Entrega']);
      aba.getRange(1, 1, 1, 5).setFontWeight('bold');
    }
    aba.appendRow([new Date(), email, sample.name, sample.id, modo]);
  } catch (err) {
    Logger.log('Não consegui gravar o log: ' + err.message);
  }
}


/** Últimos registros da planilha, do mais novo para o mais antigo. */
function lerLog(limite) {
  if (!CONFIG.LOG_SHEET_ID) {
    return {
      ok: true, downloads: [],
      aviso: 'Nenhuma planilha de log configurada. Crie uma planilha, cole o ID em ' +
             'LOG_SHEET_ID aqui no Codigo.gs e publique uma versão nova.'
    };
  }

  try {
    var aba = SpreadsheetApp.openById(CONFIG.LOG_SHEET_ID).getSheets()[0];
    var ultima = aba.getLastRow();
    if (ultima < 2) return { ok: true, downloads: [] };

    var primeira = Math.max(2, ultima - limite + 1);
    var linhas = aba.getRange(primeira, 1, ultima - primeira + 1, 5).getValues();

    return {
      ok: true,
      downloads: linhas.reverse().map(function (l) {
        return {
          data: (l[0] instanceof Date) ? l[0].toISOString() : String(l[0] || ''),
          email: String(l[1] || ''),
          sample: String(l[2] || ''),
          id: String(l[3] || ''),
          entrega: String(l[4] || '')
        };
      })
    };
  } catch (err) {
    return { ok: false, error: 'Não consegui abrir a planilha de log: ' + err.message };
  }
}


/* =========================================================
   AJUDANTES DE ADMINISTRAÇÃO
   ========================================================= */

/**
 * Lista os arquivos de uma pasta do Drive já no formato do samples.json.
 * Rode aqui no editor (menu Executar) e veja o resultado em "Registro de execuções".
 * Depois é só copiar e colar dentro de data/samples.json.
 */
function gerarCatalogoDaPasta() {
  var ID_DA_PASTA = 'COLE_AQUI_O_ID_DA_PASTA';
  Logger.log(JSON.stringify({ samples: listarPasta(ID_DA_PASTA) }, null, 2));
}

function listarPasta(idPasta) {
  if (!idPasta) return [];
  var pasta = DriveApp.getFolderById(idPasta);
  var arquivos = pasta.getFiles();
  var saida = [];

  while (arquivos.hasNext()) {
    var f = arquivos.next();
    var nome = f.getName().replace(/\.[^.]+$/, '');
    var bpm = (nome.match(/(\d{2,3})\s*bpm/i) || [])[1];
    var tom = (nome.match(/\b([A-G][#b]?)\s*(min|maj|m|menor|maior)?\b/) || [])[1];

    saida.push({
      id: nome.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
      name: nome,
      category: pasta.getName(),
      type: adivinharTipo(nome),
      bpm: bpm ? Number(bpm) : 140,
      key: tom || 'C',
      scale: /min|menor|m\b/i.test(nome) ? 'Menor' : '—',
      duration: '—',
      format: 'WAV',
      size: (f.getSize() / (1024 * 1024)).toFixed(1) + ' MB',
      author: 'Bon',
      tags: [],
      description: '',
      driveFileId: f.getId(),
      preview: '',
      color: '#ff8a00',
      steps: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    });
  }
  return saida;
}

function adivinharTipo(nome) {
  var n = nome.toLowerCase();
  if (/kick|bumbo/.test(n)) return 'kick';
  if (/808|sub|bass|baixo/.test(n)) return '808';
  if (/snare|caixa/.test(n)) return 'snare';
  if (/clap|palma/.test(n)) return 'clap';
  if (/hat|hh|chimbal/.test(n)) return 'hat';
  if (/perc|shaker|conga|tamb/.test(n)) return 'perc';
  if (/vox|vocal|voz/.test(n)) return 'vocal';
  if (/fx|riser|impact|sweep/.test(n)) return 'fx';
  if (/guit|viol|pluck|harp/.test(n)) return 'pluck';
  return 'melody';
}


/* =========================================================
   UTIL
   ========================================================= */

function emailValido(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
}

function json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/** Rode isto uma vez no editor para autorizar os acessos e testar o envio. */
function testarEnvio() {
  var meuEmail = Session.getEffectiveUser().getEmail();
  var lista = carregarCatalogo();
  Logger.log('Samples no catálogo: ' + lista.length);

  var comArquivo = lista.filter(function (s) { return s.driveFileId; });
  if (!comArquivo.length) {
    Logger.log('Nenhum sample tem driveFileId preenchido ainda. Preencha um em data/samples.json.');
    return;
  }
  var r = enviarSample(meuEmail, comArquivo[0]);
  Logger.log('Enviado para ' + meuEmail + ' no modo: ' + r.modo);
}
