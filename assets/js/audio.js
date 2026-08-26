/* =========================================================
   audio.js — tocador de samples.

   Toca um sample por vez, como o preview do browser do FL.
   O áudio vem de previews/*.mp3 (arquivos leves aqui do repositório).
   Se um sample não tiver preview, cai no som sintetizado do synth.js.

   Importante: o Google Drive NÃO consegue servir áudio para uma página
   web (bloqueia por CORS), por isso o preview mora aqui e só o arquivo
   original fica no Drive, para ir por email.
   ========================================================= */

(function (global) {
  'use strict';

  var PASSO_PROGRESSO = 40;   // de quanto em quanto tempo a barra anda (ms)

  function Player() {
    this.ctx = null;
    this.master = null;
    this.buffers = {};      // id -> AudioBuffer
    this.loading = {};      // id -> Promise
    this.picos = {};        // id -> [0..100]

    this.atual = null;      // id do sample tocando
    this.fonte = null;      // AudioBufferSourceNode
    this.inicio = 0;        // ctx.currentTime quando começou
    this.deslocamento = 0;  // de onde começou dentro do sample (s)
    this.duracao = 0;
    this.taxa = 1;          // velocidade = transposicao
    this.semitons = 0;
    this.loop = false;
    this.timer = null;

    this.onProgresso = null;  // (id, fracao 0..1)
    this.onEstado = null;     // (id|null, tocando)
  }

  Player.prototype.ensure = function () {
    if (!this.ctx) {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.85;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  };

  Player.prototype.setVolume = function (v) {
    if (this.master) this.master.gain.value = Math.max(0, Math.min(1, v));
  };

  /* ---------- carregamento ---------- */

  Player.prototype.load = function (sample) {
    var self = this, id = sample.id;
    if (this.buffers[id]) return Promise.resolve(this.buffers[id]);
    if (this.loading[id]) return this.loading[id];

    var ctx = this.ensure();
    if (!ctx) return Promise.reject(new Error('Web Audio indisponível'));

    var p;
    if (sample.preview) {
      p = fetch(sample.preview, { cache: 'force-cache' })
        .then(function (r) {
          if (!r.ok) throw new Error('preview ' + r.status);
          return r.arrayBuffer();
        })
        .then(function (ab) {
          return new Promise(function (ok, falhou) { ctx.decodeAudioData(ab, ok, falhou); });
        })
        .catch(function () {
          /* sem preview no ar: som de demonstração, para a página não ficar muda */
          return global.Synth.render(ctx, sample);
        });
    } else {
      p = Promise.resolve(global.Synth.render(ctx, sample));
    }

    p = p.then(function (buf) {
      self.buffers[id] = buf;
      if (!self.picos[id]) self.picos[id] = calcularPicos(buf);
      delete self.loading[id];
      return buf;
    });

    this.loading[id] = p;
    return p;
  };

  /** Forma de onda a partir do áudio já decodificado (0..100). */
  function calcularPicos(buffer, quantidade) {
    quantidade = quantidade || 240;
    var dados = buffer.getChannelData(0);
    var balde = Math.max(1, Math.floor(dados.length / quantidade));
    var picos = [], teto = 0, i, j;

    for (i = 0; i < quantidade; i++) {
      var pico = 0, fim = Math.min((i + 1) * balde, dados.length);
      for (j = i * balde; j < fim; j++) {
        var a = dados[j] < 0 ? -dados[j] : dados[j];
        if (a > pico) pico = a;
      }
      picos.push(pico);
      if (pico > teto) teto = pico;
    }
    if (!teto) teto = 1;
    return picos.map(function (p) { return Math.round(p / teto * 100); });
  }

  Player.prototype.picosDe = function (sample) {
    if (sample.peaks && sample.peaks.length) return sample.peaks;
    return this.picos[sample.id] || null;
  };

  /* ---------- reprodução ---------- */

  Player.prototype.play = function (sample, deInicio, semitons) {
    var self = this, ctx = this.ensure();
    if (!ctx) return;

    this.stop(true);
    semitons = semitons || 0;

    this.load(sample).then(function (buf) {
      /* se o usuário clicou em outro sample enquanto este carregava, desiste */
      if (self.pedido && self.pedido !== sample.id) return;

      /* Transpor mexendo na velocidade é o mesmo que o sampler do FL faz:
         sobe o tom e encurta o sample junto. */
      var taxa = Math.pow(2, semitons / 12);

      var fonte = ctx.createBufferSource();
      fonte.buffer = buf;
      fonte.loop = self.loop;
      fonte.playbackRate.value = taxa;
      fonte.connect(self.master);

      var offset = Math.max(0, Math.min(deInicio || 0, buf.duration - 0.02));
      fonte.start(0, offset);

      self.fonte = fonte;
      self.atual = sample.id;
      self.inicio = ctx.currentTime;
      self.deslocamento = offset;
      self.duracao = buf.duration;
      self.taxa = taxa;
      self.semitons = semitons;

      fonte.onended = function () {
        if (self.fonte === fonte) self.stop();
      };

      self._acompanhar();
      if (self.onEstado) self.onEstado(sample.id, true);
    }).catch(function () {
      if (self.onEstado) self.onEstado(null, false);
    });

    this.pedido = sample.id;
  };

  Player.prototype.stop = function (silencioso) {
    if (this.fonte) {
      try { this.fonte.onended = null; this.fonte.stop(); } catch (e) { /* já parou */ }
      try { this.fonte.disconnect(); } catch (e) { /* idem */ }
    }
    var eraId = this.atual;
    this.fonte = null;
    this.atual = null;
    this.pedido = null;
    clearInterval(this.timer);
    this.timer = null;

    if (!silencioso) {
      if (this.onProgresso && eraId) this.onProgresso(eraId, 0);
      if (this.onEstado) this.onEstado(null, false);
    }
  };

  /** Toca se estiver parado, para se este mesmo sample já estiver tocando. */
  Player.prototype.toggle = function (sample, semitons) {
    if (this.atual === sample.id) this.stop();
    else this.play(sample, 0, semitons);
  };

  /** Pula para uma posição (0..1) do sample. */
  Player.prototype.seek = function (sample, fracao, semitons) {
    var buf = this.buffers[sample.id];
    var dur = buf ? buf.duration : (sample.durationSec || 0);
    this.play(sample, Math.max(0, Math.min(0.999, fracao)) * dur, semitons);
  };

  Player.prototype.posicao = function () {
    if (!this.fonte || !this.duracao) return 0;
    /* transposto, o áudio corre mais rápido do que o relógio */
    var decorrido = this.deslocamento + (this.ctx.currentTime - this.inicio) * this.taxa;
    return this.loop ? (decorrido % this.duracao) / this.duracao
                     : Math.min(decorrido / this.duracao, 1);
  };

  /** Quanto o sample dura de fato no tom atual, em segundos. */
  Player.prototype.duracaoReal = function (sample) {
    var buf = this.buffers[sample.id];
    var dur = buf ? buf.duration : (sample.durationSec || 0);
    return dur / (this.taxa || 1);
  };

  Player.prototype._acompanhar = function () {
    var self = this;
    clearInterval(this.timer);
    this.timer = setInterval(function () {
      if (!self.fonte) return;
      if (self.onProgresso) self.onProgresso(self.atual, self.posicao());
    }, PASSO_PROGRESSO);
  };

  global.Player = new Player();
  global.Player.calcularPicos = calcularPicos;

})(window);
