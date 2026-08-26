/* =========================================================
   app.js — vitrine de samples com cara de FL Studio
   ========================================================= */

(function () {
  'use strict';

  var CFG = window.STORE_CONFIG || {};
  var P = window.Player;

  var state = {
    samples: [],
    visible: [],
    selected: null,
    tocando: null,
    category: 'Todos',
    search: '',
    transpose: 0      // semitons de diferenca do tom original
  };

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

  function tomDe(s) {
    if (!s.key || s.key === '—') return '—';
    return s.key + (s.scale === 'Menor' ? 'm' : '');
  }

  /**
   * Arraste de ponteiro. Tenta capturar o ponteiro (o jeito certo, que
   * segue o cursor para fora do elemento) e, se o navegador recusar,
   * escuta na janela — assim o gesto nunca fica pela metade.
   */
  function arrastar(el, e, aoMover, aoSoltar) {
    var capturou = false;
    try { el.setPointerCapture(e.pointerId); capturou = true; }
    catch (err) { /* sem captura: os listeners abaixo dão conta */ }

    var alvo = capturou ? el : window;

    function mover(ev) { aoMover(ev); }
    function soltar(ev) {
      alvo.removeEventListener('pointermove', mover);
      alvo.removeEventListener('pointerup', soltar);
      alvo.removeEventListener('pointercancel', soltar);
      if (capturou) {
        try { el.releasePointerCapture(ev.pointerId); } catch (err) { /* já solto */ }
      }
      if (aoSoltar) aoSoltar(ev);
    }

    alvo.addEventListener('pointermove', mover);
    alvo.addEventListener('pointerup', soltar);
    alvo.addEventListener('pointercancel', soltar);
  }

  /* ================= HINT BAR ================= */
  var hintText = $('#hintText');
  var dicaPadrao = hintText.textContent;
  function hint(msg) { hintText.textContent = msg || dicaPadrao; }

  document.addEventListener('mouseover', function (e) {
    var el = e.target.closest('[data-hint]');
    if (el) hint(el.getAttribute('data-hint'));
  });
  document.addEventListener('mouseout', function (e) {
    if (e.target.closest('[data-hint]')) hint(null);
  });

  /* ================= CATÁLOGO ================= */
  function carregar() {
    return fetch('data/samples.json', { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (json) {
        state.samples = (json.samples || []).filter(function (s) { return s && s.id; });
      });
  }

  function erroDeCarga(err) {
    $('#rackList').innerHTML =
      '<div class="rack-erro">' +
      '<b>Não consegui ler o data/samples.json.</b><br>' +
      '<span>Se você abriu o arquivo com duplo clique (file://), o navegador bloqueia a leitura. ' +
      'Rode um servidor local na pasta do projeto:</span><br>' +
      '<code>python -m http.server 8080</code>' +
      '<br><span class="detalhe">detalhe técnico: ' + esc(err && err.message) + '</span></div>';
  }

  function byId(id) {
    for (var i = 0; i < state.samples.length; i++) {
      if (state.samples[i].id === id) return state.samples[i];
    }
    return null;
  }

  /* ================= BROWSER ================= */
  function renderBrowser() {
    var mapa = {};
    state.samples.forEach(function (s) {
      var c = s.category || 'Outros';
      mapa[c] = (mapa[c] || 0) + 1;
    });

    var html = no('Todos', 'Todos os samples', state.samples.length);
    Object.keys(mapa).sort().forEach(function (c) { html += no(c, c, mapa[c]); });
    $('#browserTree').innerHTML = html;

    function no(cat, rotulo, n) {
      return '<div class="br-node' + (state.category === cat ? ' active' : '') +
        '" data-cat="' + esc(cat) + '" data-hint="Filtrar: ' + esc(rotulo) + '">' +
        '<span class="br-ico"></span><span>' + esc(rotulo) + '</span>' +
        '<span class="br-count">' + n + '</span></div>';
    }
  }

  $('#browserTree').addEventListener('click', function (e) {
    var node = e.target.closest('.br-node');
    if (!node) return;
    state.category = node.getAttribute('data-cat');
    renderBrowser();
    renderRack();
    abrirPastas(false);           /* escolheu a pasta, fecha a gaveta */
  });

  /* ---- gaveta de pastas (só existe no celular) ---- */
  function abrirPastas(abrir) {
    $('#browser').classList.toggle('aberto', abrir);
    $('#brFundo').classList.toggle('hidden', !abrir);
    $('#btnPastas').setAttribute('aria-expanded', abrir ? 'true' : 'false');
    document.body.classList.toggle('gaveta-aberta', abrir);
  }

  $('#btnPastas').addEventListener('click', function () {
    abrirPastas(!$('#browser').classList.contains('aberto'));
  });
  $('#brFundo').addEventListener('click', function () { abrirPastas(false); });

  $('#searchInput').addEventListener('input', function (e) {
    state.search = e.target.value.toLowerCase().trim();
    renderRack();
  });

  /* ================= FORMA DE ONDA ================= */

  /** Desenha os picos num canvas. progresso 0..1 pinta a parte já tocada. */
  function desenharOnda(canvas, picos, progresso, cor) {
    if (!canvas || !picos || !picos.length) return;
    var larg = canvas.clientWidth, alt = canvas.clientHeight;
    if (!larg || !alt) return;

    var dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(larg * dpr)) {
      canvas.width = Math.round(larg * dpr);
      canvas.height = Math.round(alt * dpr);
    }

    var g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, larg, alt);

    var n = picos.length, passo = larg / n, meio = alt / 2;
    for (var i = 0; i < n; i++) {
      var h = Math.max(1.5, (picos[i] / 100) * (alt - 3));
      g.fillStyle = (i / n) < progresso ? cor : 'rgba(190,190,205,.28)';
      g.fillRect(i * passo, meio - h / 2, Math.max(1, passo - 0.7), h);
    }
  }

  /** Redesenha a onda de um sample em todo lugar onde ela aparece. */
  function pintarOnda(sample, progresso) {
    $$('[data-wave="' + sample.id + '"]').forEach(function (caixa) {
      desenharOnda(caixa.querySelector('canvas'), P.picosDe(sample),
                   progresso, sample.color || '#ff8a00');
      var cabeca = caixa.querySelector('.wave-head');
      if (cabeca) {
        cabeca.style.left = (progresso * 100) + '%';
        cabeca.style.display = progresso > 0 ? 'block' : 'none';
      }
    });
  }

  function pintarTodas() {
    var vistos = {};
    state.visible.concat(byId(state.selected) || []).forEach(function (s) {
      if (!s || vistos[s.id]) return;
      vistos[s.id] = 1;
      pintarOnda(s, state.tocando === s.id ? P.posicao() : 0);
    });
  }

  /** Carrega o áudio em segundo plano só para poder desenhar a onda. */
  function prepararOnda(sample) {
    if (P.picosDe(sample)) { pintarOnda(sample, 0); return; }
    P.load(sample).then(function () { pintarOnda(sample, 0); }).catch(function () {});
  }

  /* ================= LISTA DE SAMPLES ================= */
  function combina(s) {
    if (state.category !== 'Todos' && (s.category || 'Outros') !== state.category) return false;
    if (!state.search) return true;
    var texto = [s.name, s.key, s.scale, s.bpm, s.category, s.author]
      .concat(s.tags || []).join(' ').toLowerCase();
    return texto.indexOf(state.search) !== -1;
  }

  function renderRack() {
    state.visible = state.samples.filter(combina);
    $('#filterCount').textContent = state.visible.length;
    $('#sampleCount').textContent = state.samples.length;

    if (!state.visible.length) {
      $('#rackList').innerHTML = '<div class="rack-vazio">Nenhum sample bate com esse filtro.</div>';
      return;
    }

    $('#rackList').innerHTML = state.visible.map(function (s) {
      var tags = (s.tags || []).slice(0, 2).join(' · ');
      return '' +
        '<div class="channel' + (state.selected === s.id ? ' selected' : '') +
             (state.tocando === s.id ? ' playing' : '') + '" data-id="' + esc(s.id) + '">' +
          '<span class="ch-led"></span>' +
          '<button class="ch-play" data-play="' + esc(s.id) + '" ' +
                  'data-hint="Tocar ' + esc(s.name) + '" aria-label="Tocar">' +
            '<svg class="i-play" viewBox="0 0 16 16"><path d="M4 2.5l9 5.5-9 5.5z"/></svg>' +
            '<svg class="i-stop" viewBox="0 0 16 16"><rect x="3.5" y="3.5" width="9" height="9" rx="1"/></svg>' +
          '</button>' +
          '<div class="ch-name" data-open="' + esc(s.id) + '" ' +
               'data-hint="Ver os detalhes de ' + esc(s.name) + '">' +
            '<span class="ch-swatch" style="background:' + esc(s.color || '#ff8a00') + '"></span>' +
            '<span class="ch-title">' + esc(s.name) + '</span>' +
            (s.demo ? '<span class="ch-demo">DEMO</span>' : '') +
            (tags ? '<span class="ch-tags">' + esc(tags) + '</span>' : '') +
          '</div>' +
          '<div class="ch-wave" data-wave="' + esc(s.id) + '" data-seek="' + esc(s.id) + '" ' +
               'data-hint="Clique em qualquer ponto da onda para ouvir dali">' +
            '<canvas></canvas>' +
            '<span class="wave-head"></span>' +
            '<span class="ch-dur">' + esc(s.duration || '') + '</span>' +
          '</div>' +
          '<div class="ch-meta">' +
            '<span class="m-bpm">' + esc(s.bpm || '—') + '<i>BPM</i></span>' +
            '<span class="m-key">' + esc(tomDe(s)) + '<i>TOM</i></span>' +
          '</div>' +
          '<button class="ch-dl" data-dl="' + esc(s.id) + '" ' +
                  'data-hint="Receber ' + esc(s.name) + ' por email">↓</button>' +
        '</div>';
    }).join('');

    state.visible.forEach(prepararOnda);
  }

  $('#rackList').addEventListener('click', function (e) {
    var alvo;

    if ((alvo = e.target.closest('[data-play]'))) {
      var s1 = byId(alvo.getAttribute('data-play'));
      if (s1) { selecionar(s1.id, false); P.toggle(s1, state.transpose); }
      return;
    }

    if ((alvo = e.target.closest('[data-seek]'))) {
      var s2 = byId(alvo.getAttribute('data-seek'));
      if (s2) {
        var r = alvo.getBoundingClientRect();
        selecionar(s2.id, false);
        P.seek(s2, (e.clientX - r.left) / r.width, state.transpose);
      }
      return;
    }

    if ((alvo = e.target.closest('[data-open]'))) {
      selecionar(alvo.getAttribute('data-open'), true);
      return;
    }

    if ((alvo = e.target.closest('[data-dl]'))) abrirModal(alvo.getAttribute('data-dl'));
  });

  /* ================= SELEÇÃO ================= */
  function selecionar(id, abrirDetalhes) {
    var s = byId(id);
    if (!s) return;
    if (state.selected !== id) state.transpose = 0;
    state.selected = id;

    $$('.channel').forEach(function (c) {
      c.classList.toggle('selected', c.getAttribute('data-id') === id);
    });

    atualizarLcd(s);
    renderDetalhes(s);
    if (abrirDetalhes) {
      mostrarJanela('piano', true);
      hint(s.name + ' — ' + (s.bpm || '?') + ' BPM, tom ' + tomDe(s) + ', ' + (s.duration || ''));
    }
  }

  /** Os mostradores do topo seguem o tom em que o sample esta tocando. */
  function atualizarLcd(s) {
    if (!s) return;
    var taxa = taxaAtual();
    var transposto = state.transpose !== 0;
    $('#bpmVal').textContent = s.bpm ? Math.round(s.bpm * taxa) : '—';
    $('#keyVal').textContent = transposto ? tomTransposto(s) : tomDe(s);
    $('#durVal').textContent = '/ ' + (s.durationSec ? mmss(s.durationSec / taxa) : '0:00');
    $('#bpmVal').classList.toggle('mudado', transposto);
    $('#keyVal').classList.toggle('mudado', transposto);
  }

  /* ================= DETALHES ================= */
  var NOMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var PARA_N = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6,
                 G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
  var MENOR = [0, 2, 3, 5, 7, 8, 10];
  var MAIOR = [0, 2, 4, 5, 7, 9, 11];

  function ehPreta(midi) {
    var pc = ((midi % 12) + 12) % 12;
    return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
  }

  function nomeDaNota(pc) { return NOMES[((pc % 12) + 12) % 12]; }

  var PITCH_MAX = 3;   /* semitons para cada lado; alem disso o sample soa esticado */

  function tomTransposto(s) {
    var raiz = PARA_N[(s.key || '').trim()];
    if (raiz === undefined) return '—';
    return nomeDaNota(raiz + state.transpose) + (s.scale === 'Menor' ? 'm' : '');
  }

  function taxaAtual() { return Math.pow(2, state.transpose / 12); }
  function bpmAtual(s) { return s.bpm ? Math.round(s.bpm * taxaAtual()) : null; }
  function durAtual(s) { return s.durationSec ? mmss(s.durationSec / taxaAtual()) : null; }

  /** Uma oitava, so para consulta: quais notas combinam com o tom de agora. */
  function escalaVisual(s) {
    var raiz = PARA_N[(s.key || '').trim()];
    if (raiz === undefined) return '';

    var atual = raiz + state.transpose;
    var pcAtual = ((atual % 12) + 12) % 12;
    var escala = s.scale === 'Maior' ? MAIOR : MENOR;
    var naEscala = {};
    escala.forEach(function (g) { naEscala[((atual + g) % 12 + 12) % 12] = true; });

    var notas = [];
    for (var i = 0; i <= 12; i++) notas.push(atual + i);
    var qtdBrancas = notas.filter(function (n) { return !ehPreta(n); }).length;
    var larg = 100 / qtdBrancas;
    var html = '', x = 0;

    notas.forEach(function (midi) {
      var pc = ((midi % 12) + 12) % 12;
      var preta = ehPreta(midi);
      var cls = 'kb-key ' + (preta ? 'black' : 'white') +
                (naEscala[pc] ? ' on' : '') + (pc === pcAtual ? ' root' : '');
      var estilo = preta
        ? 'left:' + (x * larg - larg * 0.29) + '%;width:' + (larg * 0.58) + '%'
        : 'left:' + (x * larg) + '%;width:' + larg + '%';
      if (!preta) x++;
      html += '<div class="' + cls + '" style="' + estilo + '">' +
              (preta ? '' : '<span>' + nomeDaNota(pc) + '</span>') + '</div>';
    });

    return '<div class="kb-escala">' +
             '<div class="kb-titulo">NOTAS QUE COMBINAM — <b id="pitchEscalaNome">' +
               esc(tomTransposto(s)) + '</b></div>' +
             '<div class="kb readonly" id="pitchEscala">' + html + '</div>' +
           '</div>';
  }

  /** Controle de pitch no estilo do Ableton: numero grande, setas e trilho. */
  function blocoPitch(s) {
    var raiz = PARA_N[(s.key || '').trim()];
    if (raiz === undefined) {
      return '<div class="pitch-bloco">' +
               '<div class="kb-titulo">SEM TOM DEFINIDO</div>' +
               '<div class="kb-rodape">Sample percussivo: nao tem nota fundamental para transpor.</div>' +
             '</div>';
    }

    var ticks = '';
    for (var i = -PITCH_MAX; i <= PITCH_MAX; i++) {
      ticks += '<button class="pt-tick' + (i === state.transpose ? ' on' : '') +
               (i === 0 ? ' zero' : '') + '" data-pitch="' + i + '" ' +
               'data-hint="' + (i === 0 ? 'Voltar ao tom original'
                                        : 'Ouvir ' + (i > 0 ? '+' : '') + i + ' semitons') + '" ' +
               'aria-label="' + i + ' semitons"><i>' + (i === 0 ? '0' : (i > 0 ? '+' : '') + i) +
               '</i></button>';
    }

    function linha(rotulo, de, id, para) {
      return '<div class="pi-row">' +
               '<span class="pi-k">' + rotulo + '</span>' +
               '<span class="pi-de">' + esc(de) + '</span>' +
               '<span class="pi-seta">→</span>' +
               '<span class="pi-para' + (state.transpose ? ' mudado' : '') + '" id="' + id + '">' +
                 esc(para) + '</span>' +
             '</div>';
    }

    return '' +
    '<div class="pitch-bloco">' +
      '<div class="pitch-topo">' +

        '<div class="pitch-cx">' +
          '<div class="pitch-label">TRANSPOSE</div>' +
          '<div class="pitch-box" id="pitchBox" ' +
               'data-hint="Arraste para cima/baixo, ou use − e +">' +
            '<button class="pt-seta" data-pitch-delta="-1" aria-label="Descer um semitom">−</button>' +
            '<div class="pitch-val"><b id="pitchVal">' +
              (state.transpose > 0 ? '+' : '') + state.transpose + '</b><i>st</i></div>' +
            '<button class="pt-seta" data-pitch-delta="1" aria-label="Subir um semitom">+</button>' +
          '</div>' +
          '<div class="pitch-track">' + ticks + '</div>' +
        '</div>' +

        '<div class="pitch-info">' +
          linha('TOM', tomDe(s), 'piTom', tomTransposto(s)) +
          linha('BPM', s.bpm || '—', 'piBpm', bpmAtual(s) || '—') +
          linha('DURAÇÃO', s.duration || '—', 'piDur', durAtual(s) || '—') +
          '<button class="kb-reset' + (state.transpose === 0 ? ' hidden' : '') + '" ' +
                  'id="pitchReset" data-pitch="0">voltar ao original</button>' +
        '</div>' +

      '</div>' +
      escalaVisual(s) +
      '<div class="kb-rodape">Vai até 3 semitons para cada lado. Como no sampler, mudar o ' +
        'tom acelera o áudio junto — por isso o BPM e a duração mudam também.</div>' +
    '</div>';
  }

  /** Atualiza o controle no lugar, sem redesenhar a janela inteira. */
  function pintarPitch(s) {
    var alvo = $('#pitchVal');
    if (!alvo || !s) return;
    var t = state.transpose;

    alvo.textContent = (t > 0 ? '+' : '') + t;
    $$('.pt-tick').forEach(function (b) {
      b.classList.toggle('on', +b.getAttribute('data-pitch') === t);
    });

    [['#piTom', tomTransposto(s)],
     ['#piBpm', bpmAtual(s) || '—'],
     ['#piDur', durAtual(s) || '—']].forEach(function (par) {
      var el = $(par[0]);
      if (!el) return;
      el.textContent = par[1];
      el.classList.toggle('mudado', t !== 0);
    });

    var reset = $('#pitchReset');
    if (reset) reset.classList.toggle('hidden', t === 0);

    var escala = $('#pitchEscala');
    if (escala) {
      var caixa = document.createElement('div');
      caixa.innerHTML = escalaVisual(s);
      escala.innerHTML = caixa.querySelector('.kb').innerHTML;
      $('#pitchEscalaNome').textContent = tomTransposto(s);
    }

    atualizarLcd(s);
  }

  /** Muda o pitch. `tocar` false enquanto arrasta, para nao picotar o audio. */
  function mudarPitch(novo, tocar) {
    novo = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, novo));
    var s = byId(state.selected);
    if (!s || novo === state.transpose) return false;

    state.transpose = novo;
    pintarPitch(s);
    if (tocar !== false) tocarNoPitch(s);
    return true;
  }

  function tocarNoPitch(s) {
    P.play(s, 0, state.transpose);
    hint(state.transpose === 0
      ? 'Tom original: ' + tomDe(s) + ' · ' + s.bpm + ' BPM'
      : 'Tocando em ' + tomTransposto(s) + ' · ' + bpmAtual(s) + ' BPM · ' + durAtual(s));
  }

  /** Arrastar o numero, igual a uma caixa de valor do Ableton. */
  function ligarArrastePitch() {
    var cx = $('#pitchBox');
    if (!cx) return;
    var PX_POR_SEMITOM = 18;

    cx.addEventListener('pointerdown', function (e) {
      if (e.target.closest('[data-pitch-delta]')) return;   /* as setas se viram sozinhas */
      e.preventDefault();
      var ultimoY = e.clientY, sobra = 0, mudou = false;
      cx.classList.add('arrastando');

      arrastar(cx, e, function (ev) {
        sobra += ultimoY - ev.clientY;      /* para cima sobe o tom */
        ultimoY = ev.clientY;
        var passos = (sobra / PX_POR_SEMITOM) | 0;
        if (!passos) return;
        sobra -= passos * PX_POR_SEMITOM;
        if (mudarPitch(state.transpose + passos, false)) mudou = true;
      }, function () {
        cx.classList.remove('arrastando');
        var s = byId(state.selected);
        if (mudou && s) tocarNoPitch(s);     /* so toca quando solta */
      });
    });
  }

  function renderDetalhes(s) {
    if (!s) {
      $('#pianoBody').innerHTML = '<div class="si-empty">Clique no nome de um sample na lista.</div>';
      $('#pianoSubtitle').textContent = '— nenhum sample selecionado';
      return;
    }
    $('#pianoSubtitle').textContent = '— ' + s.name;

    var tags = (s.tags || []).map(function (t) {
      return '<span class="si-tag">' + esc(t) + '</span>';
    }).join('');

    var arquivo = s.driveFileId
      ? '<span class="ok">pronto para envio</span>'
      : '<span class="warn">ainda sem arquivo no Drive</span>';

    $('#pianoBody').innerHTML = '' +
      '<div class="pr-onda" data-wave="' + esc(s.id) + '" data-seek="' + esc(s.id) + '" ' +
           'data-hint="Clique para ouvir a partir daqui">' +
        '<canvas></canvas><span class="wave-head"></span>' +
      '</div>' +
      '<div class="pr-cols">' +
        '<div class="pr-esq">' +
          blocoPitch(s) +
          (s.description ? '<div class="si-desc">' + esc(s.description) + '</div>' : '') +
          (tags ? '<div class="si-tags">' + tags + '</div>' : '') +
        '</div>' +
        '<div class="pr-dir">' +
          '<div class="si-name">' + esc(s.name) + '</div>' +
          '<div class="si-author">por ' + esc(s.author || 'desconhecido') +
            ' · ' + esc(s.category || '') + '</div>' +
          '<div class="si-grid">' +
            cel('BPM', s.bpm || '—') +
            cel('TOM', tomDe(s)) +
            cel('DURAÇÃO', s.duration || '—') +
            cel('ESCALA', s.scale || '—') +
            cel('FORMATO', s.format || '—', true) +
            cel('ORIGINAL', s.size || '—', true) +
            cel('ARQUIVO', arquivo, true, true) +
          '</div>' +
          '<button class="fl-btn primary wide" data-dl="' + esc(s.id) + '" ' +
                  'data-hint="Receber este sample por email">BAIXAR POR EMAIL</button>' +
        '</div>' +
      '</div>';

    prepararOnda(s);
    pintarOnda(s, state.tocando === s.id ? P.posicao() : 0);
    ligarArrastePitch();
  }

  function cel(k, v, largo, cru) {
    return '<div class="si-cell' + (largo ? ' wide' : '') + '">' +
      '<span class="k">' + k + '</span>' +
      '<span class="v">' + (cru ? v : esc(v)) + '</span></div>';
  }

  $('#pianoBody').addEventListener('click', function (e) {
    var alvo;
    if ((alvo = e.target.closest('[data-dl]'))) { abrirModal(alvo.getAttribute('data-dl')); return; }

    if ((alvo = e.target.closest('[data-pitch-delta]'))) {
      mudarPitch(state.transpose + (+alvo.getAttribute('data-pitch-delta')));
      return;
    }

    if ((alvo = e.target.closest('[data-pitch]'))) {
      var pedido = +alvo.getAttribute('data-pitch');
      var sel = byId(state.selected);
      if (!mudarPitch(pedido) && sel && pedido === state.transpose) tocarNoPitch(sel);
      return;
    }
    if ((alvo = e.target.closest('[data-seek]'))) {
      var s = byId(alvo.getAttribute('data-seek'));
      if (s) {
        var r = alvo.getBoundingClientRect();
        P.seek(s, (e.clientX - r.left) / r.width, state.transpose);
      }
    }
  });

  /* ================= PLAYER ================= */
  P.onProgresso = function (id, fracao) {
    var s = byId(id);
    if (!s) return;
    pintarOnda(s, fracao);
    $('#posVal').textContent = mmss(fracao * (s.durationSec || 0) / taxaAtual());
  };

  P.onEstado = function (id, tocando) {
    state.tocando = tocando ? id : null;

    $$('.channel').forEach(function (c) {
      c.classList.toggle('playing', c.getAttribute('data-id') === state.tocando);
    });
    $('#btnPlay').classList.toggle('on', !!tocando);

    if (!tocando) {
      $('#posVal').textContent = '0:00';
      pintarTodas();
    } else {
      var s = byId(id);
      if (s) hint('Tocando: ' + s.name);
    }
  };

  $('#btnPlay').addEventListener('click', function () {
    var s = byId(state.selected) || state.visible[0];
    if (!s) return;
    if (!state.selected) selecionar(s.id, false);
    P.toggle(s, state.transpose);
  });

  $('#btnStop').addEventListener('click', function () { P.stop(); hint('Parado.'); });

  $('#btnLoop').addEventListener('click', function () {
    P.loop = !P.loop;
    this.classList.toggle('on', P.loop);
    if (P.fonte) P.fonte.loop = P.loop;
    hint(P.loop ? 'Repetição ligada.' : 'Repetição desligada.');
  });

  document.addEventListener('keydown', function (e) {
    if (e.target.matches('input, textarea')) return;
    if (e.code === 'Space') { e.preventDefault(); $('#btnPlay').click(); }
    if (e.key === 'Escape') {
      if (!$('#modalOverlay').classList.contains('hidden')) fecharModal();
      else if ($('#browser').classList.contains('aberto')) abrirPastas(false);
      else if (ehCelular() && !$('#winPiano').classList.contains('hidden')) {
        mostrarJanela('piano', false);
      }
    }
  });

  /* ---- knob de volume ---- */
  var vol = 0.85;
  function pintarKnob() {
    $('#masterKnob').querySelector('i').style.transform = 'rotate(' + (-135 + vol * 270) + 'deg)';
    P.setVolume(vol);
  }
  arrastarValor($('#masterKnob'), function (dy) {
    vol = Math.max(0, Math.min(1, vol - dy / 180));
    pintarKnob();
    hint('Volume: ' + Math.round(vol * 100) + '%');
  });

  function arrastarValor(el, aoMover) {
    if (!el) return;
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      var ultimoY = e.clientY;
      arrastar(el, e, function (ev) {
        var dy = ev.clientY - ultimoY;
        ultimoY = ev.clientY;
        if (dy) aoMover(dy);
      });
    });
  }

  /* ================= JANELAS ================= */
  var JANELAS = { rack: '#winRack', piano: '#winPiano', about: '#winAbout' };
  var zTopo = 10;

  function ehCelular() { return window.matchMedia('(max-width: 900px)').matches; }

  /* ---- geometria: guardar e recuperar ---- */
  function guardarJanela(win) {
    if (ehCelular() || !win.id) return;
    try {
      localStorage.setItem('bss_janela_' + win.id, JSON.stringify({
        left: win.style.left, top: win.style.top,
        width: win.style.width, height: win.style.height
      }));
    } catch (e) { /* navegador sem storage: só não lembra */ }
  }

  function aplicarGeometria(win, x, y, larg, alt) {
    win.style.left = Math.round(x) + 'px';
    win.style.top = Math.round(y) + 'px';
    win.style.width = Math.round(larg) + 'px';
    win.style.height = Math.round(alt) + 'px';
  }

  /**
   * Layout inicial em cascata, como o FL faz: a lista atrás, os detalhes
   * na frente e deslocados. Esticar as janelas de ponta a ponta enche a
   * tela mas deforma a composição — e a onda vira um borrão largo.
   */
  function layoutPadrao() {
    if (ehCelular()) return;
    var ws = $('#workspace');
    var L = ws.clientWidth, A = ws.clientHeight;

    function preso(valor, minimo, maximo) {
      return Math.max(minimo, Math.min(valor, maximo));
    }

    var rackX = 24, rackY = 20;
    var rackL = preso(Math.round(L * 0.66), 560, 1120);
    var rackA = preso(Math.round(A * 0.66), 260, 620);

    var detL = preso(Math.round(L * 0.76), 620, 1280);
    var detA = preso(Math.round(A * 0.80), 300, 700);
    /* desloca para a direita e para baixo, sem deixar sair da área */
    var detX = preso(rackX + Math.round(L * 0.13), rackX, Math.max(rackX, L - detL - 16));
    var detY = preso(rackY + Math.round(A * 0.14), rackY, Math.max(rackY, A - detA - 14));

    aplicarGeometria($('#winRack'), rackX, rackY, rackL, rackA);
    aplicarGeometria($('#winPiano'), detX, detY, detL, detA);
    pintarTodas();
  }

  var layoutProprio = false;

  function restaurarJanelas() {
    if (ehCelular()) return false;
    var ws = $('#workspace');
    var achou = false;

    ['winRack', 'winPiano'].forEach(function (id) {
      var win = $('#' + id);
      var g;
      try { g = JSON.parse(localStorage.getItem('bss_janela_' + id) || 'null'); }
      catch (e) { g = null; }
      if (!g || !g.width) return;

      var larg = Math.min(parseInt(g.width, 10) || 0, ws.clientWidth - 20);
      var alt = Math.min(parseInt(g.height, 10) || 0, ws.clientHeight - 20);
      if (larg < 380 || alt < 160) return;

      /* se a tela encolheu, traz a janela de volta para dentro */
      var x = Math.max(0, Math.min(parseInt(g.left, 10) || 0, ws.clientWidth - larg - 8));
      var y = Math.max(0, Math.min(parseInt(g.top, 10) || 0, ws.clientHeight - 80));
      aplicarGeometria(win, x, y, larg, alt);
      achou = true;
    });

    return achou;
  }

  /* ---- alcinha de redimensionar ---- */
  $$('[data-resize]').forEach(function (alca) {
    alca.addEventListener('pointerdown', function (e) {
      if (ehCelular()) return;
      e.preventDefault();
      e.stopPropagation();

      var win = $('#' + alca.getAttribute('data-resize'));
      var ws = $('#workspace');
      var r = win.getBoundingClientRect();
      var x0 = e.clientX, y0 = e.clientY, w0 = r.width, h0 = r.height;
      var pendente = false;

      aoFrente(win);

      arrastar(alca, e, function (ev) {
        var larg = Math.max(420, Math.min(w0 + (ev.clientX - x0), ws.clientWidth - win.offsetLeft));
        var alt = Math.max(170, h0 + (ev.clientY - y0));
        win.style.width = Math.round(larg) + 'px';
        win.style.height = Math.round(alt) + 'px';

        if (!pendente) {          /* as ondas precisam ser redesenhadas no tamanho novo */
          pendente = true;
          requestAnimationFrame(function () { pendente = false; pintarTodas(); });
        }
      }, function () {
        layoutProprio = true;
        guardarJanela(win);
        pintarTodas();
      });
    });
  });

  function mostrarJanela(nome, ligar) {
    var el = $(JANELAS[nome]);
    if (!el) return;
    var visivel = ligar === undefined ? el.classList.contains('hidden') : ligar;
    el.classList.toggle('hidden', !visivel);
    $$('.win-btn').forEach(function (b) {
      if (b.getAttribute('data-window') === nome) b.classList.toggle('active', visivel);
    });
    if (visivel) { aoFrente(el); pintarTodas(); }

    /* no celular os detalhes cobrem a tela: trava o rolar de trás */
    if (nome === 'piano') {
      document.body.classList.toggle('detalhes-abertos', visivel && ehCelular());
    }
  }

  function aoFrente(el) { el.style.zIndex = ++zTopo; }

  $$('.win-btn').forEach(function (b) {
    b.addEventListener('click', function () { mostrarJanela(b.getAttribute('data-window')); });
  });

  $$('[data-close]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      mostrarJanela(b.getAttribute('data-close'), false);
    });
  });

  $$('.fl-titlebar[data-drag]').forEach(function (barra) {
    barra.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button')) return;
      var janela = $('#' + barra.getAttribute('data-drag'));
      var ws = $('#workspace');
      if (getComputedStyle(janela).position !== 'absolute') return;   // celular
      aoFrente(janela);
      var r = janela.getBoundingClientRect(), rw = ws.getBoundingClientRect();
      var dx = e.clientX - r.left, dy = e.clientY - r.top;

      arrastar(barra, e, function (ev) {
        janela.style.left = Math.max(0, ev.clientX - rw.left - dx + ws.scrollLeft) + 'px';
        janela.style.top = Math.max(0, ev.clientY - rw.top - dy + ws.scrollTop) + 'px';
      }, function () {
        layoutProprio = true;
        guardarJanela(janela);
      });
    });
    barra.parentElement.addEventListener('pointerdown', function () {
      aoFrente(barra.parentElement);
    });
  });

  /* ================= MODAL DE DOWNLOAD ================= */
  var sampleDoModal = null;

  function abrirModal(id) {
    var s = byId(id);
    if (!s) return;
    sampleDoModal = s;
    $('#dlSampleName').textContent = s.name;
    $('#dlSampleSub').textContent = [
      s.bpm ? s.bpm + ' BPM' : '',
      tomDe(s) !== '—' ? 'tom ' + tomDe(s) : '',
      s.format || '', s.size || ''
    ].filter(Boolean).join(' · ');

    $('#dlStatus').className = 'dl-status';
    $('#dlStatus').textContent = '';
    $('#dlEmail').classList.remove('err');
    $('#dlSubmit').disabled = false;
    $('#dlSubmit').textContent = 'ENVIAR PARA MEU EMAIL';

    try {
      var salvo = localStorage.getItem('bss_email');
      if (salvo && !$('#dlEmail').value) $('#dlEmail').value = salvo;
    } catch (e) { /* navegador sem storage, tudo bem */ }

    if (s.demo) {
      situacao('info', 'Este é um item de vitrine: serve para mostrar o layout e '
        + 'não tem arquivo para enviar.');
    }

    $('#modalOverlay').classList.remove('hidden');
    setTimeout(function () { $('#dlEmail').focus(); }, 30);
  }

  function fecharModal() {
    $('#modalOverlay').classList.add('hidden');
    sampleDoModal = null;
  }

  $('#dlClose').addEventListener('click', fecharModal);
  $('#dlCancel').addEventListener('click', fecharModal);
  $('#modalOverlay').addEventListener('mousedown', function (e) {
    if (e.target === $('#modalOverlay')) fecharModal();
  });

  function emailValido(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v); }

  function situacao(tipo, msg) {
    var el = $('#dlStatus');
    el.className = 'dl-status ' + tipo;
    el.innerHTML = msg;
  }

  $('#dlForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!sampleDoModal) return;

    var email = $('#dlEmail').value.trim();
    if (!emailValido(email)) {
      $('#dlEmail').classList.add('err');
      situacao('err', 'Esse email não parece válido. Confere aí.');
      return;
    }
    $('#dlEmail').classList.remove('err');

    if (!$('#dlAgree').checked) {
      situacao('err', 'Você precisa concordar em dar os créditos para baixar.');
      return;
    }

    try { localStorage.setItem('bss_email', email); } catch (err) { /* ok */ }

    var corpo = {
      action: 'request',
      sampleId: sampleDoModal.id,
      sampleName: sampleDoModal.name,
      email: email,
      agree: true,
      company: $('#dlCompany').value,      // honeypot
      page: location.href
    };

    $('#dlSubmit').disabled = true;
    $('#dlSubmit').textContent = 'ENVIANDO...';
    situacao('info', 'Falando com o servidor...');

    function liberar() {
      $('#dlSubmit').disabled = false;
      $('#dlSubmit').textContent = 'ENVIAR PARA MEU EMAIL';
    }

    if (!CFG.apiUrl) {
      setTimeout(function () {
        situacao('ok',
          '<b>Modo demo — nenhum email foi enviado.</b><br>' +
          'O formulário funcionou. Assim que a URL do Apps Script estiver em ' +
          '<code>data/config.js</code>, este botão manda <b>' + esc(sampleDoModal.name) +
          '</b> para <b>' + esc(email) + '</b>.');
        liberar();
      }, 650);
      return;
    }

    /* text/plain evita o preflight de CORS, que o Apps Script não responde */
    fetch(CFG.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(corpo)
    })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (res && res.ok) {
          situacao('ok', '<b>Enviado!</b> Olha a caixa de entrada de <b>' + esc(email) +
            '</b> (e o spam, por via das dúvidas). ' + esc(res.message || ''));
          $('#dlSubmit').textContent = 'ENVIADO ✓';
          setTimeout(fecharModal, 3200);
        } else {
          situacao('err', esc((res && res.error) || 'Deu ruim no envio. Tenta de novo em instantes.'));
          liberar();
        }
      })
      .catch(function () {
        situacao('err', 'Não consegui falar com o servidor. Confere a URL em config.js ' +
          'e se o Apps Script está publicado para "qualquer pessoa".');
        liberar();
      });
  });

  if (CFG.creditsPdfUrl) $('#creditsLink').href = CFG.creditsPdfUrl;

  /* botao para o site principal, se estiver configurado */
  if (CFG.mainSiteUrl) {
    var link = $('#siteLink');
    link.href = CFG.mainSiteUrl;
    link.classList.remove('hidden');
  }

  var timerResize;
  window.addEventListener('resize', function () {
    clearTimeout(timerResize);
    timerResize = setTimeout(function () {
      /* quem nunca mexeu nas janelas ganha o layout recalculado */
      if (!layoutProprio) layoutPadrao();
      pintarTodas();
      if (!ehCelular()) abrirPastas(false);
    }, 140);
  });

  /* ================= INÍCIO ================= */
  pintarKnob();

  carregar()
    .then(function () {
      renderBrowser();
      renderRack();
      layoutProprio = restaurarJanelas();
      if (!layoutProprio) layoutPadrao();
      if (state.samples.length) selecionar(state.samples[0].id, false);
      hint('Clique na forma de onda para ouvir. Clique no nome para ver os detalhes.');
    })
    .catch(erroDeCarga);

})();
