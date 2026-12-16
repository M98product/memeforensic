// Shared by every page: mobile menu, scroll reveal, split headings, live API status in the footer.
document.documentElement.classList.add('js');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

// mobile menu
const btn = document.getElementById('menuBtn'), nav = document.getElementById('nav');
if (btn && nav) {
  btn.addEventListener('click', () => { const o = nav.classList.toggle('open'); btn.setAttribute('aria-expanded', String(o)); });
  nav.addEventListener('click', (e) => { if (e.target.closest('a')) { nav.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); } });
}

// headings revealed word by word
for (const el of document.querySelectorAll('[data-split]')) {
  const words = el.textContent.trim().split(/\s+/);
  el.setAttribute('aria-label', el.textContent.trim());
  el.innerHTML = words.map((w, i) => `<span class="w" aria-hidden="true"><span style="--i:${i}">${w.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</span></span>`).join(' ');
}

// reveal on scroll
const targets = [...document.querySelectorAll('[data-reveal], [data-split]')];
if (reduce || !('IntersectionObserver' in window)) targets.forEach((e) => e.classList.add('in'));
else {
  const io = new IntersectionObserver((list) => {
    for (const v of list) if (v.isIntersecting) { v.target.classList.add('in'); io.unobserve(v.target); }
  }, { rootMargin: '0px 0px -10% 0px', threshold: 0.05 });
  targets.forEach((e) => io.observe(e));
}

// live API status (real call)
(async () => {
  const fs = document.getElementById('footStatus'), prov = document.getElementById('prov');
  try {
    const r = await fetch('/api/status', { headers: { accept: 'application/json' } });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error && j.error.message);
    const st = j.data;
    const lim = st.onlyPublic;
    const from = st.historyFrom ? new Date(st.historyFrom * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : null;
    const txt = lim ? `API en ligne · RPC public${from ? `, historique depuis le ${from}` : ''}` : `API en ligne · ${st.providers[0]}`;
    if (fs) { fs.className = `foot-status ${lim ? 'lim' : 'ok'}`; fs.querySelector('span').textContent = txt; }
    if (prov && !document.body.classList.contains('app-page')) { prov.hidden = false; prov.className = `prov ${lim ? 'lim' : 'ok'}`; prov.innerHTML = `<i></i>${lim ? 'RPC public' : st.providers[0]}`; prov.title = st.limits || ''; }
  } catch {
    if (fs) { fs.className = 'foot-status err'; fs.querySelector('span').textContent = 'API injoignable pour le moment'; }
  }
})();
