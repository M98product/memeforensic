// Dashboard: ranked tokens and newly detected tokens, from /api/board (Jupiter market data, 0 Helius credit).
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nm = (x, n = 22) => { const t = String(x ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '—');
const nfc = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 });
const usd = (v) => (v == null ? '<span class="na">n/d</span>' : `${nfc.format(v)} $`);
const int = (v) => (v == null ? '<span class="na">n/d</span>' : nfc.format(v));
const pct = (v, d = 0) => (v == null ? '' : `<span class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : ''}${Math.abs(v) >= 1000 ? nfc.format(v) : v.toFixed(d)} %</span>`);
const age = (h) => (h == null ? 'n/d' : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${h.toFixed(h < 10 ? 1 : 0)} h` : `${Math.round(h / 24)} j`);
const icon = (t) => (t.icon ? `<img class="ti" src="${esc(t.icon)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="ti"></span>');
const cls = (s) => (s >= 70 ? 'hi' : s >= 45 ? 'mid' : 'lo');
let data = null, open = null, timer = null;

function detail(t) {
  return `<tr class="det"><td colspan="9"><div class="det-in">
    <div><h4>Détail du score <span class="muted small">calculé sur ${t.basis} points disponibles, ramené à 100</span></h4>
      <ul class="parts">${t.parts.map((p) => `<li class="${p.points == null ? 'off' : ''}"><span>${esc(p.label)}</span><i><b style="width:${p.points == null ? 0 : (p.points / p.max) * 100}%"></b></i><em>${p.points == null ? 'indisponible' : `${p.points} / ${p.max}`}</em><small>${esc(p.detail || '')}</small></li>`).join('')}</ul></div>
    <div><h4>Constats</h4>${t.flags.length ? `<ul class="flags">${t.flags.map((f) => `<li class="f-${f.lvl}">${esc(f.text)}</li>`).join('')}</ul>` : '<p class="muted small">Aucun signal négatif dans les données de marché.</p>'}
      <dl class="kv2"><dt>Mint</dt><dd class="mono">${esc(t.mint)}</dd><dt>Créateur (selon Jupiter)</dt><dd class="mono">${esc(t.dev || 'n/d')}</dd><dt>Plateforme</dt><dd>${esc(t.launchpad || 'n/d')}</dd><dt>Capitalisation</dt><dd>${usd(t.mcap)}</dd><dt>Volume 24 h</dt><dd>${usd(t.volume24h)}</dd></dl>
      <div class="det-act"><a class="btn primary sm" href="/app?q=${encodeURIComponent(t.mint)}">Enquête on-chain <span class="arr">→</span></a><a class="textlink small" href="https://solscan.io/token/${encodeURIComponent(t.mint)}" target="_blank" rel="noopener">Solscan</a></div>
      <p class="muted small">L'enquête vérifie on-chain le créateur, ses autres tokens, les premiers acheteurs et les holders (environ 120 à 180 crédits Helius).</p></div>
  </div></td></tr>`;
}

function render() {
  const d = data; if (!d) return;
  const when = new Date(d.at).toLocaleTimeString('fr-FR');
  $('#dNote').textContent = d.note;
  $('#dMeta').innerHTML = `<span><b>${d.scanned}</b> tokens observés</span><span><b>${d.retained}</b> retenus par les filtres</span><span>Mis à jour à <b>${when}</b>${d.stale ? ' (Jupiter injoignable : données précédentes)' : ''}</span><span><b>0</b> crédit Helius</span>`;
  $('#dCount').textContent = `· ${d.tokens.length} affichés`;
  $('#dTop').innerHTML = d.tokens.length ? `<table class="d-tbl"><thead><tr><th>#</th><th>Token</th><th>Score</th><th class="r">Âge</th><th class="r">Holders</th><th class="r">Liquidité</th><th class="r">Volume 1 h</th><th class="r">Achats / ventes</th><th class="r">Principaux holders</th></tr></thead><tbody>${d.tokens.map((t, i) => `<tr class="row${open === t.mint ? ' open' : ''}" data-mint="${esc(t.mint)}" tabindex="0" role="button" aria-expanded="${open === t.mint}">
      <td class="muted">${i + 1}</td><td><span class="tk">${icon(t)}<span><b>${esc(nm(t.symbol || t.name || '?', 14))}</b><small>${esc(nm(t.name || '', 24))}</small></span>${t.flags.some((f) => f.lvl === 'high') ? '<i class="warn" title="Signal négatif : voir le détail">!</i>' : ''}</span></td>
      <td><span class="sc ${cls(t.score)}"><b>${t.score}</b><i><u style="width:${t.score}%"></u></i></span></td>
      <td class="r">${age(t.ageH)}</td><td class="r">${int(t.holders)}<small>${pct(t.holderChange1h)}</small></td><td class="r">${usd(t.liquidity)}</td>
      <td class="r">${usd(t.volume1h)}<small>${pct(t.volumeChange1h)}</small></td><td class="r">${t.buys1h == null ? '<span class="na">n/d</span>' : `<span class="pos">${nfc.format(t.buys1h)}</span> / <span class="neg">${nfc.format(t.sells1h || 0)}</span>`}<small>${t.traders1h != null ? `${nfc.format(t.traders1h)} traders` : ''}</small></td>
      <td class="r">${t.topHoldersPct == null ? '<span class="na">n/d</span>' : `<span class="${t.topHoldersPct >= 40 ? 'neg' : ''}">${t.topHoldersPct.toFixed(1)} %</span>`}</td></tr>${open === t.mint ? detail(t) : ''}`).join('')}</tbody></table>`
    : '<p class="muted d-empty">Aucun token ne passe les filtres pour l\'instant. Élargissez l\'âge maximum ou baissez les seuils.</p>';
  $('#dFreshCount').textContent = `· ${d.fresh.length}`;
  $('#dFresh').innerHTML = d.fresh.length ? `<table class="d-tbl"><thead><tr><th>Token</th><th class="r">Créé il y a</th><th>Plateforme</th><th class="r">Holders</th><th class="r">Liquidité</th><th class="r">Transactions 5 min</th><th>Créateur</th><th></th></tr></thead><tbody>${d.fresh.map((t) => `<tr><td><span class="tk">${icon(t)}<span><b>${esc(nm(t.symbol || t.name || '?', 14))}</b><small>${esc(nm(t.name || '', 24))}</small></span></span></td><td class="r">${age(t.ageH)}</td><td class="muted">${esc(t.launchpad || 'n/d')}</td><td class="r">${int(t.holders)}</td><td class="r">${usd(t.liquidity)}</td><td class="r">${int(t.tx5m)}</td>
      <td class="mono muted">${esc(short(t.dev))}${t.devMints >= 10 ? ` <span class="neg small" title="Tokens lancés par ce créateur, selon Jupiter">${t.devMints} tokens</span>` : ''}</td><td class="r"><a class="textlink small" href="/app?q=${encodeURIComponent(t.mint)}">Enquête</a></td></tr>`).join('')}</tbody></table>` : '<p class="muted d-empty">Aucun nouveau token reçu.</p>';
}

async function load() {
  const f = new FormData($('#dFilters'));
  $('#dRefresh').disabled = true;
  try {
    const r = await fetch('/api/board?' + new URLSearchParams(f), { cache: 'no-store' });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error.message);
    data = j.data; render();
  } catch (e) {
    $('#dNote').textContent = `Classement indisponible : ${e.message}`;
    if (!data) { $('#dTop').innerHTML = ''; $('#dFresh').innerHTML = ''; }
  }
  $('#dRefresh').disabled = false;
  clearTimeout(timer); timer = setTimeout(() => { if (!document.hidden) load(); else timer = setTimeout(load, 30000); }, 60000);
}
$('#dFilters').addEventListener('change', () => { open = null; load(); });
$('#dRefresh').addEventListener('click', load);
$('#dTop').addEventListener('click', (e) => { if (e.target.closest('a')) return; const r = e.target.closest('tr.row'); if (!r) return; open = open === r.dataset.mint ? null : r.dataset.mint; render(); });
$('#dTop').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('tr.row')) e.target.click(); });
$('#dTop').addEventListener('error', (e) => { if (e.target.matches && e.target.matches('img.ti')) e.target.replaceWith(Object.assign(document.createElement('span'), { className: 'ti' })); }, true);
$('#dFresh').addEventListener('error', (e) => { if (e.target.matches && e.target.matches('img.ti')) e.target.replaceWith(Object.assign(document.createElement('span'), { className: 'ti' })); }, true);
load();
