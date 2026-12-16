// Presentation page: 3D wallet network in the hero, scroll-driven "how it works", counters.
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------- 3D network
(function network() {
  const cv = document.getElementById('net');
  if (!cv) return;
  const cx = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1, raf = 0, visible = true;
  let rng = 12345; const rnd = () => (rng = (rng * 16807) % 2147483647) / 2147483647;

  // nodes on a slightly flattened, lumpy sphere + a few dense clusters (groups of wallets)
  const N = 170, nodes = [];
  const clusters = [[0.6, 0.2, 0.3], [-0.5, -0.4, 0.2], [0.1, 0.55, -0.6]];
  for (let i = 0; i < N; i++) {
    let x, y, z;
    if (i < 45) {
      const c = clusters[i % 3];
      x = c[0] + (rnd() - 0.5) * 0.45; y = c[1] + (rnd() - 0.5) * 0.45; z = c[2] + (rnd() - 0.5) * 0.45;
    } else {
      const u = rnd() * 2 - 1, t = rnd() * Math.PI * 2, r = 0.75 + rnd() * 0.35;
      x = Math.sqrt(1 - u * u) * Math.cos(t) * r; y = u * r * 0.78; z = Math.sqrt(1 - u * u) * Math.sin(t) * r;
    }
    nodes.push({ x, y, z, big: rnd() > 0.93 });
  }
  // edges: each node to its nearest neighbours
  const edges = [], adj = nodes.map(() => []);
  const seen = new Set();
  for (let i = 0; i < N; i++) {
    const d = nodes.map((n, j) => [j, (n.x - nodes[i].x) ** 2 + (n.y - nodes[i].y) ** 2 + (n.z - nodes[i].z) ** 2]).filter(([j]) => j !== i).sort((a, b) => a[1] - b[1]);
    for (const [j] of d.slice(0, i < 45 ? 3 : 2)) {
      const k = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (seen.has(k)) continue;
      seen.add(k); edges.push([i, j]); adj[i].push(j); adj[j].push(i);
    }
  }

  // a trace: a walk through connected nodes, lit hop by hop
  let path = [], pathT = 0;
  function newPath() {
    let cur = Math.floor(rnd() * N); const p = [cur]; const used = new Set(p);
    for (let s = 0; s < 6; s++) {
      const nx = adj[cur].filter((j) => !used.has(j));
      if (!nx.length) break;
      cur = nx[Math.floor(rnd() * nx.length)]; p.push(cur); used.add(cur);
    }
    path = p.length >= 4 ? p : newPath() || p; pathT = 0;
    return path;
  }
  newPath();

  let ay = 0.6, ax = -0.25, mx = 0, my = 0, scrollK = 0;
  addEventListener('pointermove', (e) => { mx = (e.clientX / innerWidth - 0.5); my = (e.clientY / innerHeight - 0.5); }, { passive: true });
  addEventListener('scroll', () => { scrollK = Math.min(1, scrollY / Math.max(1, H)); }, { passive: true });

  function size() {
    const r = cv.getBoundingClientRect(); dpr = Math.min(devicePixelRatio || 1, 2);
    W = r.width; H = r.height; cv.width = W * dpr; cv.height = H * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  const OR = [255, 106, 19];

  let last = 0;
  function frame(now) {
    const dt = Math.min(50, now - (last || now)); last = now;
    if (!reduce) { ay += dt * 0.00009 * (1 + scrollK * 3); pathT += dt / 520; }
    if (pathT > path.length + 3) newPath();
    const mobile = W < 820;
    const R = Math.min(W, H) * (mobile ? 0.46 : 0.42) * (1 + scrollK * 0.25);
    const ox = mobile ? W * 0.5 : W * 0.68, oy = H * (mobile ? 0.58 : 0.5) - scrollK * 60;
    const rx = ax + my * 0.35, ry = ay + mx * 0.5;
    const cyr = Math.cos(ry), syr = Math.sin(ry), cxr = Math.cos(rx), sxr = Math.sin(rx);
    const P = nodes.map((n) => {
      const x1 = n.x * cyr - n.z * syr, z1 = n.x * syr + n.z * cyr;
      const y2 = n.y * cxr - z1 * sxr, z2 = n.y * sxr + z1 * cxr;
      const f = 2.6 / (2.6 + z2);
      return { x: ox + x1 * R * f, y: oy + y2 * R * f, z: z2, f };
    });
    cx.clearRect(0, 0, W, H);
    const lit = new Set(), litEdges = new Map();
    const hop = Math.floor(pathT), frac = pathT - hop;
    for (let i = 0; i < path.length; i++) if (i <= hop) lit.add(path[i]);
    for (let i = 0; i + 1 < path.length; i++) if (i < hop) litEdges.set(`${path[i]}-${path[i + 1]}`, i + 1 < hop ? 1 : Math.min(1, frac * 1.4));
    const fade = pathT > path.length + 1.5 ? Math.max(0, 1 - (pathT - path.length - 1.5) / 1.5) : 1;
    const dim = mobile ? 0.55 : 1;

    cx.lineCap = 'round';
    for (const [i, j] of edges) {
      const a = P[i], b = P[j];
      const depth = (2 - (a.z + b.z) / 2) / 3;
      cx.strokeStyle = `rgba(244,244,245,${(0.05 + depth * 0.13) * dim})`;
      cx.lineWidth = 0.8;
      cx.beginPath(); cx.moveTo(a.x, a.y); cx.lineTo(b.x, b.y); cx.stroke();
    }
    // lit trace
    for (let i = 0; i + 1 < path.length; i++) {
      const k1 = `${path[i]}-${path[i + 1]}`;
      const p = litEdges.get(k1); if (!p) continue;
      const a = P[path[i]], b = P[path[i + 1]];
      const ex = a.x + (b.x - a.x) * p, ey = a.y + (b.y - a.y) * p;
      cx.strokeStyle = `rgba(${OR},${0.9 * fade})`; cx.lineWidth = 2;
      cx.shadowColor = `rgba(${OR},${0.8 * fade})`; cx.shadowBlur = 12;
      cx.beginPath(); cx.moveTo(a.x, a.y); cx.lineTo(ex, ey); cx.stroke();
      cx.shadowBlur = 0;
      if (p < 1) { cx.fillStyle = `rgba(255,190,140,${fade})`; cx.beginPath(); cx.arc(ex, ey, 2.6, 0, 7); cx.fill(); }
    }
    // nodes, back to front
    const order = P.map((p, i) => i).sort((a, b) => P[b].z - P[a].z);
    for (const i of order) {
      const p = P[i], depth = (1.2 - p.z) / 2.4;
      const r = (nodes[i].big ? 2.8 : 1.6) * p.f * (mobile ? 0.9 : 1);
      if (lit.has(i)) {
        cx.fillStyle = `rgba(${OR},${fade})`; cx.shadowColor = `rgba(${OR},${0.9 * fade})`; cx.shadowBlur = 16;
        cx.beginPath(); cx.arc(p.x, p.y, r + 2, 0, 7); cx.fill(); cx.shadowBlur = 0;
      } else {
        cx.fillStyle = `rgba(244,244,245,${(0.18 + depth * 0.6) * dim})`;
        cx.beginPath(); cx.arc(p.x, p.y, r, 0, 7); cx.fill();
      }
    }
    if (visible && !reduce) raf = requestAnimationFrame(frame);
  }
  size();
  addEventListener('resize', () => { size(); if (reduce) frame(performance.now()); });
  if ('IntersectionObserver' in window) new IntersectionObserver(([v]) => {
    visible = v.isIntersecting; cancelAnimationFrame(raf); if (visible && !reduce) { last = 0; raf = requestAnimationFrame(frame); }
  }).observe(cv);
  if (reduce) { pathT = path.length; frame(performance.now()); } else raf = requestAnimationFrame(frame);
})();

// ---------------------------------------------------------------- how it works: steps drive the 3D stage
(function how() {
  const steps = [...document.querySelectorAll('.how-steps li')];
  const panes = [...document.querySelectorAll('.stage .pane')];
  const stage = document.getElementById('stage');
  const section = document.querySelector('.how');
  if (!steps.length || !stage) return;
  const set = (k) => {
    steps.forEach((s, i) => s.classList.toggle('on', i === k));
    panes.forEach((p, i) => { p.classList.toggle('on', i === k); p.classList.toggle('past', i < k); });
  };
  set(0);
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((list) => { for (const v of list) if (v.isIntersecting) set(Number(v.target.dataset.step)); }, { rootMargin: '-45% 0px -45% 0px' });
    steps.forEach((s) => io.observe(s));
  }
  if (reduce) return;
  let tick = false;
  const tilt = () => {
    tick = false;
    const r = section.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, (innerHeight - r.top) / (r.height + innerHeight)));
    stage.style.setProperty('--ry', `${(-18 + p * 30).toFixed(2)}deg`);
    stage.style.setProperty('--rx', `${(12 - p * 10).toFixed(2)}deg`);
  };
  addEventListener('scroll', () => { if (!tick) { tick = true; requestAnimationFrame(tilt); } }, { passive: true });
  tilt();
})();

// ---------------------------------------------------------------- counters (the real numbers from the dated case)
(function counters() {
  const els = [...document.querySelectorAll('[data-count]')];
  if (reduce || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((list) => {
    for (const v of list) {
      if (!v.isIntersecting) continue;
      io.unobserve(v.target);
      const el = v.target, to = Number(el.dataset.count), t0 = performance.now();
      const step = (now) => { const k = Math.min(1, (now - t0) / 1300); const e = 1 - (1 - k) ** 3; el.textContent = String(Math.round(to * e)); if (k < 1) requestAnimationFrame(step); };
      el.textContent = '0'; requestAnimationFrame(step);
    }
  }, { threshold: 0.6 });
  els.forEach((e) => io.observe(e));
})();

// ---------------------------------------------------------------- hero search → the app
(function heroSearch() {
  const f = document.querySelector('.hero-search');
  if (!f) return;
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = f.querySelector('input').value.trim();
    if (!q) { f.querySelector('input').focus(); return; }
    location.href = `/app?q=${encodeURIComponent(q)}`;
  });
})();
