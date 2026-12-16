// Smart Wallets: ranking, candidates and wallet detail. Every costly action shows its cost first.
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (a, n = 5) => (a ? `${a.slice(0, n)}…${a.slice(-n)}` : '—');
const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const na = '<span class="na">n/d</span>';
const sol = (v) => (v == null ? na : `<span class="${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}">${v > 0 ? '+' : ''}${nf.format(v)} SOL</span>`);
const pct = (v) => (v == null ? na : `<span class="${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}">${v > 0 ? '+' : ''}${(v * 100).toFixed(0)} %</span>`);
const dur = (s) => (s == null ? na : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${(s / 3600).toFixed(1)} h` : `${Math.round(s / 86400)} j`);
const ago = (t) => (t == null ? na : dur(Date.now() / 1000 - t));
const cls = (s) => (s >= 70 ? 'hi' : s >= 45 ? 'mid' : 'lo');
const FLAG = { bot: 'bot probable', onehit: 'un seul gros gain', truncated: 'historique partiel', incomplete: 'peu représentatif' };
const log = (m, k = '') => { const l = $('#swLog'); l.className = `sw-log ${k}`; l.innerHTML = m; };

async function api(op, p = {}) {
  const r = await fetch(`/api/${op}?` + new URLSearchParams(p), { cache: 'no-store' });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error.message);
  return j.data;
}

let L = null;
async function load() {
  try { L = await api('swlist'); } catch (e) { log(`Lecture impossible : ${esc(e.message)}`, 'err'); return; }
  if (!L.persistent) { log('La base Redis n\'est pas connectée : les Smart Wallets ne peuvent pas être enregistrés.', 'err'); }
  $('#swMeta').innerHTML = `<span><b>${L.tokensScanned}</b> tokens analysés</span><span><b>${L.candidatesTotal}</b> candidats</span><span><b>${L.evaluated}</b> wallets évalués</span><span><b>${L.ranked.length}</b> classés</span>`;
  if (L.costs) { $('#cDiscover').textContent = `Coût : ${L.costs.discover}`; $('#cEval').textContent = 'Coût : 10 à 100 crédits par wallet (≈ 30 à 300 pour 3) ; les bots à haute fréquence sont écartés pour 1 crédit'; }
  $('#swCount').textContent = `· ${L.ranked.length} wallet${L.ranked.length > 1 ? 's' : ''} avec au moins 5 positions clôturées`;
  $('#swRank').innerHTML = L.ranked.length ? `<table class="d-tbl"><thead><tr><th>#</th><th>Wallet</th><th>Score</th><th class="r">Profit réalisé</th><th class="r">Réussite</th><th class="r">ROI médian</th><th class="r">Positions clôturées</th><th class="r">Détention médiane</th><th class="r">Entrées précoces</th><th class="r">Dernier trade</th></tr></thead><tbody>${L.ranked.map((w, i) => `<tr class="row" data-w="${esc(w.address)}" tabindex="0" role="button">
      <td class="muted">${i + 1}</td><td><span class="mono">${esc(short(w.address))}</span>${(w.flags || []).map((f) => `<span class="fl">${esc(FLAG[f] || f)}</span>`).join('')}</td>
      <td><span class="sc ${cls(w.score)}"><b>${w.score}</b><i><u style="width:${w.score}%"></u></i></span></td>
      <td class="r">${sol(w.realized)}</td><td class="r">${w.winRate == null ? na : `${(w.winRate * 100).toFixed(0)} %`}</td><td class="r">${pct(w.roiMedian)}</td><td class="r">${w.closed}<small>${w.incomplete ? `${w.incomplete} incomplètes exclues` : ''}</small></td>
      <td class="r">${dur(w.holdMedian)}</td><td class="r">${w.earlyKnown ? `${w.early} / ${w.earlyKnown}` : na}</td><td class="r">${w.lastTrade ? `il y a ${ago(w.lastTrade)}` : na}</td></tr>`).join('')}</tbody></table>`
    : '<p class="muted d-empty">Aucun wallet classé pour l\'instant. Lancez « Chercher des candidats », puis « Évaluer les candidats ».</p>';
  $('#swCandCount').textContent = `· ${L.candidatesTotal}`;
  $('#swCand').innerHTML = L.candidates.length ? `<table class="d-tbl"><thead><tr><th>Wallet</th><th class="r">Tokens où il est acheteur précoce</th><th>État</th><th></th></tr></thead><tbody>${L.candidates.map((c) => `<tr><td class="mono">${esc(short(c.address, 6))}</td><td class="r">${c.hits}</td>
      <td>${c.skipped === 'bot' ? `<span class="muted">écarté : bot à haute fréquence (≈ ${c.txPerDay} transactions par jour)</span>` : c.evaluated ? (c.score != null ? `évalué · score ${c.score}` : '<span class="muted">évalué · données insuffisantes pour un score</span>') : '<span class="muted">non évalué</span>'}</td>
      <td class="r">${c.skipped ? '' : c.evaluated ? `<button class="link small" data-w="${esc(c.address)}">Voir</button>` : `<button class="link small" data-eval="${esc(c.address)}">Évaluer (10 à 100 crédits)</button>`}</td></tr>`).join('')}</tbody></table>` : '<p class="muted d-empty">Aucun candidat. Lancez « Chercher des candidats ».</p>';
}

function showDetail(d) {
  const el = $('#swDetail');
  if (!d.evaluated) { el.innerHTML = `<div class="sw-modal"><div class="sw-modal-in"><button class="x" data-close aria-label="Fermer">×</button><h3 class="mono">${esc(d.address)}</h3><p class="muted">Ce wallet n'a pas encore été évalué. ${esc(d.estimate)}</p><button class="btn primary sm" data-eval="${esc(d.address)}">Évaluer</button></div></div>`; return; }
  const s = d.stats, P = s.periods;
  const per = (v, n) => `<div><span>${n}</span><b>${v == null ? '<span class="na">non couvert</span>' : sol(v)}</b></div>`;
  el.innerHTML = `<div class="sw-modal"><div class="sw-modal-in"><button class="x" data-close aria-label="Fermer">×</button>
    <p class="kicker">Wallet</p><h3 class="mono">${esc(d.address)}</h3>
    <p class="muted small">${d.txCount} transactions lues sur 90 jours${d.truncated ? ' (partiel : les 1 000 plus récentes)' : ''} · mis à jour le ${new Date(d.at).toLocaleString('fr-FR')}${d.credits != null ? ` · ${d.credits} crédits Helius pour cette ${d.incremental ? 'mise à jour' : 'évaluation'}` : ''}</p>
    <div class="sw-top"><div class="sw-score ${d.score == null ? 'none' : cls(d.score)}"><b>${d.score == null ? '—' : d.score}</b><span>${d.score == null ? 'pas de score : moins de 5 positions clôturées' : `sur 100${d.scoreNote ? ` · ${esc(d.scoreNote)}` : ''}`}</span></div>
      <div class="sw-kpi"><div><span>Profit réalisé <i>vérifié</i></span><b>${sol(s.realized)}</b></div><div><span>Gain non réalisé <i>estimé</i></span><b>${sol(s.unrealized)}</b></div><div><span>Taux de réussite</span><b>${s.winRate == null ? na : `${(s.winRate * 100).toFixed(0)} %`}</b></div><div><span>ROI moyen / médian</span><b>${pct(s.roiAvg)} / ${pct(s.roiMedian)}</b></div>
      <div><span>Tokens achetés</span><b>${s.tokensBought}</b></div><div><span>Positions clôturées</span><b>${s.closed}</b></div><div><span>Détention moyenne</span><b>${dur(s.holdAvg)}</b></div><div><span>Achats très tôt</span><b>${s.earlyKnown ? `${s.early} / ${s.earlyKnown}` : na}</b></div></div></div>
    <div class="sw-per">${per(P.d7, '7 jours')}${per(P.d30, '30 jours')}${per(P.d90, '90 jours')}</div>
    ${d.flags.length ? `<ul class="flags">${d.flags.map((f) => `<li class="f-${f.key === 'bot' ? 'high' : 'mid'}">${esc(f.text)}</li>`).join('')}</ul>` : ''}
    ${s.incomplete ? `<p class="muted small">${s.incomplete} position${s.incomplete > 1 ? 's' : ''} incomplète${s.incomplete > 1 ? 's' : ''} (transfert, stablecoin, achat avant la période) : exclue${s.incomplete > 1 ? 's' : ''} des statistiques.</p>` : ''}
    <h4>Détail du score <span class="muted small">sur ${d.basis} points disponibles</span></h4>
    <ul class="parts">${d.parts.map((p) => `<li class="${p.points == null ? 'off' : ''}"><span>${esc(p.label)}</span><i><b style="width:${p.points == null ? 0 : (p.points / p.max) * 100}%"></b></i><em>${p.points == null ? 'indisponible' : `${p.points} / ${p.max}`}</em><small>${esc(p.detail || '')}</small></li>`).join('')}</ul>
    <h4>Positions <span class="muted small">les ${d.positions.length} plus importantes</span></h4>
    <div class="tbl-wrap"><table class="d-tbl"><thead><tr><th>Token</th><th>État</th><th class="r">Investi</th><th class="r">Récupéré</th><th class="r">Profit réalisé</th><th class="r">ROI</th><th class="r">Non réalisé</th><th class="r">Détention</th><th class="r">Entrée après création</th></tr></thead><tbody>${d.positions.map((p) => `<tr><td><a class="textlink small" href="/app?q=${encodeURIComponent(p.mint)}" title="${esc(p.mint)}">${esc((p.symbol || short(p.mint, 4)).slice(0, 14))}</a></td>
      <td>${p.state === 'closed' ? 'clôturée' : p.state === 'open' ? 'ouverte' : `<span class="muted" title="${esc(p.why || '')}">incomplète</span>`}</td><td class="r">${nf.format(p.spent)} SOL</td><td class="r">${nf.format(p.proceeds)} SOL</td>
      <td class="r">${p.realized == null ? na : sol(p.realized)}</td><td class="r">${p.state === 'closed' ? pct(p.roi) : ''}</td><td class="r">${p.unrealized == null ? '' : sol(p.unrealized)}</td><td class="r">${p.hold == null ? '' : dur(p.hold)}</td><td class="r">${p.entryDelay == null ? na : p.entryDelay < 0 ? 'avant le pool' : dur(p.entryDelay)}</td></tr>`).join('')}</tbody></table></div>
    <div class="det-act"><a class="btn secondary sm" href="/app?q=${encodeURIComponent(d.address)}">Enquête on-chain <span class="arr">→</span></a><button class="btn secondary sm" data-eval="${esc(d.address)}">Mettre à jour (nouvelles transactions seulement)</button><button class="btn secondary sm" data-fav="${esc(d.address)}">Suivre en direct</button><a class="textlink small" href="https://solscan.io/account/${encodeURIComponent(d.address)}" target="_blank" rel="noopener">Solscan</a></div>
  </div></div>`;
}

let busy = false;
async function run(label, fn) {
  if (busy) return; busy = true;
  document.querySelectorAll('.sw-actions button').forEach((b) => (b.disabled = true));
  log(`<i class="spin"></i> ${label}`);
  try { await fn(); } catch (e) { log(esc(e.message), 'err'); }
  busy = false; document.querySelectorAll('.sw-actions button').forEach((b) => (b.disabled = false));
  await load();
}
async function evalOne(a) {
  await run(`Lecture des transactions de ${esc(short(a))}…`, async () => {
    const d = await api('sweval', { address: a });
    log(`${esc(short(a))} évalué : ${d.newTx} transactions lues, ${d.stats.closed} positions clôturées, <b>${d.credits} crédits</b>.`, 'ok');
    showDetail(d);
  });
}
$('#bDiscover').addEventListener('click', () => run('Analyse des premiers acheteurs de 8 tokens…', async () => {
  const d = await api('swdiscover', { n: 8 });
  log(d.processed.length ? `${d.processed.length} tokens analysés (${d.processed.map((t) => `${esc(t.symbol || '?')} : ${t.error ? 'erreur' : `${t.earlyBuyers} acheteurs précoces`}`).join(', ')}) · <b>${d.credits} crédits</b> · ${d.remaining} tokens éligibles restants.` : `Aucun nouveau token éligible pour l'instant (${d.eligible} déjà analysés). Réessayez plus tard.`, 'ok');
}));
$('#bEval').addEventListener('click', () => run('Évaluation de 3 candidats…', async () => {
  const d = await api('sweval', { n: 3 });
  log(d.evaluated.length ? `${d.evaluated.map((w) => `${esc(short(w.address))} : ${w.skipped ? `bot écarté pour 1 crédit (≈ ${w.txPerDay} tx/jour)` : w.error ? esc(w.error) : w.score != null ? `score ${w.score}` : `pas de score (${w.closed} positions clôturées)`}`).join(' · ')} · <b>${d.credits} crédits</b> · ${d.remaining} candidats restants.` : 'Aucun candidat à évaluer : lancez d\'abord « Chercher des candidats ».', 'ok');
}));
$('#fOne').addEventListener('submit', (e) => { e.preventDefault(); const a = $('#oneAddr').value.trim(); if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) { log('Adresse de wallet invalide.', 'err'); return; } evalOne(a); });
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-close]') || e.target.classList.contains('sw-modal')) { $('#swDetail').innerHTML = ''; return; }
  const fv = e.target.closest('[data-fav]');
  if (fv) { try { await api('ltfav', { address: fv.dataset.fav, on: 1 }); fv.textContent = 'Ajouté — à activer dans Live'; fv.disabled = true; } catch (err) { log(esc(err.message), 'err'); } return; }
  const ev = e.target.closest('[data-eval]'); if (ev) { $('#swDetail').innerHTML = ''; evalOne(ev.dataset.eval); return; }
  const w = e.target.closest('[data-w]'); if (w) { try { showDetail(await api('swwallet', { address: w.dataset.w })); } catch (err) { log(esc(err.message), 'err'); } }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#swDetail').innerHTML = ''; if (e.key === 'Enter' && e.target.matches('tr.row')) e.target.click(); });
load();
