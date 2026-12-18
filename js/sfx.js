/* CP77 – zvuky nástrojů (Randocall, CyberDice), syntetizované ve Web Audio, žádné soubory.
   window.CP77Sfx = { on(), set(bool), play(name, opts) }
   name: dice {hits:[ms…]}, coin {land:ms}, flip, tap, cash, swish, swap, ok, land */
(() => {
  const KEY = "cp77:sound";
  let ctx = null;
  const on = () => { try { return JSON.parse(localStorage.getItem(KEY) ?? "true") !== false; } catch { return true; } };
  const set = v => { try { localStorage.setItem(KEY, JSON.stringify(!!v)); } catch { /* ignore */ } };
  const ac = () => {
    if (!ctx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; ctx = new C(); }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  };
  let noiseBuf = null;
  const noise = c => {
    if (noiseBuf) return noiseBuf;
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  };
  const master = c => { const g = c.createGain(); g.gain.value = .55; g.connect(c.destination); return g; };

  // krátký „šum“ přes pásmový filtr (klapnutí, švihnutí)
  function burst(c, out, t, { dur = .05, f = 1800, q = 1.2, vol = .6, sweep = 0 } = {}) {
    const s = c.createBufferSource(); s.buffer = noise(c);
    const bp = c.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.setValueAtTime(f, t); bp.Q.value = q;
    if (sweep) bp.frequency.exponentialRampToValueAtTime(sweep, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur);
    s.connect(bp); bp.connect(g); g.connect(out); s.start(t, Math.random() * .5); s.stop(t + dur + .02);
  }
  // tón s rychlým útlumem (cinknutí, pípnutí)
  function ping(c, out, t, f, { dur = .4, vol = .3, type = "sine" } = {}) {
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .005); g.gain.exponentialRampToValueAtTime(.001, t + dur);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + .02);
  }

  const SND = {
    // kostka: drkotání v ruce a klapnutí při každém odrazu
    dice(c, out, t, { hits = [450, 990, 1320] } = {}) {
      for (let i = 0; i < 6; i++) burst(c, out, t + i * .045, { dur: .03, f: 2400 + Math.random() * 1200, vol: .18 });
      hits.forEach((ms, i) => {
        const v = .75 / (i + 1);
        burst(c, out, t + ms / 1000, { dur: .06, f: 1500 + i * 300, q: 1.8, vol: v });
        burst(c, out, t + ms / 1000 + .04, { dur: .04, f: 2800, q: 2, vol: v * .5 });
      });
    },
    // mince: vířivé točení a cinknutí při dopadu
    coin(c, out, t, { land = 1500 } = {}) {
      const o = c.createOscillator(); o.type = "triangle"; o.frequency.setValueAtTime(3200, t);
      const lfo = c.createOscillator(); lfo.frequency.setValueAtTime(28, t); lfo.frequency.linearRampToValueAtTime(9, t + land / 1000);
      const lg = c.createGain(); lg.gain.value = .5; const g = c.createGain(); g.gain.setValueAtTime(.0, t);
      g.gain.linearRampToValueAtTime(.06, t + .08); g.gain.linearRampToValueAtTime(.0, t + land / 1000);
      const am = c.createGain(); am.gain.value = .5;
      lfo.connect(lg); lg.connect(am.gain); o.connect(am); am.connect(g); g.connect(out);
      o.start(t); lfo.start(t); o.stop(t + land / 1000 + .05); lfo.stop(t + land / 1000 + .05);
      const L = t + land / 1000;
      for (const [f, v, d] of [[2093, .28, .9], [3136, .18, .7], [4699, .12, .5], [6272, .06, .3]]) ping(c, out, L, f, { vol: v, dur: d });
      ping(c, out, L + .14, 2093, { vol: .1, dur: .5 }); // malý odskok
      burst(c, out, L, { dur: .04, f: 5000, q: 2, vol: .25 });
    },
    flip(c, out, t) { burst(c, out, t, { dur: .2, f: 700, sweep: 3500, q: .9, vol: .35 }); ping(c, out, t + .16, 1568, { vol: .08, dur: .25 }); },
    tap(c, out, t) { burst(c, out, t, { dur: .025, f: 2200, q: 3, vol: .35 }); },
    cash(c, out, t) { burst(c, out, t, { dur: .05, f: 3000, q: 2, vol: .25 }); ping(c, out, t + .03, 1319, { vol: .18, dur: .3 }); ping(c, out, t + .11, 1760, { vol: .2, dur: .5 }); },
    swish(c, out, t) { burst(c, out, t, { dur: .22, f: 3200, sweep: 600, q: .8, vol: .3 }); },
    swap(c, out, t) { burst(c, out, t, { dur: .35, f: 500, sweep: 2500, q: .7, vol: .3 }); burst(c, out, t + .3, { dur: .3, f: 2500, sweep: 500, q: .7, vol: .22 }); },
    ok(c, out, t) { ping(c, out, t, 1047, { vol: .16, dur: .25 }); ping(c, out, t + .09, 1568, { vol: .16, dur: .45 }); },
    land(c, out, t) { burst(c, out, t, { dur: .08, f: 900, q: 1.5, vol: .5 }); },
  };

  function play(name, opts) {
    if (!on() || !SND[name]) return;
    const c = ac(); if (!c) return;
    try { SND[name](c, master(c), c.currentTime + .01, opts); } catch { /* zvuk není podstatný */ }
  }
  window.CP77Sfx = { on, set, play };
})();
