/* =========================================================
   admin.js — painel de administração da loja.

   Grava direto no repositório do GitHub pela API oficial.
   O token fica só no localStorage deste navegador; nada é
   enviado para nenhum servidor além do próprio GitHub
   (e do seu Apps Script, na aba de downloads).
   ========================================================= */

(function () {
  'use strict';

  var CFG = window.STORE_CONFIG || {};

  var G = { owner: '', repo: '', token: '' };
  var catalogo = { samples: [] };
  var shaCatalogo = null;
  var sujo = 0;                 // quantas alterações esperam o SALVAR
  var busca = '';
  var editando = null;          // id do sample aberto no editor
  var novo = null;              // sample sendo preparado na aba NOVO

  var CHAVE_TOKEN = 'bss_admin_token';
  var CHAVE_REPO = 'bss_admin_repo';
  var CHAVE_ADMIN = 'bss_admin_apps';

  var NOTAS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function mmss(seg) {
    seg = Math.max(0, Math.floor(seg || 0));
    return Math.floor(seg / 60) + ':' + ('0' + (seg % 60)).slice(-2);
  }

  function tamanho(bytes) {
    var mb = bytes / (1024 * 1024);
    return mb >= 1 ? mb.toFixed(1) + ' MB' : Math.round(bytes / 1024) + ' KB';
  }

  function hint(msg) {
    $('#hintText').textContent = msg ||
      'Painel de administração. As alterações só vão para o ar quando você clicar em SALVAR.';
  }

  var timerToast;
  function toast(msg, tipo) {
    var el = $('#toast');
    el.className = 'toast ' + (tipo || 'ok');
    el.innerHTML = msg;
    clearTimeout(timerToast);
    timerToast = setTimeout(function () { el.classList.add('hidden'); }, 4200);
  }

  document.addEventListener('mouseover', function (e) {
    var el = e.target.closest('[data-hint]');
    if (el) hint(el.getAttribute('data-hint'));
  });

  /* =========================================================
     GITHUB
     ========================================================= */

  function mensagemGh(status, dados) {
    if (status === 401) return 'Token inválido ou expirado. Saia e entre com um token novo.';
    if (status === 403) return 'O token não tem permissão de escrita. Confira se marcou Contents: Read and write.';
    if (status === 404) return 'Repositório não encontrado — ou o token não tem acesso a ele.';
    if (status === 409) return 'Alguém mudou o arquivo antes de você. Recarregue a página e refaça.';
    if (status === 422) return 'O GitHub recusou o envio: ' + ((dados && dados.message) || 'dados inválidos');
    return 'Erro do GitHub (' + status + '): ' + ((dados && dados.message) || 'sem detalhe');
  }

  function gh(caminho, opcoes) {
    opcoes = opcoes || {};
    return fetch('https://api.github.com' + caminho, {
      method: opcoes.metodo || 'GET',
      headers: {
        'Authorization': 'Bearer ' + G.token,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json'
      },
      body: opcoes.corpo ? JSON.stringify(opcoes.corpo) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) {
          var erro = new Error(mensagemGh(r.status, d));
          erro.status = r.status;
          throw erro;
        }
        return d;
      });
    }, function () {
      throw new Error('Sem conexão com o GitHub. Confira sua internet.');
    });
  }

  function raiz() { return '/repos/' + G.owner + '/' + G.repo + '/contents/'; }

  function b64DeBytes(bytes) {
    var texto = '', pedaco = 0x8000;
    for (var i = 0; i < bytes.length; i += pedaco) {
      texto += String.fromCharCode.apply(null, bytes.subarray(i, i + pedaco));
    }
    return btoa(texto);
  }

  function b64DeTexto(txt) { return b64DeBytes(new TextEncoder().encode(txt)); }

  function textoDeB64(b64) {
    var bin = atob(String(b64).replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  function pegarSha(caminho) {
    return gh(raiz() + caminho).then(function (d) { return d.sha; })
      .catch(function (e) {
        if (e.status === 404) return null;
        throw e;
      });
  }

  function gravar(caminho, conteudoB64, mensagem, sha) {
    var corpo = { message: mensagem, content: conteudoB64 };
    if (sha) corpo.sha = sha;
    return gh(raiz() + caminho, { metodo: 'PUT', corpo: corpo });
  }

  function apagar(caminho, mensagem) {
    return pegarSha(caminho).then(function (sha) {
      if (!sha) return null;
      return gh(raiz() + caminho, {
        metodo: 'DELETE', corpo: { message: mensagem, sha: sha }
      });
    });
  }

  function carregarCatalogo() {
    return gh(raiz() + 'data/samples.json').then(function (d) {
      shaCatalogo = d.sha;
      catalogo = JSON.parse(textoDeB64(d.content));
      if (!Array.isArray(catalogo.samples)) catalogo.samples = [];
    });
  }

  function salvarCatalogo(mensagem) {
    return gravar('data/samples.json', b64DeTexto(JSON.stringify(catalogo, null, 2)),
                  mensagem, shaCatalogo)
      .then(function (d) { shaCatalogo = d.content.sha; });
  }

  /* =========================================================
     LOGIN
     ========================================================= */

  function repoDaUrl() {
    var m = location.hostname.match(/^([^.]+)\.github\.io$/i);
    if (!m) return '';
    var partes = location.pathname.split('/').filter(Boolean);
    var repo = partes.length > 1 ? partes[0] : m[1] + '.github.io';
    return m[1] + '/' + repo;
  }

  function entrar(repoTexto, token) {
    var partes = String(repoTexto || '').trim().replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/, '').split('/').filter(Boolean);
    if (partes.length < 2) {
      return Promise.reject(new Error('Escreva o repositório no formato usuario/repositorio.'));
    }
    if (!token) return Promise.reject(new Error('Cole o token do GitHub.'));

    G.owner = partes[0];
    G.repo = partes[1];
    G.token = token.trim();

    return gh('/repos/' + G.owner + '/' + G.repo).then(function (r) {
      if (!r.permissions || !r.permissions.push) {
        throw new Error('Este token consegue ler, mas não escrever neste repositório. ' +
                        'Confira a permissão Contents: Read and write.');
      }
      return carregarCatalogo();
    });
  }

  function sair() {
    try {
      localStorage.removeItem(CHAVE_TOKEN);
      localStorage.removeItem(CHAVE_REPO);
    } catch (e) { /* sem storage, tudo bem */ }
    location.reload();
  }

  function mostrarPainel() {
    $('#login').classList.add('hidden');
    $('#repoNome').textContent = G.owner + '/' + G.repo;
    renderTudo();
  }

  /* =========================================================
     ALTERAÇÕES PENDENTES
     ========================================================= */

  function marcarSujo(n) {
    sujo += (n === undefined ? 1 : n);
    if (sujo < 0) sujo = 0;
    $('#pendenteN').textContent = sujo;
    $('#pendente').classList.toggle('hidden', sujo === 0);
    $('#btnSalvar').disabled = sujo === 0;
  }

  function limparSujo() { sujo = 0; marcarSujo(0); }

  window.addEventListener('beforeunload', function (e) {
    if (sujo > 0) { e.preventDefault(); e.returnValue = ''; }
  });

  /* =========================================================
     ABAS
     ========================================================= */

  $$('.aba').forEach(function (b) {
    b.addEventListener('click', function () {
      var alvo = b.getAttribute('data-aba');
      $$('.aba').forEach(function (o) { o.classList.toggle('active', o === b); });
      $$('.painel-sec').forEach(function (s) {
        s.classList.toggle('hidden', s.id !== 'sec' + alvo.charAt(0).toUpperCase() + alvo.slice(1));
      });
      if (alvo === 'downloads') carregarDownloads();
    });
  });

  function renderTudo() {
    renderSamples();
    renderPastas();
    encherSelects();
  }

  /* =========================================================
     SAMPLES
     ========================================================= */

  function categorias() {
    var vistas = [];
    catalogo.samples.forEach(function (s) {
      var c = s.category || 'Outros';
      if (vistas.indexOf(c) === -1) vistas.push(c);
    });
    (catalogo.categorias || []).forEach(function (c) {
      if (vistas.indexOf(c) === -1) vistas.push(c);
    });
    return vistas.sort();
  }

  function tomDe(s) {
    if (!s.key || s.key === '—') return '—';
    return s.key + (s.scale === 'Menor' ? 'm' : '');
  }

  function renderSamples() {
    var lista = catalogo.samples.filter(function (s) {
      if (!busca) return true;
      var texto = [s.name, s.key, s.category, s.bpm].concat(s.tags || []).join(' ').toLowerCase();
      return texto.indexOf(busca) !== -1;
    });

    $('#nSamples').textContent = catalogo.samples.length;

    if (!lista.length) {
      $('#listaSamples').innerHTML = '<div class="vazio">' +
        (catalogo.samples.length ? 'Nada bate com esse filtro.'
                                 : 'Nenhum sample ainda. Vá em <b>+ NOVO SAMPLE</b>.') + '</div>';
      return;
    }

    $('#listaSamples').innerHTML = lista.map(function (s) {
      var i = catalogo.samples.indexOf(s);
      var fora = s.publicado === false;
      return '' +
      '<div class="linha' + (fora ? ' fora' : '') + '" data-id="' + esc(s.id) + '">' +
        '<span class="l-ordem">' +
          '<button class="l-mini" data-mover="-1" data-id="' + esc(s.id) + '" ' +
                  (i === 0 ? 'disabled' : '') + ' aria-label="Subir">▲</button>' +
          '<button class="l-mini" data-mover="1" data-id="' + esc(s.id) + '" ' +
                  (i === catalogo.samples.length - 1 ? 'disabled' : '') + ' aria-label="Descer">▼</button>' +
        '</span>' +
        '<span class="l-cor" style="background:' + esc(s.color || '#ff8a00') + '"></span>' +
        '<div class="l-nome">' +
          '<b>' + esc(s.name) + '</b>' +
          '<i>' + esc(s.category || 'sem pasta') + (s.demo ? ' · exemplo' : '') + '</i>' +
        '</div>' +
        '<span class="l-meta">' + esc(s.bpm || '—') + '<u>BPM</u></span>' +
        '<span class="l-meta">' + esc(tomDe(s)) + '<u>TOM</u></span>' +
        '<span class="l-meta">' + esc(s.duration || '—') + '<u>DUR</u></span>' +
        '<span class="l-badge ' + (fora ? 'off' : (s.driveFileId ? 'ok' : 'aviso')) + '">' +
          (fora ? 'fora do ar' : (s.driveFileId ? 'no ar' : 'sem arquivo')) + '</span>' +
        '<button class="l-btn" data-editar="' + esc(s.id) + '">editar</button>' +
        '<button class="l-btn perigo" data-apagar="' + esc(s.id) + '">apagar</button>' +
      '</div>' +
      '<div class="editor' + (editando === s.id ? '' : ' hidden') + '" data-editor="' + esc(s.id) + '">' +
        (editando === s.id ? camposEditor(s) : '') +
      '</div>';
    }).join('');
  }

  function camposEditor(s) {
    var cats = categorias().map(function (c) {
      return '<option value="' + esc(c) + '"' + (c === s.category ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');

    var toms = ['—'].concat(NOTAS).map(function (n) {
      return '<option value="' + esc(n) + '"' + (n === (s.key || '—') ? ' selected' : '') + '>' + esc(n) + '</option>';
    }).join('');

    var escalas = ['Menor', 'Maior', '—'].map(function (e) {
      return '<option value="' + esc(e) + '"' + (e === (s.scale || '—') ? ' selected' : '') + '>' + esc(e) + '</option>';
    }).join('');

    return '' +
    '<div class="ed-grade">' +
      campo('NOME', '<input type="text" class="campo" data-c="name" value="' + esc(s.name) + '">', true) +
      campo('PASTA', '<select class="campo" data-c="category">' + cats + '</select>') +
      campo('BPM', '<input type="number" class="campo" data-c="bpm" value="' + esc(s.bpm || '') + '">') +
      campo('TOM', '<select class="campo" data-c="key">' + toms + '</select>') +
      campo('ESCALA', '<select class="campo" data-c="scale">' + escalas + '</select>') +
      campo('COR', '<input type="color" class="campo campo-cor" data-c="color" value="' +
            esc(s.color || '#ff8a00') + '">') +
      campo('NO AR', '<label class="liga"><input type="checkbox" data-c="publicado"' +
            (s.publicado === false ? '' : ' checked') + '><span></span></label>') +
      campo('LINK DO DRIVE', '<input type="text" class="campo" data-c="driveFileId" value="' +
            esc(s.driveFileId || '') + '" placeholder="cole o link do Drive ou o ID">', true) +
      campo('TAGS', '<input type="text" class="campo" data-c="tags" value="' +
            esc((s.tags || []).join(', ')) + '">', true) +
      campo('DESCRIÇÃO', '<textarea class="campo" rows="3" data-c="description">' +
            esc(s.description || '') + '</textarea>', true) +
    '</div>' +
    '<div class="ed-rodape">' +
      '<span class="ed-tec">id: <code>' + esc(s.id) + '</code>' +
        (s.preview ? ' · preview: <code>' + esc(s.preview) + '</code>' : ' · sem preview') + '</span>' +
      '<button class="fl-btn" data-fechar-ed>Fechar</button>' +
    '</div>';

    function campo(rotulo, html, largo) {
      return '<label class="campo-bloco' + (largo ? ' wide' : '') + '">' +
             '<span class="campo-label">' + rotulo + '</span>' + html + '</label>';
    }
  }

  function idDoDrive(texto) {
    texto = String(texto || '').trim();
    var m = texto.match(/\/d\/([a-zA-Z0-9_-]{20,})/) || texto.match(/[?&]id=([a-zA-Z0-9_-]{20,})/);
    if (m) return m[1];
    return /^[a-zA-Z0-9_-]{20,}$/.test(texto) ? texto : '';
  }

  $('#listaSamples').addEventListener('click', function (e) {
    var alvo;

    if ((alvo = e.target.closest('[data-mover]'))) {
      mover(alvo.getAttribute('data-id'), +alvo.getAttribute('data-mover'));
      return;
    }
    if ((alvo = e.target.closest('[data-editar]'))) {
      var id = alvo.getAttribute('data-editar');
      editando = editando === id ? null : id;
      renderSamples();
      return;
    }
    if (e.target.closest('[data-fechar-ed]')) { editando = null; renderSamples(); return; }
    if ((alvo = e.target.closest('[data-apagar]'))) { apagarSample(alvo.getAttribute('data-apagar')); }
  });

  /* qualquer mudança nos campos do editor já entra no catálogo em memória */
  $('#listaSamples').addEventListener('input', aplicarCampo);
  $('#listaSamples').addEventListener('change', aplicarCampo);

  function aplicarCampo(e) {
    var campo = e.target.closest('[data-c]');
    if (!campo) return;
    var caixa = campo.closest('[data-editor]');
    if (!caixa) return;

    var s = achar(caixa.getAttribute('data-editor'));
    if (!s) return;
    var chave = campo.getAttribute('data-c');
    var valor = campo.type === 'checkbox' ? campo.checked : campo.value;

    if (chave === 'bpm') valor = Number(valor) || null;
    else if (chave === 'tags') {
      valor = String(valor).split(',').map(function (t) { return t.trim(); }).filter(Boolean);
    } else if (chave === 'publicado') {
      if (valor) delete s.publicado; else s.publicado = false;
      marcarSujo(); renderSamplesDepois(); return;
    } else if (chave === 'driveFileId') {
      var extraido = idDoDrive(valor);
      if (extraido && extraido !== valor) campo.value = extraido;
      valor = extraido;
    }

    s[chave] = valor;
    marcarSujo();
    renderSamplesDepois();
  }

  /* redesenha a lista sem fechar o editor nem perder o foco do campo */
  var timerRedesenho;
  function renderSamplesDepois() {
    clearTimeout(timerRedesenho);
    timerRedesenho = setTimeout(function () {
      var ativo = document.activeElement;
      var marca = ativo && ativo.getAttribute ? ativo.getAttribute('data-c') : null;
      var pos = ativo && ativo.selectionStart;
      renderSamples();
      if (marca) {
        var volta = $('[data-editor="' + editando + '"] [data-c="' + marca + '"]');
        if (volta) {
          volta.focus();
          try { volta.setSelectionRange(pos, pos); } catch (err) { /* select/color não têm */ }
        }
      }
    }, 420);
  }

  function achar(id) {
    for (var i = 0; i < catalogo.samples.length; i++) {
      if (catalogo.samples[i].id === id) return catalogo.samples[i];
    }
    return null;
  }

  function mover(id, direcao) {
    var i = catalogo.samples.indexOf(achar(id));
    var j = i + direcao;
    if (i < 0 || j < 0 || j >= catalogo.samples.length) return;
    var tmp = catalogo.samples[i];
    catalogo.samples[i] = catalogo.samples[j];
    catalogo.samples[j] = tmp;
    marcarSujo();
    renderSamples();
  }

  function apagarSample(id) {
    var s = achar(id);
    if (!s) return;
    if (!confirm('Apagar "' + s.name + '" do catálogo?\n\n' +
                 'O arquivo original no Google Drive não é tocado — só sai da loja.' +
                 (s.preview ? '\nO preview ' + s.preview + ' também será apagado do repositório.' : ''))) return;

    var i = catalogo.samples.indexOf(s);
    catalogo.samples.splice(i, 1);
    if (editando === id) editando = null;
    marcarSujo();
    renderSamples();
    renderPastas();

    if (s.preview) {
      apagar(s.preview, 'remove o preview de ' + s.name)
        .then(function () { toast('Preview apagado do repositório.'); })
        .catch(function (e) { toast('Sample tirado da lista, mas o preview não saiu: ' + esc(e.message), 'erro'); });
    }
  }

  $('#buscaAdmin').addEventListener('input', function (e) {
    busca = e.target.value.toLowerCase().trim();
    renderSamples();
  });

  /* =========================================================
     PASTAS
     ========================================================= */

  function renderPastas() {
    var cats = categorias();
    $('#nPastas').textContent = cats.length;

    if (!cats.length) {
      $('#listaPastas').innerHTML = '<div class="vazio">Nenhuma pasta ainda.</div>';
      return;
    }

    $('#listaPastas').innerHTML = cats.map(function (c) {
      var n = catalogo.samples.filter(function (s) { return (s.category || 'Outros') === c; }).length;
      return '' +
      '<div class="linha">' +
        '<span class="l-pasta-ico"></span>' +
        '<input type="text" class="campo l-pasta-nome" value="' + esc(c) + '" data-pasta="' + esc(c) + '">' +
        '<span class="l-meta">' + n + '<u>SAMPLES</u></span>' +
        '<button class="l-btn perigo" data-apagar-pasta="' + esc(c) + '"' +
                (n ? ' disabled title="mova os samples para outra pasta antes"' : '') + '>apagar</button>' +
      '</div>';
    }).join('');
  }

  $('#listaPastas').addEventListener('change', function (e) {
    var campo = e.target.closest('[data-pasta]');
    if (!campo) return;
    var antiga = campo.getAttribute('data-pasta');
    var nova = campo.value.trim();
    if (!nova || nova === antiga) { campo.value = antiga; return; }

    catalogo.samples.forEach(function (s) {
      if ((s.category || 'Outros') === antiga) s.category = nova;
    });
    if (catalogo.categorias) {
      catalogo.categorias = catalogo.categorias.map(function (c) { return c === antiga ? nova : c; });
    }
    marcarSujo();
    renderTudo();
    toast('Pasta renomeada para <b>' + esc(nova) + '</b>.');
  });

  $('#listaPastas').addEventListener('click', function (e) {
    var b = e.target.closest('[data-apagar-pasta]');
    if (!b || b.disabled) return;
    var c = b.getAttribute('data-apagar-pasta');
    catalogo.categorias = (catalogo.categorias || []).filter(function (x) { return x !== c; });
    marcarSujo();
    renderTudo();
    toast('Pasta <b>' + esc(c) + '</b> apagada.');
  });

  $('#btnCriarPasta').addEventListener('click', function () {
    var nome = $('#novaPasta').value.trim();
    if (!nome) return;
    if (categorias().indexOf(nome) !== -1) { toast('Já existe uma pasta com esse nome.', 'erro'); return; }
    catalogo.categorias = (catalogo.categorias || []).concat([nome]);
    $('#novaPasta').value = '';
    marcarSujo();
    renderTudo();
    toast('Pasta <b>' + esc(nome) + '</b> criada. Ela aparece na loja quando tiver samples dentro.');
  });

  function encherSelects() {
    var cats = categorias();
    if (!cats.length) cats = ['Melodias'];
    $('#fCategoria').innerHTML = cats.map(function (c) {
      return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
    }).join('');
    $('#fTom').innerHTML = ['—'].concat(NOTAS).map(function (n) {
      return '<option value="' + esc(n) + '">' + esc(n) + '</option>';
    }).join('');
  }

  /* =========================================================
     ÁUDIO — análise e preview
     ========================================================= */

  var TAXA_PREVIEW = 32000;          // padrão: 16 kHz de banda, arquivo pequeno
  var REAPROVEITAR_ATE = 4 * 1024 * 1024;   // MP3/M4A menor que isso vai como está

  /* Se o arquivo já é comprimido e pequeno, reencodar para WAV só engordaria:
     um MP3 de 540 KB viraria um WAV de 2 MB. Nesse caso usamos o próprio. */
  function jaEhPreview(arquivo) {
    var comprimido = /audio\/(mpeg|mp4|aac|ogg|webm)/.test(arquivo.type || '') ||
                     /\.(mp3|m4a|aac|ogg|oga|opus|webm)$/i.test(arquivo.name);
    return comprimido && arquivo.size <= REAPROVEITAR_ATE;
  }

  function extensaoDe(nome) {
    var m = String(nome).match(/\.([a-z0-9]+)$/i);
    return m ? m[1].toLowerCase() : 'bin';
  }

  var TIPOS = { mp3:'audio/mpeg', m4a:'audio/mp4', aac:'audio/aac', ogg:'audio/ogg',
                oga:'audio/ogg', opus:'audio/ogg', webm:'audio/webm', wav:'audio/wav' };

  function decodificar(arquivo) {
    var AC = window.AudioContext || window.webkitAudioContext;
    var ctx = new AC();
    return arquivo.arrayBuffer()
      .then(function (ab) {
        return new Promise(function (ok, falhou) { ctx.decodeAudioData(ab, ok, falhou); });
      })
      .then(function (buf) { ctx.close(); return buf; },
            function (e) { ctx.close(); throw new Error('Não consegui ler esse arquivo de áudio.'); });
  }

  function paraMono(buffer, taxa) {
    taxa = taxa || TAXA_PREVIEW;
    var total = Math.ceil(buffer.duration * taxa);
    var off = new OfflineAudioContext(1, total, taxa);
    var fonte = off.createBufferSource();
    fonte.buffer = buffer;
    fonte.connect(off.destination);
    fonte.start();
    return off.startRendering();
  }

  function escreverWav(dados, taxa) {
    var n = dados.length;
    var ab = new ArrayBuffer(44 + n * 2);
    var v = new DataView(ab);
    function txt(off, s) { for (var i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); }

    txt(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); txt(8, 'WAVE');
    txt(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, taxa, true); v.setUint32(28, taxa * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    txt(36, 'data'); v.setUint32(40, n * 2, true);

    for (var i = 0; i < n; i++) {
      var x = dados[i];
      if (x > 1) x = 1; else if (x < -1) x = -1;
      v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
    }
    return new Uint8Array(ab);
  }

  /**
   * Le canais, taxa e bits direto do cabecalho do WAV.
   * Precisa ser assim: decodeAudioData reamostra tudo para a taxa do
   * navegador, entao buffer.sampleRate mentiria sobre o arquivo.
   */
  function specsWav(ab) {
    var v = new DataView(ab);
    if (v.byteLength < 44) return null;
    var marca = String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3));
    if (marca !== 'RIFF') return null;

    var pos = 12;
    while (pos + 8 <= v.byteLength) {
      var id = String.fromCharCode(v.getUint8(pos), v.getUint8(pos + 1),
                                   v.getUint8(pos + 2), v.getUint8(pos + 3));
      var tam = v.getUint32(pos + 4, true);
      if (id === 'fmt ') {
        return {
          canais: v.getUint16(pos + 10, true),
          taxa: v.getUint32(pos + 12, true),
          bits: v.getUint16(pos + 22, true)
        };
      }
      pos += 8 + tam + (tam & 1);
    }
    return null;
  }

  /** Texto do formato que aparece para quem visita a loja. */
  function formatoDe(item) {
    var canais = (item.specs ? item.specs.canais : item.canais) === 2 ? 'estéreo' : 'mono';
    if (item.specs) {
      return 'WAV ' + item.specs.bits + '-bit / ' +
             (item.specs.taxa / 1000) + ' kHz ' + canais;
    }
    return extensaoDe(item.arquivo.name).toUpperCase() + ' ' + canais;
  }

  function calcularPicos(buffer, quantidade) {
    quantidade = quantidade || 240;
    var dados = buffer.getChannelData(0);
    var balde = Math.max(1, Math.floor(dados.length / quantidade));
    var picos = [], teto = 0;

    for (var i = 0; i < quantidade; i++) {
      var pico = 0, fim = Math.min((i + 1) * balde, dados.length);
      for (var j = i * balde; j < fim; j++) {
        var a = dados[j] < 0 ? -dados[j] : dados[j];
        if (a > pico) pico = a;
      }
      picos.push(pico);
      if (pico > teto) teto = pico;
    }
    if (!teto) teto = 1;
    return picos.map(function (p) { return Math.round(p / teto * 100); });
  }

  /* Mesma conta da ferramenta em Python: um loop fechado tem duração exata. */
  function detectarBpm(nome, dur) {
    var candidatos = [];
    [1, 2, 4, 8, 16, 32, 64].forEach(function (compassos) {
      var bpm = compassos * 4 * 60 / dur;
      if (bpm >= 60 && bpm <= 200 && Math.abs(bpm - Math.round(bpm)) < 0.06) {
        candidatos.push({ bpm: Math.round(bpm), compassos: compassos });
      }
    });

    var m = nome.match(/(\d{1,3})\s*bpm/i);
    var doNome = m ? Number(m[1]) : null;

    if (doNome) {
      for (var i = 0; i < candidatos.length; i++) {
        if (candidatos[i].bpm === doNome) {
          return { bpm: doNome, motivo: 'o nome do arquivo bate com a duração', compassos: candidatos[i].compassos };
        }
      }
      for (var k = 0; k < candidatos.length; k++) {
        if (doNome < 40 && String(candidatos[k].bpm).indexOf(String(doNome)) === 0) {
          return { bpm: candidatos[k].bpm, compassos: candidatos[k].compassos,
                   motivo: 'o nome dizia "' + doNome + 'bpm", mas a duração mostra ' + candidatos[k].bpm };
        }
      }
      if (doNome >= 40) return { bpm: doNome, motivo: 'veio do nome do arquivo' };
    }
    if (candidatos.length) {
      return { bpm: candidatos[0].bpm, compassos: candidatos[0].compassos,
               motivo: 'calculado pela duração do loop' };
    }
    return { bpm: 120, motivo: 'não descobri — confira na mão' };
  }

  function detectarTom(nome) {
    var m = nome.match(/\b([A-G][#b]?)\s*(m(?:in(?:or)?)?|menor|maj(?:or)?|maior)?\b(?![a-zA-Z])/);
    if (!m) return { key: '—', scale: '—' };
    var tom = m[1];
    var suf = (m[2] || '').toLowerCase();
    var escala = '—';
    if (/^(m|min|minor|menor)/.test(suf)) escala = 'Menor';
    else if (/^(maj|maior)/.test(suf)) escala = 'Maior';
    return { key: tom, scale: escala };
  }

  function idDoNome(nome) {
    return nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60);
  }

  function nomeLimpo(base) {
    return base
      .replace(/[\[\]()_]+/g, ' ')
      .replace(/\d{1,3}\s*bpm/ig, '')
      /* tira o tom quando ele sobra no fim, tipo "... - Dm" */
      .replace(/[-–\s]+[A-G][#b]?\s*(m|min|minor|menor|maj|major|maior)?\s*$/i, '')
      .replace(/\s{2,}/g, ' ')
      .trim()
      .replace(/^[-\s]+|[-\s]+$/g, '');
  }

  /* =========================================================
     NOVO SAMPLE
     ========================================================= */

  var dz = $('#dropzone');

  dz.addEventListener('click', function () { $('#arquivo').click(); });
  dz.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#arquivo').click(); }
  });
  $('#arquivo').addEventListener('change', function (e) {
    if (e.target.files[0]) analisar(e.target.files[0]);
  });

  ['dragenter', 'dragover'].forEach(function (t) {
    dz.addEventListener(t, function (e) { e.preventDefault(); dz.classList.add('sobre'); });
  });
  ['dragleave', 'drop'].forEach(function (t) {
    dz.addEventListener(t, function (e) { e.preventDefault(); dz.classList.remove('sobre'); });
  });
  dz.addEventListener('drop', function (e) {
    var f = e.dataTransfer.files[0];
    if (f) analisar(f);
  });

  function passo(texto, estado) {
    var el = document.createElement('div');
    el.className = 'an-passo ' + (estado || 'indo');
    el.innerHTML = '<span class="an-bola"></span><span>' + texto + '</span>';
    $('#anPassos').appendChild(el);
    return el;
  }

  function analisar(arquivo) {
    $('#analise').classList.remove('hidden');
    $('#formNovo').classList.add('hidden');
    $('#anPassos').innerHTML = '';

    var base = arquivo.name.replace(/\.[^.]+$/, '');
    var p1 = passo('Lendo <b>' + esc(arquivo.name) + '</b> (' + tamanho(arquivo.size) + ')');

    var lendoSpecs = arquivo.slice(0, 8192).arrayBuffer()
      .then(specsWav).catch(function () { return null; });

    Promise.all([decodificar(arquivo), lendoSpecs]).then(function (par) {
      var buffer = par[0], specs = par[1];
      p1.className = 'an-passo ok';
      var reusar = jaEhPreview(arquivo);
      var p2 = passo(reusar ? 'Conferindo o arquivo' : 'Gerando o preview leve');

      var preparo = reusar
        ? arquivo.arrayBuffer().then(function (ab) {
            return { bytes: new Uint8Array(ab), ext: extensaoDe(arquivo.name) };
          })
        : paraMono(buffer, TAXA_PREVIEW).then(function (mono) {
            return { bytes: escreverWav(mono.getChannelData(0), TAXA_PREVIEW), ext: 'wav' };
          });

      return preparo.then(function (pv) {
        p2.className = 'an-passo ok';
        p2.querySelector('span:last-child').innerHTML = reusar
          ? 'O arquivo já é leve (<b>' + tamanho(pv.bytes.length) + '</b>), vai como está'
          : 'Preview gerado — <b>' + tamanho(pv.bytes.length) + '</b> (de ' + tamanho(arquivo.size) + ')';

        var p3 = passo('Desenhando a forma de onda');
        var picos = calcularPicos(buffer);
        p3.className = 'an-passo ok';

        var p4 = passo('Descobrindo BPM e tom');
        var bpm = detectarBpm(base, buffer.duration);
        var tom = detectarTom(base);
        p4.className = 'an-passo ok';

        novo = {
          arquivo: arquivo, buffer: buffer, bytes: pv.bytes, ext: pv.ext,
          reusado: reusar, picos: picos,
          bpm: bpm, tom: tom, base: base, specs: specs,
          duracao: buffer.duration,
          canais: buffer.numberOfChannels
        };
        montarForm();
      });
    }).catch(function (e) {
      p1.className = 'an-passo erro';
      passo(esc(e.message), 'erro');
    });
  }

  function montarForm() {
    $('#formNovo').classList.remove('hidden');
    $('#fNome').value = nomeLimpo(novo.base);
    $('#fBpm').value = novo.bpm.bpm;
    $('#fTom').value = novo.tom.key;
    $('#fEscala').value = novo.tom.scale;
    $('#fTags').value = '';
    $('#fDesc').value = '';
    $('#fDrive').value = '';
    $('#fDriveOk').textContent = '';
    $('#fnQualCaixa').classList.toggle('hidden', novo.reusado);
    atualizarTamanho();

    var det = [];
    det.push('<b>' + novo.bpm.bpm + ' BPM</b> — ' + esc(novo.bpm.motivo));
    if (novo.bpm.compassos) det.push('o loop fecha em ' + novo.bpm.compassos + ' compassos 4/4');
    det.push('<b>' + mmss(novo.duracao) + '</b> · ' + esc(formatoDe(novo)));
    $('#fnDetectado').innerHTML = '<span class="det-tit">DETECTADO AUTOMATICAMENTE</span>' +
      det.map(function (d) { return '<span class="det-item">' + d + '</span>'; }).join('');

    desenharOnda();
  }

  function atualizarTamanho() {
    $('#fnTam').innerHTML = novo.reusado
      ? '<b>' + tamanho(novo.bytes.length) + '</b> · o próprio arquivo, sem reencodar'
      : '<b>' + tamanho(novo.bytes.length) + '</b> de preview · original ' +
        tamanho(novo.arquivo.size);
  }

  $('#fQualidade').addEventListener('change', function (e) {
    if (!novo || novo.reusado) return;
    var taxa = Number(e.target.value) || TAXA_PREVIEW;
    $('#fnTam').textContent = 'gerando...';
    paraMono(novo.buffer, taxa).then(function (mono) {
      novo.bytes = escreverWav(mono.getChannelData(0), taxa);
      atualizarTamanho();
    });
  });

  function desenharOnda() {
    var caixa = $('#fnOnda');
    var canvas = caixa.querySelector('canvas');
    var larg = canvas.clientWidth, alt = canvas.clientHeight;
    if (!larg) return;
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(larg * dpr);
    canvas.height = Math.round(alt * dpr);
    var g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, larg, alt);

    var picos = novo.picos, n = picos.length, passoX = larg / n, meio = alt / 2;
    g.fillStyle = $('#fCor').value || '#ff8a00';
    for (var i = 0; i < n; i++) {
      var h = Math.max(1.5, (picos[i] / 100) * (alt - 4));
      g.fillRect(i * passoX, meio - h / 2, Math.max(1, passoX - 0.7), h);
    }
  }

  $('#fCor').addEventListener('input', function () { if (novo) desenharOnda(); });

  $('#fDrive').addEventListener('input', function (e) {
    var id = idDoDrive(e.target.value);
    $('#fDriveOk').textContent = id ? 'ID reconhecido: ' + id : '';
    $('#fDriveOk').className = 'campo-ajuda' + (id ? ' ok' : '');
  });

  var audioPreview = null;
  $('#btnOuvir').addEventListener('click', function () {
    if (!novo) return;
    if (audioPreview) { audioPreview.pause(); URL.revokeObjectURL(audioPreview.src); audioPreview = null; }
    var blob = new Blob([novo.bytes], { type: TIPOS[novo.ext] || 'audio/wav' });
    audioPreview = new Audio(URL.createObjectURL(blob));
    audioPreview.play();
    toast('Tocando o preview que vai para o site.');
  });

  $('#btnCancelarNovo').addEventListener('click', function () {
    novo = null;
    $('#formNovo').classList.add('hidden');
    $('#analise').classList.add('hidden');
    $('#arquivo').value = '';
  });

  $('#btnPublicar').addEventListener('click', function () {
    if (!novo) return;

    var nome = $('#fNome').value.trim();
    if (!nome) { toast('Dê um nome ao sample.', 'erro'); $('#fNome').focus(); return; }

    var driveId = idDoDrive($('#fDrive').value);
    if (!driveId && !confirm('Sem o link do Drive, esse sample aparece na loja mas ninguém ' +
                             'consegue recebê-lo por email.\n\nPublicar mesmo assim?')) return;

    var id = idDoNome(nome);
    if (achar(id)) { toast('Já existe um sample com esse nome. Mude o nome.', 'erro'); return; }

    var escala = $('#fEscala').value;
    var registro = {
      id: id,
      name: nome,
      category: $('#fCategoria').value,
      type: $('#fTipo').value,
      bpm: Number($('#fBpm').value) || null,
      key: $('#fTom').value,
      scale: escala,
      duration: mmss(novo.duracao),
      durationSec: Math.round(novo.duracao * 100) / 100,
      format: formatoDe(novo),
      size: tamanho(novo.arquivo.size),
      author: 'Bon',
      tags: $('#fTags').value.split(',').map(function (t) { return t.trim(); }).filter(Boolean),
      description: $('#fDesc').value.trim(),
      driveFileId: driveId,
      preview: 'previews/' + id + '.' + novo.ext,
      peaks: novo.picos,
      color: $('#fCor').value
    };

    var btn = $('#btnPublicar');
    btn.disabled = true;
    btn.textContent = 'ENVIANDO O PREVIEW...';

    gravar(registro.preview, b64DeBytes(novo.bytes), 'adiciona o preview de ' + nome)
      .then(function () {
        btn.textContent = 'ATUALIZANDO O CATÁLOGO...';
        catalogo.samples.unshift(registro);
        return salvarCatalogo('publica o sample ' + nome);
      })
      .then(function () {
        limparSujo();
        novo = null;
        $('#formNovo').classList.add('hidden');
        $('#analise').classList.add('hidden');
        $('#arquivo').value = '';
        renderTudo();
        toast('<b>' + esc(nome) + '</b> publicado. O site atualiza em cerca de um minuto.');
        hint('Sample publicado. O GitHub Pages leva ~1 min para reconstruir o site.');
      })
      .catch(function (e) {
        catalogo.samples = catalogo.samples.filter(function (s) { return s.id !== registro.id; });
        toast(esc(e.message), 'erro');
      })
      .then(function () {
        btn.disabled = false;
        btn.textContent = 'PUBLICAR SAMPLE';
      });
  });

  /* =========================================================
     SALVAR
     ========================================================= */

  $('#btnSalvar').addEventListener('click', function () {
    var btn = $('#btnSalvar');
    btn.disabled = true;
    btn.textContent = 'SALVANDO...';

    salvarCatalogo('atualiza o catálogo pelo painel')
      .then(function () {
        limparSujo();
        toast('Salvo. O site atualiza em cerca de um minuto.');
        hint('Salvo no GitHub. O Pages leva ~1 min para reconstruir.');
      })
      .catch(function (e) {
        toast(esc(e.message), 'erro');
        marcarSujo(0);
      })
      .then(function () { btn.textContent = 'SALVAR'; });
  });

  $('#btnSair').addEventListener('click', function () {
    if (sujo > 0 && !confirm('Você tem alterações não salvas. Sair mesmo assim?')) return;
    sair();
  });

  /* =========================================================
     DOWNLOADS
     ========================================================= */

  function tokenAdmin() {
    try { return localStorage.getItem(CHAVE_ADMIN) || ''; } catch (e) { return ''; }
  }

  function carregarDownloads() {
    var caixa = $('#listaDownloads');

    if (!CFG.apiUrl) {
      caixa.innerHTML = '<div class="vazio">Ainda não há um Apps Script configurado. ' +
        'Preencha <code>apiUrl</code> em <code>data/config.js</code>.</div>';
      return;
    }

    var senha = tokenAdmin();
    if (!senha) {
      caixa.innerHTML =
        '<div class="pede-token">' +
          '<p>Para ver os downloads, cole aqui o <b>ADMIN_TOKEN</b> que você definiu ' +
             'no arquivo <code>apps-script/Codigo.gs</code>.</p>' +
          '<div class="pede-linha">' +
            '<input type="password" id="admToken" class="campo" placeholder="ADMIN_TOKEN">' +
            '<button class="fl-btn primary" id="btnAdmToken">CONFERIR</button>' +
          '</div>' +
        '</div>';
      $('#btnAdmToken').addEventListener('click', function () {
        var v = $('#admToken').value.trim();
        if (!v) return;
        try { localStorage.setItem(CHAVE_ADMIN, v); } catch (e) { /* ok */ }
        carregarDownloads();
      });
      return;
    }

    caixa.innerHTML = '<div class="vazio">Buscando no Apps Script...</div>';

    fetch(CFG.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'downloads', adminToken: senha, limite: 200 })
    })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.ok) {
          if (res && /token/i.test(res.error || '')) {
            try { localStorage.removeItem(CHAVE_ADMIN); } catch (e) { /* ok */ }
          }
          throw new Error((res && res.error) || 'O Apps Script recusou o pedido.');
        }
        mostrarDownloads(res.downloads || [], res.aviso);
      })
      .catch(function (e) {
        caixa.innerHTML = '<div class="vazio erro">' + esc(e.message) +
          '<br><span class="dim">Confira se o Apps Script está publicado para "qualquer pessoa" ' +
          'e se você já criou a planilha de log (LOG_SHEET_ID).</span></div>';
      });
  }

  function mostrarDownloads(linhas, aviso) {
    if (aviso) {
      $('#listaDownloads').innerHTML = '<div class="vazio">' + esc(aviso) + '</div>';
      $('#dlResumo').textContent = 'Log ainda não configurado.';
      return;
    }
    $('#dlResumo').innerHTML = linhas.length
      ? '<b>' + linhas.length + '</b> pedidos · <b>' +
        new Set(linhas.map(function (l) { return l.email; })).size + '</b> pessoas diferentes'
      : 'Nenhum download ainda.';

    if (!linhas.length) {
      $('#listaDownloads').innerHTML = '<div class="vazio">Ninguém pediu nenhum sample ainda.</div>';
      return;
    }

    $('#listaDownloads').innerHTML = linhas.map(function (l) {
      var d = l.data ? new Date(l.data) : null;
      return '' +
      '<div class="linha">' +
        '<span class="l-data">' + (d && !isNaN(d)
          ? d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
          : '—') + '</span>' +
        '<div class="l-nome"><b>' + esc(l.sample || '—') + '</b><i>' + esc(l.email || '') + '</i></div>' +
        '<span class="l-badge ' + (l.entrega === 'anexo' ? 'ok' : 'aviso') + '">' +
          esc(l.entrega || '—') + '</span>' +
      '</div>';
    }).join('');
  }

  $('#btnAtualizarDl').addEventListener('click', carregarDownloads);

  /* =========================================================
     INÍCIO
     ========================================================= */

  $('#btnEntrar').addEventListener('click', function () {
    var st = $('#lgStatus');
    st.className = 'dl-status info';
    st.textContent = 'Conferindo o token...';
    $('#btnEntrar').disabled = true;

    entrar($('#lgRepo').value, $('#lgToken').value)
      .then(function () {
        try {
          localStorage.setItem(CHAVE_TOKEN, G.token);
          localStorage.setItem(CHAVE_REPO, G.owner + '/' + G.repo);
        } catch (e) { /* sem storage: só nesta sessão */ }
        mostrarPainel();
      })
      .catch(function (e) {
        st.className = 'dl-status err';
        st.textContent = e.message;
      })
      .then(function () { $('#btnEntrar').disabled = false; });
  });

  $('#lgToken').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') $('#btnEntrar').click();
  });

  (function comecar() {
    var repoSalvo = '', tokenSalvo = '';
    try {
      repoSalvo = localStorage.getItem(CHAVE_REPO) || '';
      tokenSalvo = localStorage.getItem(CHAVE_TOKEN) || '';
    } catch (e) { /* ok */ }

    $('#lgRepo').value = repoSalvo || repoDaUrl();

    if (repoSalvo && tokenSalvo) {
      entrar(repoSalvo, tokenSalvo).then(mostrarPainel).catch(function (e) {
        $('#lgStatus').className = 'dl-status err';
        $('#lgStatus').textContent = e.message;
        $('#lgToken').value = '';
      });
    }
  })();

  window.addEventListener('resize', function () { if (novo) desenharOnda(); });

})();
