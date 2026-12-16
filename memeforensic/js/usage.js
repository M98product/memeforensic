// API Usage: real numbers from /api/usage (credits measured by the server on every Helius call).
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('fr-FR');
const card = (k, v, s) => `<div class="u-card"><span class="k">${k}</span><b>${v}</b><span class="s">${s || ''}</span></div>`;

async function load() {
  let d;
  try { const r = await fetch('/api/usage', { cache: 'no-store' }); const j = await r.json(); if (!j.ok) throw new Error(j.error.message); d = j.data; }
  catch (e) { $('#uNote').textContent = `Impossible de lire la consommation : ${e.message}`; return; }
  const pct = d.quota ? (d.measured / d.quota) * 100 : 0;
  $('#uNote').textContent = d.helius ? d.note : 'Aucune clé Helius configurée : aucun crédit n\'est consommé.';
  $('#uMonth').textContent = `· ${d.month}${d.persistent ? '' : ' · compteur en mémoire seulement (Redis non connecté)'}`;
  $('#uCards').innerHTML = [
    card('Crédits mesurés ce mois', nf.format(d.measured), `${pct.toFixed(pct < 1 ? 2 : 1)} % du quota`),
    card('Crédits restants (estimation)', nf.format(d.remainingEstimate), `quota mensuel : ${nf.format(d.quota)}`),
    card('Requêtes Helius', nf.format(d.calls), d.calls ? `${(d.measured / d.calls).toFixed(1)} crédits par requête en moyenne` : ''),
  ].join('') + `<div class="u-bar" role="img" aria-label="${pct.toFixed(1)} % du quota utilisé"><i style="width:${Math.min(100, pct).toFixed(2)}%"></i></div>`;
  $('#uFeat').innerHTML = d.features.length ? `<table class="u-tbl"><thead><tr><th>Fonctionnalité</th><th class="r">Crédits</th><th class="r">Part</th><th class="r">Requêtes</th><th class="r">Crédits / requête</th></tr></thead><tbody>${d.features.map((f) => `<tr><td>${esc(f.label)}</td><td class="r">${nf.format(f.credits)}</td><td class="r">${d.measured ? ((f.credits / d.measured) * 100).toFixed(1) : 0} %</td><td class="r">${nf.format(f.calls)}</td><td class="r">${f.calls ? (f.credits / f.calls).toFixed(1) : '—'}</td></tr>`).join('')}</tbody></table>` : '<p class="muted u-empty">Aucune consommation mesurée ce mois-ci.</p>';
  const max = Math.max(1, ...d.days.map((x) => x.credits));
  $('#uDays').innerHTML = d.days.length ? d.days.map((x) => `<div class="u-day" title="${esc(x.day)} : ${nf.format(x.credits)} crédits, ${nf.format(x.calls)} requêtes"><i style="height:${Math.max(x.credits ? 3 : 0, (x.credits / max) * 100).toFixed(1)}%"></i><span>${esc(x.day.slice(8))}</span><em>${x.credits ? nf.format(x.credits) : ''}</em></div>`).join('') : '<p class="muted u-empty">Historique par jour disponible quand Redis est connecté.</p>';
  $('#uCosts').innerHTML = `<table class="u-tbl"><thead><tr><th>Action</th><th>Coût</th><th>Détail</th></tr></thead><tbody>${d.costs.map((c) => `<tr><td>${esc(c.feature)}</td><td class="or">${esc(c.cost)}</td><td class="muted">${esc(c.detail)}</td></tr>`).join('')}</tbody></table>`;
}
load();
