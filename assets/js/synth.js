/* =========================================================
   synth.js — gera os sons de demonstração no navegador.

   Enquanto os arquivos reais não estiverem no Drive (ou em
   /previews), cada sample ganha um som sintetizado aqui, para
   o protótipo já tocar sem depender de nenhum arquivo.
   ========================================================= */

(function (global) {
  'use strict';

  var NOTES = { C:0, 'C#':1, Db:1, D:2, 'D#':3, Eb:3, E:4, F:5, 'F#':6,
                Gb:6, G:7, 'G#':8, Ab:8, A:9, 'A#':10, Bb:10, B:11 };

  /* Frequência de uma nota. midi 69 = A4 = 440Hz */
  function freq(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }

  /* "F" + oitava -> número MIDI */
  function midiOf(keyName, octave) {
    var n = NOTES[(keyName || 'C').trim()];
    if (n === undefined) n = 0;
    return n + (octave + 1) * 12;
  }

  /* ---------- utilidades de DSP ---------- */

  function noise() { return Math.random() * 2 - 1; }

  /* Filtro state-variable (Chamberlin) — devolve lowpass/highpass/bandpass */
  function SVF(sr) {
    this.sr = sr; this.low = 0; this.band = 0;
  }
  SVF.prototype.run = function (x, fc, q) {
    /* Acima de sr/6 este filtro fica instável e estoura para NaN,
       então a frequência de corte e o coeficiente ficam presos aqui. */
    var f = 2 * Math.sin(Math.PI * Math.min(fc, this.sr / 6) / this.sr);
    if (f > 1) f = 1;
    var damp = Math.min(1 / Math.max(q, 0.5), 1.9);
    var high = x - this.low - damp * this.band;
    this.band += f * high;
    this.low += f * this.band;
    /* trava de segurança: também pega NaN, porque a comparação dá falso */
    if (!(this.band > -4 && this.band < 4)) this.band = 0;
    if (!(this.low > -4 && this.low < 4)) this.low = 0;
    return { lp: this.low, hp: high, bp: this.band };
  };

  /* envelope exponencial simples */
  function decay(t, tau) { return Math.exp(-t / tau); }

  /* ataque curto para evitar clique no começo */
  function attack(t, a) { return a <= 0 ? 1 : Math.min(1, t / a); }

  /* saturação suave */
  function sat(x, amount) { return Math.tanh(x * amount) / Math.tanh(amount); }

  /* ---------- geradores por tipo ---------- */

  var GEN = {

    kick: function (buf, sr) {
      var n = buf.length, click = new SVF(sr);
      for (var i = 0; i < n; i++) {
        var t = i / sr;
        var f = 45 + 120 * decay(t, 0.030);          // pitch envelope
        var body = Math.sin(2 * Math.PI * f * t) * decay(t, 0.115);
        var c = click.run(noise(), 3000, 1).bp * decay(t, 0.004) * 0.5;
        buf[i] = sat(body * 0.95 + c, 1.6) * attack(t, 0.001);
      }
    },

    '808': function (buf, sr, o) {
      var n = buf.length, root = freq(midiOf(o.key, 1)), ph = 0;
      for (var i = 0; i < n; i++) {
        var t = i / sr;
        var glide = root * (1 + 0.55 * decay(t, 0.045));  // portamento inicial
        ph += 2 * Math.PI * glide / sr;
        var env = decay(t, 0.62) * attack(t, 0.004);
        buf[i] = sat(Math.sin(ph) * env, 2.4) * 0.92;
      }
    },

    snare: function (buf, sr) {
      var n = buf.length, f = new SVF(sr);
      for (var i = 0; i < n; i++) {
        var t = i / sr;
        var tone = (Math.sin(2 * Math.PI * 185 * t) + Math.sin(2 * Math.PI * 330 * t)) * 0.5;
        var nz = f.run(noise(), 1900, 0.8).bp;
        var env = decay(t, 0.105) * attack(t, 0.0008);
        buf[i] = (tone * 0.34 + nz * 0.85) * env * 0.85;
      }
    },

    clap: function (buf, sr) {
      var n = buf.length, f = new SVF(sr);
      var bursts = [0, 0.010, 0.020, 0.030];
      for (var i = 0; i < n; i++) {
        var t = i / sr, env = 0;
        for (var b = 0; b < bursts.length; b++) {
          if (t >= bursts[b]) {
            var dt = t - bursts[b];
            env += decay(dt, b === bursts.length - 1 ? 0.085 : 0.006);
          }
        }
        var nz = f.run(noise(), 1350, 0.7).bp;
        buf[i] = nz * Math.min(env, 1.6) * 0.62;
      }
    },

    hat: function (buf, sr) {
      var n = buf.length, f = new SVF(sr);
      for (var i = 0; i < n; i++) {
        var t = i / sr;
        var nz = f.run(noise(), 9000, 1.4).hp;
        buf[i] = nz * decay(t, 0.021) * attack(t, 0.0004) * 0.45;
      }
    },

    perc: function (buf, sr) {
      var n = buf.length, f = new SVF(sr);
      for (var i = 0; i < n; i++) {
        var t = i / sr;
        var nz = f.run(noise(), 6200, 1.1).bp;
        buf[i] = nz * decay(t, 0.038) * attack(t, 0.0012) * 0.55;
      }
    },

    /* loop de acordes — progressão menor i - VI - III - VII */
    melody: function (buf, sr, o) {
      var n = buf.length;
      var root = midiOf(o.key, 4);
      var chords = [[0, 3, 7, 12], [8, 12, 15, 20], [3, 7, 10, 15], [10, 14, 17, 22]];
      var slice = n / chords.length;
      for (var c = 0; c < chords.length; c++) {
        var start = Math.floor(c * slice), len = Math.floor(slice);
        for (var v = 0; v < chords[c].length; v++) {
          var fq = freq(root + chords[c][v]);
          var amp = 0.20 / (1 + v * 0.45);
          for (var i = 0; i < len && start + i < n; i++) {
            var t = i / sr;
            var env = decay(t, 0.55) * attack(t, 0.006);
            /* corpo + 2 harmônicos para soar mais "piano" */
            var s = Math.sin(2 * Math.PI * fq * t)
                  + 0.30 * Math.sin(4 * Math.PI * fq * t)
                  + 0.12 * Math.sin(6 * Math.PI * fq * t);
            buf[start + i] += s * env * amp;
          }
        }
      }
    },

    /* arpejo tipo violão */
    pluck: function (buf, sr, o) {
      var n = buf.length;
      var root = midiOf(o.key, 3);
      var seq = [0, 3, 7, 12, 15, 12, 7, 3];
      var slice = n / seq.length;
      for (var s = 0; s < seq.length; s++) {
        var start = Math.floor(s * slice);
        var fq = freq(root + seq[s]);
        var f = new SVF(sr);
        for (var i = 0; start + i < n; i++) {
          var t = i / sr;
          /* o corte olha só a queda: o ataque vale 0 no primeiro sample
             e cortaria a nota inteira antes dela começar */
          if (decay(t, 0.30) < 0.0015) break;
          var env = decay(t, 0.30) * attack(t, 0.002);
          /* onda dente-de-serra suavizada = corda dedilhada */
          var ph = (fq * t) % 1;
          var raw = 2 * ph - 1;
          var lp = f.run(raw, 2600 * decay(t, 0.18) + 500, 0.9).lp;
          buf[start + i] += lp * env * 0.24;
        }
      }
    },

    /* voz "aah" com formantes */
    vocal: function (buf, sr, o) {
      var n = buf.length;
      var fq = freq(midiOf(o.key, 4));
      var formants = [[700, 1.0], [1220, 0.45], [2600, 0.18]];
      for (var i = 0; i < n; i++) {
        var t = i / sr;
        var vib = 1 + 0.008 * Math.sin(2 * Math.PI * 5.2 * t);
        var env = Math.min(decay(t, 0.55), 1) * attack(t, 0.035);
        var s = 0;
        for (var h = 1; h <= 26; h++) {
          var hf = fq * h * vib;
          if (hf > sr * 0.45) break;
          var amp = 1 / h;
          for (var k = 0; k < formants.length; k++) {
            var d = Math.abs(hf - formants[k][0]) / 180;
            amp += formants[k][1] * Math.exp(-d * d) * 1.4;
          }
          s += Math.sin(2 * Math.PI * hf * t) * amp / 26;
        }
        buf[i] = s * env * 0.75;
      }
    },

    /* riser de ruído com filtro subindo */
    fx: function (buf, sr) {
      var n = buf.length, f = new SVF(sr);
      for (var i = 0; i < n; i++) {
        var p = i / n, t = i / sr;
        var fc = 200 * Math.pow(36, p);                 // sobe exponencialmente
        var nz = f.run(noise(), fc, 3.2).bp;
        var tone = Math.sin(2 * Math.PI * (180 * Math.pow(6, p)) * t) * 0.22;
        buf[i] = (nz * 1.5 + tone) * (0.12 + 0.88 * p * p) * 0.5;
      }
    }
  };

  /* durações padrão por tipo, em segundos (loops usam 1 compasso) */
  function lengthFor(type, bpm) {
    var bar = (60 / (bpm || 140)) * 4;
    switch (type) {
      case 'kick':  return 0.42;
      case '808':   return Math.max(bar * 0.75, 1.4);
      case 'snare': return 0.38;
      case 'clap':  return 0.40;
      case 'hat':   return 0.13;
      case 'perc':  return 0.20;
      case 'melody':
      case 'pluck': return bar;
      case 'vocal': return Math.min(bar, 1.6);
      case 'fx':    return bar;
      default:      return 0.5;
    }
  }

  /* Renderiza um AudioBuffer mono para o sample informado. */
  function render(ctx, sample) {
    var type = GEN[sample.type] ? sample.type : 'perc';
    var sr = ctx.sampleRate;
    var secs = lengthFor(type, sample.bpm);
    var buffer = ctx.createBuffer(1, Math.ceil(sr * secs), sr);
    var data = buffer.getChannelData(0);

    GEN[type](data, sr, { key: (sample.key && sample.key !== '—') ? sample.key : 'C' });

    /* normaliza e aplica um fade-out de 5 ms para não estalar */
    var peak = 0, i;
    for (i = 0; i < data.length; i++) { var a = Math.abs(data[i]); if (a > peak) peak = a; }
    var g = peak > 0 ? 0.89 / peak : 1;
    var fade = Math.min(Math.floor(sr * 0.005), Math.floor(data.length / 4));
    for (i = 0; i < data.length; i++) {
      var f = i > data.length - fade ? (data.length - i) / fade : 1;
      data[i] *= g * f;
    }
    return buffer;
  }

  global.Synth = { render: render, lengthFor: lengthFor };

})(window);
