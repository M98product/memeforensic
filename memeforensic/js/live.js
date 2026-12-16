// Live Tracking: alerts written by the Helius webhook, read from /api/ltfeed every 10 s (0 Helius credit to read).
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (a, n = 5) => (a ? `${a.slice(0, n)}…${a.slice(-n)}` : '—');
const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });
const nfc = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 2 });
const log = (m, k = '') => { const l = $('#lLog'); l.className = `sw-log ${k}`; l.innerHTML = m; };
const admin = () => { try { return localStorage.getItem('mf:admin') || ''; } catch { return ''; } };

async function api(op, p = {}) {
  const r = await fetch(`/api/${op}?` + new URLSearchParams(p), { cache: 'no-store', headers: admin() ? { 'x-admin-token': admin() } : {} });
  const j = await r.json();
  if (!j.ok) {
    if (j.error.code === 'FORBIDDEN') { const t = prompt('Jeton administrateur (ADMIN_TOKEN) :'); if (t) { try { localStorage.setItem('mf:admin', t); } catch { /* ignore */ } return api(op, p); } }
    throw new Error(j.error.message);
  }
  return j.data;
}

let D = null, seen = null;
const tokenName = (a) => (a.token && (a.token.symbol || a.token.name) ? String(a.token.symbol || a.token.name).slice(0, 16) : short(a.mint, 4));
function alertRow(a) {
  const when = new Date(a.t * 1000).toLocaleTimeString('fr-FR');
  const k = { buy: ['Achat', 'buy'], sell: ['Vente', 'sell'], out: ['Envoi important', 'big'], in: ['Réception importante', 'big'] }[a.kind] || [a.kind, ''];
  const main = a.mint ? `<a class="textlink" href="/app?q=${encodeURIComponent(a.mint)}">${esc(tokenName(a))}</a>` : '';
  return `<li class="al ${k[1]}${a.group ? ' group' : ''}"><span class="t">${when}</span><span class="k">${k[0]}</span>
    <div><b>${esc(short(a.wallet))}</b> ${a.kind === 'buy' ? `a acheté ${main} pour <b>${nf.format(a.sol)} SOL</b>` : a.kind === 'sell' ? `a vendu ${main} pour <b>${nf.format(a.sol)} SOL</b>` : `${a.kind === 'out' ? 'a envoyé' : 'a reçu'} <b>${nf.format(a.sol)} SOL</b>`}
      ${a.qty ? `<small>${nfc.format(a.qty)} tokens · ${a.multi ? `montant total pour ${a.multi} tokens échangés dans la même transaction, prix par token inconnu` : `prix ${a.kind === 'buy' ? 'd\'entrée' : 'de vente'} ${a.price ? a.price.toExponential(3) : 'n/d'} SOL`}${a.source ? ` · ${esc(a.source)}` : ''}</small>` : ''}
      ${a.group ? `<em>${a.buyers} wallets surveillés ont acheté ce token dans l'heure</em>` : ''}</div>
    <a class="mono small" href="https://solscan.io/tx/${encodeURIComponent(a.sig)}" target="_blank" rel="noopener">${esc(short(a.sig, 4))}</a></li>`;
}

function render() {
  const d = D; if (!d) return;
  const last = d.lastEvent ? new Date(d.lastEvent).toLocaleTimeString('fr-FR') : 'aucune';
  $('#lMeta').innerHTML = `<span><b>${d.hook ? d.hook.watched : 0}</b> wallets surveillés</span><span><b>${d.eventsToday}</b> transactions reçues aujourd'hui</span><span>Dernière : <b>${last}</b></span>`;
  const total = d.favorites.length + d.smart.length;
  $('#lStatus').innerHTML = `<div class="ls ${d.active ? 'on' : 'off'}"><i></i><div><b>${d.active ? 'Surveillance active' : 'Surveillance inactive'}</b>
      <p class="muted small">${d.active ? `Webhook Helius actif depuis le ${new Date(d.hook.at).toLocaleString('fr-FR')}.` : total ? 'Des wallets sont prêts à être suivis : activez la surveillance.' : 'Ajoutez un wallet à suivre, ou évaluez des Smart Wallets (score 60 ou plus : suivis automatiquement).'} Coût : ${esc(d.costs.event)} ; ${esc(d.costs.sync)}.</p>
      ${d.noisy.length ? `<p class="warn small">${d.noisy.length} wallet(s) trop actif(s) mis en liste noire (${d.noisy.map((x) => esc(short(x))).join(', ')}) : synchronisez pour arrêter de payer leurs transactions.</p>` : ''}</div>
      <button class="btn ${d.pendingSync ? 'primary' : 'secondary'} sm" id="bSync" type="button" ${d.pendingSync ? '' : 'disabled'}>${d.pendingSync ? (d.active ? 'Appliquer les changements (100 crédits)' : total ? 'Activer la surveillance (100 crédits)' : 'Arrêter la surveillance') : 'À jour'}</button></div>`;
  const min = Number($('#fMin').value) || 0, grp = $('#fGroup').checked;
  const list = d.alerts.filter((a) => (a.sol || 0) >= min && (!grp || a.group));
  $('#lCount').textContent = `· ${list.length}${list.length !== d.alerts.length ? ` sur ${d.alerts.length}` : ''}`;
  $('#lFeed').innerHTML = list.length ? `<ul class="feed">${list.map(alertRow).join('')}</ul>` : `<p class="muted d-empty">${d.alerts.length ? 'Aucune alerte ne passe les filtres.' : d.active ? 'En attente : aucune transaction reçue pour l\'instant.' : 'Aucune alerte. La surveillance n\'est pas active.'}</p>`;
  const row = (a, tag, act) => `<li><span class="mono">${esc(short(a, 6))}</span>${tag ? `<span class="fl">${tag}</span>` : ''}${d.counts[a] ? `<span class="muted small">${d.counts[a]} tx aujourd'hui</span>` : ''}<span class="acts">${act}</span></li>`;
  $('#lWatched').innerHTML = total ? `<ul class="wl2">${d.favorites.map((a) => row(a, 'favori', `<button class="link small" data-unfav="${esc(a)}">Retirer</button> <button class="link small" data-black="${esc(a)}">Liste noire</button>`)).join('')}${d.smart.map((a) => row(a, 'Smart Wallet', `<button class="link small" data-black="${esc(a)}">Liste noire</button>`)).join('')}</ul>` : '<p class="muted small">Aucun wallet.</p>';
  $('#lBlack').innerHTML = d.blacklist.length ? `<ul class="wl2">${d.blacklist.map((a) => row(a, '', `<button class="link small" data-unblack="${esc(a)}">Retirer</button>`)).join('')}</ul>` : '<p class="muted small">Vide.</p>';
}

async function load(first) {
  try { D = await api('ltfeed'); } catch (e) { log(`Lecture impossible : ${esc(e.message)}`, 'err'); return; }
  const keys = new Set(D.alerts.map((a) => `${a.sig}:${a.wallet}:${a.mint || ''}`));
  if (seen && 'Notification' in window && Notification.permission === 'granted') {
    for (const a of D.alerts) if (!seen.has(`${a.sig}:${a.wallet}:${a.mint || ''}`) && (a.kind === 'buy' || a.group)) { try { new Notification(a.group ? `Achat groupé : ${tokenName(a)}` : `Achat : ${tokenName(a)}`, { body: `${short(a.wallet)} · ${nf.format(a.sol)} SOL`, icon: 'img/mark.svg' }); } catch { /* ignore */ } }
  }
  seen = keys;
  if (first) $('#fMin').value = D.cfg.minSol || 0;
  render();
}
const act = async (label, fn) => { log(`<i class="spin"></i> ${label}`); try { const m = await fn(); log(m || '', 'ok'); } catch (e) { log(esc(e.message), 'err'); } await load(); };
document.addEventListener('click', (e) => {
  const t = e.target;
  if (t.id === 'bSync') return act('Synchronisation avec Helius…', async () => { const r = await api('ltsync'); return `${esc(r.message)} ${r.credits ? `<b>${r.credits} crédits</b>.` : ''}`; });
  if (t.dataset.unfav) return act('Retrait…', async () => { await api('ltfav', { address: t.dataset.unfav, on: 0 }); return 'Retiré des favoris. Appliquez les changements pour arrêter de le suivre.'; });
  if (t.dataset.black) return act('Liste noire…', async () => { await api('ltblack', { address: t.dataset.black, on: 1 }); return 'Ajouté à la liste noire. Appliquez les changements.'; });
  if (t.dataset.unblack) return act('Retrait…', async () => { await api('ltblack', { address: t.dataset.unblack, on: 0 }); return 'Retiré de la liste noire.'; });
  if (t.id === 'bNotif') { if (!('Notification' in window)) return log('Notifications non disponibles dans ce navigateur.', 'err'); Notification.requestPermission().then((p) => log(p === 'granted' ? 'Notifications activées : vous serez prévenu des nouveaux achats tant que cette page est ouverte.' : 'Notifications refusées.', p === 'granted' ? 'ok' : 'err')); }
});
$('#fFav').addEventListener('submit', (e) => { e.preventDefault(); const a = $('#favAddr').value.trim(); if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) return log('Adresse invalide.', 'err'); act('Ajout…', async () => { await api('ltfav', { address: a, on: 1 }); $('#favAddr').value = ''; return 'Ajouté. Activez ou appliquez les changements pour commencer à le suivre.'; }); });
$('#fGroup').addEventListener('change', render);
$('#fMin').addEventListener('input', render);
$('#fMin').addEventListener('change', () => { api('ltcfg', { minSol: $('#fMin').value, bigSol: D ? D.cfg.bigSol : 10 }).catch(() => {}); });
load(true);
setInterval(() => { if (!document.hidden) load(); }, 10000);
