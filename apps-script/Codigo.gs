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

  /* O sample vai ANEXADO no email. O link do Drive só entra quando o
     arquivo é grande demais para caber — o Gmail corta em 25 MB.
     Enquanto vai anexado, o arquivo nem precisa ser público no Drive. */
  ATTACH_MAX_MB: 20,

  /* Planilha de log (opcional). Cole o ID da planilha. */
  LOG_SHEET_ID: '',

  /* Anti-spam */
  COOLDOWN_SEGUNDOS: 40,   // intervalo mínimo entre dois pedidos do mesmo email
  LIMITE_DIARIO: 25,       // pedidos por email por dia

  /* Senha do painel, usada na aba DOWNLOADS.
     Troque por qualquer coisa difícil de adivinhar. */
  ADMIN_TOKEN: 'troque-isto-por-algo-secreto'
};


/* ═══════════════════════════════════════════════════════════════════
   ATUALIZANDO O SCRIPT?

   Tudo daqui para BAIXO é código. Tudo daqui para CIMA é a sua
   configuração.

   Para atualizar sem perder o que você preencheu:
     1. no editor do Google, clique nesta linha
     2. Ctrl+Shift+End  (seleciona daqui até o fim)
     3. cole o código novo por cima
     4. Implantar → Gerenciar implantações → ✏️ → Versão: Nova versão

   O CONFIG lá em cima fica intacto.
   ═══════════════════════════════════════════════════════════════════ */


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
  var tamanhoMB = arquivo.getSize() / (1024 * 1024);
  var linkVer = 'https://drive.google.com/file/d/' + sample.driveFileId + '/view';

  /* A regra é anexar. Só cai no link quando não cabe no email. */
  var modo = tamanhoMB <= CONFIG.ATTACH_MAX_MB ? 'anexo' : 'link';

  var creditos = null;
  if (CONFIG.CREDITS_PDF_ID) {
    try { creditos = DriveApp.getFileById(CONFIG.CREDITS_PDF_ID).getBlob(); }
    catch (err) { /* segue sem o PDF */ }
  }

  function montarOpcoes(comoVai) {
    var anexos = [];
    if (comoVai === 'anexo') anexos.push(arquivo.getBlob());
    if (creditos) anexos.push(creditos);

    var opcoes = {
      name: CONFIG.STORE_NAME,
      htmlBody: montarEmail(sample, comoVai, linkVer),
      attachments: anexos
    };
    if (CONFIG.REPLY_TO) opcoes.replyTo = CONFIG.REPLY_TO;
    return opcoes;
  }

  function enviar(comoVai) {
    MailApp.sendEmail(email, 'Seu sample: ' + sample.name,
                      corpoTexto(sample, comoVai, linkVer), montarOpcoes(comoVai));
  }

  if (modo === 'anexo') {
    try {
      enviar('anexo');
      return { modo: 'anexo' };
    } catch (err) {
      /* passou do limite do Gmail: reenvia como link */
      modo = 'link';
    }
  }

  /* Só agora o arquivo precisa ser acessível por link. */
  try {
    arquivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    throw new Error('O arquivo é grande demais para anexar e eu não consegui ' +
                    'liberar o link dele no Drive. Avise o dono da loja.');
  }

  enviar('link');
  return { modo: 'link' };
}

function corpoTexto(sample, modo, link) {
  return sample.name + '\n\n' +
    (modo === 'anexo'
      ? 'O arquivo está anexado neste email.'
      : 'O arquivo é grande demais para anexar, então está aqui: ' + link) + '\n\n' +
    'A única condição de uso: dê os créditos quando usar.\n\n' +
    CONFIG.STORE_NAME + '\n' + CONFIG.SITE_URL;
}

/* ---------------------------------------------------------------
   O email é de propósito simples: fundo claro, uma coluna, tabelas.
   Cliente de email não é navegador — nada de flex, grid ou CSS externo.
   --------------------------------------------------------------- */
function montarEmail(sample, modo, linkVer) {
  var laranja = '#ff8a00';
  var tinta = '#18181b';
  var suave = '#71717a';
  var borda = '#e7e7ea';

  /* linha de informações: só o que existe */
  var dados = [
    ['BPM', sample.bpm],
    ['TOM', sample.key && sample.key !== '—'
            ? sample.key + (sample.scale === 'Menor' ? 'm' : '') : null],
    ['DURAÇÃO', sample.duration],
    ['ARQUIVO', sample.format]
  ].filter(function (d) { return d[1] && d[1] !== '—'; });

  var celulas = dados.map(function (d) {
    return '<td style="padding:0 22px 0 0;vertical-align:top">' +
             '<div style="font-size:11px;letter-spacing:.07em;color:#a1a1aa;' +
             'text-transform:uppercase;padding-bottom:3px">' + escapar(d[0]) + '</div>' +
             '<div style="font-size:15px;color:' + tinta + ';font-weight:600">' +
               escapar(d[1]) + '</div>' +
           '</td>';
  }).join('');

  var blocoArquivo = modo === 'anexo'
    ? '<p style="margin:0;font-size:15px;line-height:1.6;color:#3f3f46">' +
        'O arquivo está <strong>anexado neste email</strong>. É só salvar e jogar na sua DAW.' +
      '</p>'
    : '<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#3f3f46">' +
        'Esse ficou grande demais para anexar no email, então deixei no Drive:' +
      '</p>' +
      '<a href="' + linkVer + '" style="display:inline-block;padding:12px 22px;' +
      'background:' + tinta + ';color:#ffffff;text-decoration:none;border-radius:8px;' +
      'font-size:14px;font-weight:600">Baixar o arquivo</a>';

  return '' +
'<div style="margin:0;padding:32px 16px;background:#f4f4f5;' +
     'font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif">' +

  '<table width="100%" cellpadding="0" cellspacing="0" border="0" ' +
         'style="max-width:520px;margin:0 auto;background:#ffffff;' +
         'border:1px solid ' + borda + ';border-radius:14px">' +

    /* cabeçalho */
    '<tr><td style="padding:30px 32px 0">' +
      '<table cellpadding="0" cellspacing="0" border="0"><tr>' +
        '<td style="padding-right:9px">' +
          '<div style="width:22px;height:22px;border-radius:6px;background:' + laranja + ';' +
               'color:#241300;font-weight:700;font-size:13px;text-align:center;' +
               'line-height:22px">B</div>' +
        '</td>' +
        '<td style="font-size:12px;letter-spacing:.09em;color:#a1a1aa;' +
                   'text-transform:uppercase">' + escapar(CONFIG.STORE_NAME) + '</td>' +
      '</tr></table>' +
    '</td></tr>' +

    /* nome do sample */
    '<tr><td style="padding:22px 32px 0">' +
      '<h1 style="margin:0 0 4px;font-size:25px;line-height:1.25;color:' + tinta + ';' +
                 'font-weight:600">' + escapar(sample.name) + '</h1>' +
      '<p style="margin:0;font-size:14px;color:' + suave + '">' +
        escapar(sample.category || '') +
        (sample.author ? ' · por ' + escapar(sample.author) : '') + '</p>' +
    '</td></tr>' +

    /* dados técnicos */
    (celulas
      ? '<tr><td style="padding:24px 32px 0">' +
          '<table cellpadding="0" cellspacing="0" border="0"><tr>' + celulas + '</tr></table>' +
        '</td></tr>'
      : '') +

    /* arquivo */
    '<tr><td style="padding:24px 32px 0">' + blocoArquivo + '</td></tr>' +

    /* créditos */
    '<tr><td style="padding:26px 32px 0">' +
      '<table width="100%" cellpadding="0" cellspacing="0" border="0" ' +
             'style="background:#fdf8f2;border-radius:10px">' +
        '<tr><td style="padding:18px 20px;border-left:3px solid ' + laranja + ';' +
                       'border-radius:10px">' +
          '<div style="font-size:15px;font-weight:600;color:' + tinta + ';' +
                      'padding-bottom:7px">A única regra: dê os créditos</div>' +
          '<div style="font-size:14px;line-height:1.6;color:#52525b">' +
            'O sample é seu, de graça, inclusive para uso comercial. Em troca eu só peço ' +
            'que você me credite onde der: descrição do vídeo, Spotify, post, o que for. ' +
            (CONFIG.CREDITS_PDF_ID
              ? 'O PDF em anexo mostra como.'
              : '') +
          '</div>' +
        '</td></tr>' +
      '</table>' +
    '</td></tr>' +

    /* rodapé */
    '<tr><td style="padding:26px 32px 28px">' +
      '<div style="border-top:1px solid ' + borda + ';padding-top:20px;' +
                  'font-size:14px;line-height:1.6;color:' + suave + '">' +
        'Fez alguma coisa com ele? Me manda, eu quero muito ouvir.<br>' +
        '<a href="' + CONFIG.SITE_URL + '" style="color:' + tinta + ';font-weight:500">' +
          'Mais samples aqui</a>' +
      '</div>' +
    '</td></tr>' +

  '</table>' +

  '<p style="max-width:520px;margin:16px auto 0;font-size:12px;line-height:1.5;' +
            'color:#a1a1aa;text-align:center">' +
    'Você recebeu este email porque pediu este sample no site.<br>' +
    'Não uso seu endereço para mais nada além do registro do download.' +
  '</p>' +

'</div>';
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
