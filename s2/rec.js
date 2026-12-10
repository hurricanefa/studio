/* Hurricane FA – fabrique la vidéo TikTok d'une bannière, dans le navigateur.
   La bannière tourne dans un cadre caché ; à chaque image on fige ses animations au bon instant,
   on la dessine dans un canvas, et on enregistre en WebM transparent (+ MP4 sur fond sombre). */
window.HFAREC = (() => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const kebab = p => p.startsWith("--") ? p : p.replace(/[A-Z]/g, c => "-" + c.toLowerCase());
  const SKIP = new Set(["offset", "easing", "composite", "computedOffset"]);

  async function load(src, W, H) {
    const f = document.createElement("iframe");
    f.style.cssText = `position:fixed;left:-${W + 50}px;top:0;width:${W}px;height:${H}px;border:0;opacity:0;pointer-events:none`;
    f.src = src; document.body.appendChild(f);
    await new Promise(r => f.onload = r);
    await sleep(3200);                       // pseudo décodé, statut vérifié, ligne des réseaux construite
    return f;
  }

  function snapshot(doc, anims, t0, t) {
    let css = "*,*::before,*::after{animation:none!important;transition:none!important}\n", id = 0;
    const ids = new Map();
    doc.querySelectorAll("[data-fz]").forEach(e => e.removeAttribute("data-fz"));
    for (const a of anims) {
      a.currentTime = t0 + t;
      const e = a.effect; if (!e || !e.target) continue;
      const el = e.target, ps = e.pseudoElement || "";
      if (!ids.has(el)) { ids.set(el, ++id); el.setAttribute("data-fz", id); }
      const props = new Set(); for (const k of e.getKeyframes()) for (const p in k) if (!SKIP.has(p)) props.add(kebab(p));
      const cs = doc.defaultView.getComputedStyle(el, ps || null); let decl = "";
      for (const p of props) { const v = cs.getPropertyValue(p); if (v !== "") decl += `${p}:${v}!important;`; }
      if (decl) css += `[data-fz="${ids.get(el)}"]${ps}{${decl}}\n`;
    }
    // faces 3D tournées vers l'arrière (backface-visibility:hidden) : le rendu en image ne les cache pas tout seul
    doc.querySelectorAll("*").forEach(el => {
      if (doc.defaultView.getComputedStyle(el).backfaceVisibility !== "hidden") return;
      let m = new DOMMatrix(), p = el;
      while (p && p.nodeType === 1) { const tr = doc.defaultView.getComputedStyle(p).transform; if (tr && tr !== "none") m = new DOMMatrix(tr).multiply(m); p = p.parentElement; }
      if (m.m33 < 0) { if (!ids.has(el)) { ids.set(el, ++id); el.setAttribute("data-fz", id); } css += `[data-fz="${ids.get(el)}"]{visibility:hidden!important}\n`; }
    });
    const clone = doc.documentElement.cloneNode(true);
    clone.querySelectorAll("script").forEach(s => s.remove());
    const st = doc.createElement("style"); st.textContent = css; clone.querySelector("head").appendChild(st);
    return new XMLSerializer().serializeToString(clone);
  }

  async function draw(ctx, xhtml, W, H, bg) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject x="0" y="0" width="${W}" height="${H}">${xhtml}</foreignObject></svg>`;
    const img = new Image(); img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await img.decode();
    ctx.clearRect(0, 0, W, H); if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H); }
    ctx.drawImage(img, 0, 0, W, H);
  }

  function recorder(canvas, mime, bps) {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported(mime)) return null;
    const stream = canvas.captureStream(0), track = stream.getVideoTracks()[0], ch = [];
    const r = new MediaRecorder(stream, {mimeType: mime, videoBitsPerSecond: bps});
    r.ondataavailable = e => e.data.size && ch.push(e.data);
    return {r, track, ch, mime};
  }

  /* src : URL de la bannière ; W,H : taille d'origine ; opts.mp4 : faire aussi le MP4 */
  async function make(src, W, H, opts = {}) {
    const Z = W * H > 60000 ? 1.5 : 2, CW = W * Z, CH = H * Z, FPS = 25, onProg = opts.onProg || (() => {});
    const f = await load(src + (src.includes("?") ? "&" : "?") + "taille=" + Z, CW, CH);
    try {
      const doc = f.contentDocument, tk = doc.querySelector(".tk");
      const anims = doc.getAnimations(); anims.forEach(a => a.pause());
      /* durée de la boucle = plus petit multiple commun de toutes les animations répétées (boucle sans saut) */
      const gcd = (a, b) => b ? gcd(b, a % b) : a, lcm = (a, b) => a / gcd(a, b) * b;
      let l = 120;                                    // en dixièmes de seconde (12 s minimum)
      for (const a of anims) { const tm = a.effect && a.effect.getTiming(); if (tm && tm.iterations === Infinity && tm.duration > 0) l = lcm(l, Math.round(tm.duration / 100)); }
      const L = Math.min(l, 480) / 10, N = Math.round(L * FPS);
      const t0 = 3200;
      const c1 = document.createElement("canvas"); c1.width = CW; c1.height = CH; const x1 = c1.getContext("2d");
      /* passe 1 : toutes les images, gardées compressées */
      const frames = [];
      for (let i = 0; i < N; i++) {
        await draw(x1, snapshot(doc, anims, t0, i * 1000 / FPS), CW, CH, null);
        frames.push(await new Promise(r => c1.toBlob(r, "image/webp", .95)));
        onProg(.7 * (i + 1) / N, "frames");
      }
      /* passe 2 : lecture en temps réel pendant l'enregistrement (timing exact) */
      const c2 = document.createElement("canvas"); c2.width = CW; c2.height = CH; const x2 = c2.getContext("2d");
      const rw = recorder(c1, "video/webm;codecs=vp9", 8e6) || recorder(c1, "video/webm", 8e6);
      const rm = opts.mp4 ? (recorder(c2, "video/mp4;codecs=avc1", 8e6) || recorder(c2, "video/mp4", 8e6)) : null;
      if (!rw) throw new Error("rec");
      const bmp = i => createImageBitmap(frames[i]);
      let next = bmp(0);
      const paint = im => { x1.clearRect(0, 0, CW, CH); x1.drawImage(im, 0, 0);
        if (rm) { x2.fillStyle = "#0b0f17"; x2.fillRect(0, 0, CW, CH); x2.drawImage(im, 0, 0); }
        rw.track.requestFrame(); if (rm) rm.track.requestFrame(); };
      paint(await next); next = bmp(1);
      rw.r.start(); if (rm) rm.r.start();
      const start = performance.now();
      for (let i = 1; i <= N; i++) {
        const im = i < N ? await next : null; if (i + 1 < N) next = bmp(i + 1);
        const wait = start + i * 1000 / FPS - performance.now(); if (wait > 0) await sleep(wait);
        if (im) { paint(im); im.close(); }
        onProg(.7 + .3 * i / N, "rec");
      }
      const stop = o => new Promise(res => { o.r.onstop = () => res(new Blob(o.ch, {type: o.mime})); o.r.stop(); });
      const webm = await stop(rw), mp4 = rm ? await stop(rm) : null;
      return {webm, mp4, seconds: L};
    } finally { f.remove(); }
  }
  return {make};
})();
