/* Atlas des territoires — fiche territoriale imprimable */
(async () => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('fr-FR');
  const n0 = (v) => (v == null ? '—' : nf.format(Math.round(v)));
  const pc = (v, d = 1) => (v == null ? '—' : v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }) + ' %');
  const eur = (v) => {
    if (v == null) return '—';
    const a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' Md€';
    if (a >= 1e6) return (v / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' M€';
    if (a >= 1e4) return (v / 1e3).toLocaleString('fr-FR', { maximumFractionDigits: 0 }) + ' k€';
    return nf.format(Math.round(v)) + ' €';
  };
  const fmtVal = (v, f) => (v == null ? '—' : f === 'eur' ? n0(v) + ' €' : f === 'nb' ? n0(v) : pc(v));
  const api = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(r.status); return r.json(); };
  const sur = (p) => p.catch(() => null);
  const NIVEAUX = { fr: 'Pays', reg: 'Région', dep: 'Département', circo: 'Circonscription législative', epci: 'Intercommunalité', com: 'Commune' };

  const P = new URLSearchParams(location.search);
  const level = NIVEAUX[P.get('level')] ? P.get('level') : 'fr';
  const code = P.get('code') || 'fr';
  const c = encodeURIComponent(code);
  const feuille = $('#feuille');
  const NOTE = P.get('mode') === 'note';  // note de déplacement : l'essentiel avant une visite

  let info, elections;
  try {
    [info, elections] = await Promise.all([api(`/api/territoire/${level}/${c}`), api(`/api/elections?level=${level}&code=${c}`)]);
  } catch (e) { feuille.innerHTML = '<div class="attente">Territoire introuvable.</div>'; return; }
  document.title = `Fiche — ${info.nom}`;

  // Scrutins présentés : le dernier 1er tour de chaque grand type
  const dernier = (type) => elections.find((e) => e.type === type && e.tour === 1);
  const choix = ['pres', 'legi', 'euro', 'muni'].map(dernier).filter(Boolean);
  const eCarte = elections.find((e) => e.id === P.get('election')) || dernier('legi') || elections[0];

  const [elus, insee, anct, hist, fin, carte, geo, ...res] = await Promise.all([
    sur(api(`/api/elus/${level}/${c}`)), sur(api(`/api/insee/${level}/${c}`)), sur(api(`/api/anct/${level}/${c}`)),
    sur(api(`/api/elections/historique?level=${level}&code=${c}`)), sur(api(`/api/finances/${level}/${c}`)),
    eCarte ? sur(api(`/api/elections/carte?election=${eCarte.id}&level=${level}&code=${c}`)) : null,
    sur(api(`/api/geo/${level}/${c}`)),
    ...choix.map((e) => sur(api(`/api/elections/resultats?election=${e.id}&level=${level}&code=${c}`))),
  ]);

  const syn = await sur(api(`/api/plus/synthese/${level}/${c}`));
  const [aides, services] = NOTE ? await Promise.all([sur(api(`/api/plus/aides/${level}/${c}`)), sur(api(`/api/plus/services/${level}/${c}`))]) : [null, null];
  const fmtS = (v, f) => (v == null ? '—' : f === 'eur' ? n0(v) + ' €' : f === 'nb' ? n0(v) : f === 'pct' ? pc(v)
    : v.toLocaleString('fr-FR', { minimumFractionDigits: f === 'dec2' ? 2 : 1, maximumFractionDigits: f === 'dec2' ? 2 : 1 }));
  // Indicateurs qui s'écartent le plus de la moyenne nationale (même règle que dans l'application)
  const saillants = () => {
    const cand = [];
    if (insee && !insee.vide) insee.cles.forEach((k) => cand.push({ nom: k.nom, v: k.valeur, f: k.france, fmt: (x) => fmtVal(x, k.format), pct: k.format !== 'eur' && k.format !== 'nb' }));
    if (syn) syn.indicateurs.filter((k) => k.cle !== 'hlm').forEach((k) => cand.push({ nom: k.nom, v: k.valeur, f: k.france, fmt: (x) => fmtS(x, k.format), pct: k.format === 'pct' }));
    return cand.filter((x) => x.v != null && x.f != null && x.f > 0 && x.v >= 0).map((x) => {
      const ratio = x.v / x.f, pts = x.v - x.f, l = Math.abs(Math.log(Math.max(ratio, 0.05)));
      const ecart = x.pct ? `${pts >= 0 ? '+' : '−'}${Math.abs(pts).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} pt`
        : ratio >= 1.5 ? `× ${ratio.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}` : `${ratio >= 1 ? '+' : '−'}${Math.abs(100 * (ratio - 1)).toFixed(0)} %`;
      return { nom: x.nom, valeur: x.fmt(x.v), france: x.fmt(x.f), ecart, score: x.pct ? Math.min(l, Math.abs(pts) / 8) : l, haut: ratio >= 1 };
    }).filter((x) => x.score >= 0.22).sort((a, b) => b.score - a.score).slice(0, 8);
  };
  // ------------------------------------------------------------------ rendu
  const pop = info.population ?? info.population_approx;
  const kpis = [];
  if (pop != null) kpis.push([n0(pop), 'habitants']);
  if (info.surface) kpis.push([n0(info.surface) + ' km²', 'superficie']);
  if (info.population && info.surface) kpis.push([n0(info.population / info.surface), 'hab./km²']);
  if (info.nb_communes) kpis.push([n0(info.nb_communes), 'communes']);
  if (info.nb_epci) kpis.push([n0(info.nb_epci), 'intercommunalités']);
  if (info.nb_circos) kpis.push([n0(info.nb_circos), 'circonscriptions']);
  if (info.nb_bv) kpis.push([n0(info.nb_bv), 'bureaux de vote']);
  if (insee && insee.evolution) kpis.push([(insee.evolution.taux >= 0 ? '+' : '−') + pc(Math.abs(insee.evolution.taux), 2), `population par an, ${insee.evolution.de}-${insee.evolution.a}`]);
  if (info.epci_nom) kpis.push([esc(info.epci_nom), 'intercommunalité']);

  const carteElu = (e, titre) => {
    const detail = [e.fonction || titre, e.canton && `canton de ${e.canton}`, e.circo_nom && e.circo_nom.split(' — ')[0], e.departement, e.region].filter(Boolean).join(' · ');
    return `<div class="elu"><div><b>${esc(`${e.prenom || ''} ${e.nom || ''}`.trim())}</b>${e.nuance ? `<span class="tag" style="background:${e.couleur}">${esc(e.nuance)}</span>` : ''}<small>${esc(detail)}</small></div>
      <div class="cote">${e.debut ? 'depuis ' + esc((e.debut_fonction || e.debut).slice(0, 4)) : ''}</div></div>`;
  };
  const groupesCles = elus ? elus.groupes.filter((g) => g.elus.length <= 4).slice(0, 7) : [];

  const scrutin = (r) => {
    if (!r || r.vide) return '';
    const g = r.general, top = Math.max(...r.candidats.map((x) => x.pct_exprimes || 0), 1);
    return `<div class="scrutin"><h3>${esc(r.nom)}</h3>
      <div class="sous">${n0(g.inscrits)} inscrits · participation ${pc(100 * g.votants / g.inscrits)}${r.mode === 'nuance' ? ' · par nuance' : ''}</div>
      <table>${r.candidats.slice(0, 6).map((x) => `<tr><td><span class="p" style="background:${x.couleur}"></span>${esc(x.nom.length > 44 ? x.nom.slice(0, 43) + '…' : x.nom)}
        <div class="b"><i style="width:${(100 * (x.pct_exprimes || 0) / top).toFixed(1)}%;background:${x.couleur}"></i></div></td>
        <td class="num"><b>${pc(x.pct_exprimes)}</b></td><td class="num" style="color:var(--doux)">${n0(x.voix)}</td></tr>`).join('')}</table></div>`;
  };

  let h = `<header class="tete"><div><div class="niveau">${NIVEAUX[level]}${['com', 'dep'].includes(level) ? ' · ' + esc(code) : ''}</div>
      <h1>${esc(info.nom)}</h1><div class="fil">${(info.parents || []).filter((p) => p.level !== 'fr').map((p) => esc(p.nom)).join(' › ')}</div></div>
    <div class="date">${NOTE ? 'Note de déplacement' : 'Fiche territoriale'}<br>éditée le ${new Date().toLocaleDateString('fr-FR')}</div></header>
    <div class="kpis">${kpis.slice(0, 6).map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join('')}</div>
    <div class="deux">
      <section><h2>Carte du territoire</h2><div id="carte"></div>
        <div class="legende">Limites des ${geo && geo.enfant === 'bv' ? 'bureaux de vote' : geo && geo.enfant === 'dep' ? 'départements' : 'communes'} et villes principales.</div></section>
      <section><h2>Qui représente ce territoire</h2>${groupesCles.map((g) => g.elus.map((e) => carteElu(e, g.titre)).join('')).join('') || '<div style="color:var(--doux)">Voir le détail dans l\'application.</div>'}</section>
    </div>`;

  if (!NOTE && insee && !insee.vide && insee.cles.length) {
    const moitie = Math.ceil(insee.cles.length / 2);
    const tab = (l) => `<table><tr><th></th><th class="num">${esc(info.nom.length > 18 ? 'Territoire' : info.nom)}</th>${level !== 'fr' ? '<th class="num">France</th><th class="num">Écart</th>' : ''}</tr>
      ${l.map((k) => { const e = k.france != null ? k.valeur - k.france : null;
        return `<tr><td>${esc(k.nom)}</td><td class="num"><b>${fmtVal(k.valeur, k.format)}</b></td>${level !== 'fr' ? `<td class="num">${fmtVal(k.france, k.format)}</td>
          <td class="num ${e == null ? '' : e >= 0 ? 'plus' : 'moins'}">${e == null ? '—' : (e >= 0 ? '+' : '−') + (k.format === 'eur' ? n0(Math.abs(e)) + ' €' : Math.abs(e).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' pt')}</td>` : ''}</tr>`; }).join('')}</table>`;
    h += `<section><h2>Population, emploi, logement, niveau de vie (INSEE 2023)</h2><div class="deux">${tab(insee.cles.slice(0, moitie))}${tab(insee.cles.slice(moitie))}</div></section>`;
  }

  if (!NOTE && syn && syn.indicateurs.length) {
    const groupes = [...new Set(syn.indicateurs.map((k) => k.groupe))];
    const tab = (gs) => `<table>${gs.map((g) => `<tr><th>${esc(g)}</th><th class="num">${esc(info.nom.length > 18 ? 'Territoire' : info.nom)}</th>${level !== 'fr' ? '<th class="num">France</th>' : ''}</tr>
      ${syn.indicateurs.filter((k) => k.groupe === g).map((k) => `<tr><td>${esc(k.nom)}</td><td class="num"><b>${fmtS(k.valeur, k.format)}</b></td>${level !== 'fr' ? `<td class="num">${fmtS(k.france, k.format)}</td>` : ''}</tr>`).join('')}`).join('')}</table>`;
    h += `<section data-opt="services"><h2>Services, sécurité, aides de l'État, économie</h2><div class="deux">${tab(groupes.slice(0, 1))}${tab(groupes.slice(1))}</div></section>`;
  }

  if (NOTE) {
    const court = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');
    const sa = level === 'fr' ? [] : saillants();
    if (sa.length) h += `<section><h2>À retenir — ce qui distingue ce territoire de la moyenne nationale</h2><table>
      ${sa.map((s) => `<tr><td><span class="${s.haut ? 'moins' : 'plus'}" style="color:${s.haut ? '#b45309' : '#0e7490'}">${s.haut ? '▲' : '▼'}</span> ${esc(s.nom)}</td><td class="num"><b>${s.valeur}</b></td><td class="num" style="color:var(--doux)">France ${s.france}</td><td class="num">${s.ecart}</td></tr>`).join('')}</table></section>`;
    if (aides && (aides.dotations.n || aides.fonds_vert.n)) {
      const d = aides.dotations, f = aides.fonds_vert;
      const lignes = [...d.projets.slice(0, 6).map((x) => [x.annee, x.dispositif, x.intitule, x.nom, x.subvention]), ...f.projets.slice(0, 3).map((x) => [x.annee, 'Fonds vert', x.intitule, x.nom, x.montant])];
      h += `<section><h2>Ce que l'État a financé récemment</h2>
        <div class="sous" style="color:var(--doux);margin-bottom:3px">${d.n ? `Dotations d'investissement : <b>${eur(d.total)}</b> pour ${n0(d.n)} projets` : ''}${d.n && f.n ? ' · ' : ''}${f.n ? `Fonds vert : <b>${eur(f.total)}</b> pour ${n0(f.n)} projets` : ''}</div>
        <table>${lignes.map(([a, disp, titre, qui, m]) => `<tr><td style="white-space:nowrap;color:var(--doux)">${a} · ${esc(disp)}</td><td>${esc(court(titre || qui || '—', 95))}${level !== 'com' && qui ? ` <span style="color:var(--doux)">— ${esc(court(qui, 30))}</span>` : ''}</td><td class="num"><b>${eur(m)}</b></td></tr>`).join('')}</table></section>`;
    }
    if (services) {
      const s = services, l = [];
      const noms = (a, n) => a.slice(0, n).map((x) => esc(x.nom)).join(', ') + (a.length > n ? '…' : '');
      if (s.france_services.n) l.push(['France services', `<b>${n0(s.france_services.n)}</b>${s.france_services.liste.length ? ' — ' + noms(s.france_services.liste, 3) : ''}`]);
      if (s.qpv_n) l.push(['Quartiers prioritaires', `<b>${n0(s.qpv_n)}</b>${s.qpv.length ? ' — ' + noms(s.qpv, 5) : ''}`]);
      if (s.education && s.education.etabs.length) l.push(['Établissements scolaires', s.education.etabs.map((e) => `<b>${n0(e.n)}</b> ${{ Ecole: 'écoles', 'Collège': 'collèges', 'Lycée': 'lycées' }[e.type]}${e.rep ? ` (${e.rep} en éducation prioritaire)` : ''}`).join(', ')]);
      if (s.gares.n) l.push(['Gares', `<b>${n0(s.gares.n)}</b> — ${s.gares.liste.slice(0, 3).map((g) => `${esc(g.nom)}${g.voyageurs ? ` (${n0(g.voyageurs)} voyageurs par an)` : ''}`).join(', ')}`]);
      const mg = s.sante.find((x) => x.cle === 'mg');
      if (mg) l.push(['Accès aux soins', `<b>${mg.valeur.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}</b> consultations de généraliste accessibles par habitant et par an (France ${mg.france.toLocaleString('fr-FR', { maximumFractionDigits: 1 })})`]);
      if (s.fibre) l.push(['Fibre', `<b>${pc(s.fibre.pct)}</b> des locaux raccordables`]);
      if (l.length) h += `<section><h2>Sur place</h2><table>${l.map(([k, v]) => `<tr><td style="white-space:nowrap;color:var(--doux);width:38mm">${k}</td><td>${v}</td></tr>`).join('')}</table></section>`;
    }
  }

  const valides = res.filter((r) => r && !r.vide).slice(0, NOTE ? 2 : 9);
  if (valides.length) h += `<section><h2>Derniers scrutins — premiers tours</h2><div class="deux" style="row-gap:10px">${valides.map(scrutin).join('')}</div></section>`;
  if (!NOTE && hist && hist.scrutins.length > 3) h += `<section><h2>Trajectoire électorale depuis 1999 (présidentielle, législatives, européennes — 1ers tours)</h2><div style="height:48mm"><canvas id="g-hist"></canvas></div></section>`;

  if (!NOTE && insee && !insee.vide && insee.blocs.length) {
    const garde = ['ages', 'csp', 'diplomes', 'emplois', 'statut', 'mobilite'];
    h += `<section data-opt="detail"><h2>Structure détaillée (INSEE 2023${level !== 'fr' ? ', France entre parenthèses' : ''})</h2><div class="rep">${insee.blocs.filter((b) => garde.includes(b.cle)).map((b) => `<div><h3>${esc(b.titre)}</h3>
      ${b.items.map((i) => `<div class="l"><span>${esc(i.nom)}</span><span class="num"><b>${pc(i.pct)}</b>${i.france != null ? ` <span style="color:var(--doux)">(${pc(i.france)})</span>` : ''}</span></div>`).join('')}</div>`).join('')}</div></section>`;
  }

  if (!NOTE && fin && fin.annees && fin.annees.length) {
    const ans = fin.annees.slice(-5);
    const lignes = ['Recettes de fonctionnement', 'Dépenses de fonctionnement', 'Epargne brute', "Dépenses d'investissement", 'Encours de dette'];
    const der = ans[ans.length - 1];
    h += `<section data-opt="finances"><h2>Finances locales (OFGL, budgets consolidés)</h2><table><tr><th></th>${ans.map((a) => `<th class="num">${a}</th>`).join('')}<th class="num">€/hab. ${der}</th></tr>
      ${lignes.map((l) => `<tr><td>${esc(l.replace('Epargne', 'Épargne'))}</td>${ans.map((a) => `<td class="num">${fin.series[l] && fin.series[l][a] ? eur(fin.series[l][a].montant) : '—'}</td>`).join('')}
        <td class="num">${fin.series[l] && fin.series[l][der] ? n0(fin.series[l][der].hab) : '—'}</td></tr>`).join('')}</table></section>`;
  }

  if (anct && anct.programmes.length) {
    h += `<section><h2>Programmes de l'ANCT (fichier ${esc(anct.millesime || '')})</h2><div class="progs">${anct.programmes.map((p) => `<span>${esc(p.nom)}${level === 'com' ? '' : ` : <b>${n0(p.n)}</b>`}</span>`).join('')}</div></section>`;
  }

  h += `<footer>Sources : ministère de l'Intérieur (résultats électoraux et Répertoire national des élus, data.gouv.fr) ; INSEE (recensement de la population, Filosofi, état civil) ;
    OFGL ; ANCT ; DREES (accès aux soins) ; ministère de l'Intérieur, SSMSI (délinquance enregistrée) ; Géorisques (GASPAR) ; DGCL (dotations) ; ministère de la Transition écologique (Fonds vert) ; IGN (fond de carte). Les étiquettes politiques des députés sont déduites des législatives 2024 ; le regroupement en blocs politiques est indicatif.
    ${info.population_approx != null ? 'Circonscription : données INSEE obtenues par addition des communes rattachées.' : ''} Atlas des territoires — outil local.</footer>`;
  feuille.innerHTML = h;
  document.querySelectorAll('.barre label').forEach((l) => { l.style.display = NOTE ? 'none' : ''; });
  const bascule = $('#bascule');
  if (bascule) { const q2 = new URLSearchParams(P); if (NOTE) q2.delete('mode'); else q2.set('mode', 'note'); bascule.href = '/fiche?' + q2; bascule.textContent = NOTE ? 'Voir la fiche complète' : 'Voir la note de déplacement'; }
  if (NOTE) document.title = `Note — ${info.nom}`;

  // ------------------------------------------------------------------ options
  const opt = (id, cle) => { const el = $(id); const maj = () => document.querySelectorAll(`[data-opt="${cle}"]`).forEach((s) => { s.style.display = el.checked ? '' : 'none'; }); el.addEventListener('change', maj); maj(); };
  opt('#opt-detail', 'detail'); opt('#opt-finances', 'finances'); opt('#opt-services', 'services');
  $('#imprimer').addEventListener('click', () => window.print());

  // ------------------------------------------------------------------ graphique
  if ($('#g-hist')) {
    Chart.defaults.font.size = 9; Chart.defaults.color = '#5b6474';
    const ABR = { pres: 'Prés.', legi: 'Lég.', euro: 'Eur.' };
    const sc = hist.scrutins.filter((s) => s.tour === 1 && ABR[s.type]);
    const blocs = ['Gauche', 'Centre', 'Droite', 'Extrême droite'];
    new Chart($('#g-hist'), { type: 'line',
      data: { labels: sc.map((s) => `${ABR[s.type]} ${String(s.annee).slice(2)}`), datasets: [
        ...blocs.map((b) => ({ label: b, data: sc.map((s) => (s.blocs ? (s.blocs[b] ?? 0) : null)), borderColor: hist.couleurs[b], backgroundColor: hist.couleurs[b], borderWidth: 1.8, pointRadius: 1.8, tension: 0.25 })),
        { label: 'Abstention (% inscrits)', data: sc.map((s) => s.abstention), borderColor: '#9aa3ad', backgroundColor: '#9aa3ad', borderDash: [4, 3], borderWidth: 1.5, pointRadius: 0, tension: 0.25 }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { position: 'right', labels: { boxWidth: 8, boxHeight: 8 } } },
        scales: { y: { beginAtZero: true, ticks: { callback: (v) => v + ' %' } } } } });
  }

  // ------------------------------------------------------------------ carte
  try {
    const proto = new pmtiles.Protocol();
    maplibregl.addProtocol('pmtiles', proto.tile);
    const etendue = (features) => {
      let b = [180, 90, -180, -90];
      const parcours = (x) => { if (typeof x[0] === 'number') b = [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[0]), Math.max(b[3], x[1])]; else x.forEach(parcours); };
      features.forEach((f) => f.geometry && parcours(f.geometry.coordinates));
      return b[0] > b[2] ? null : [[b[0], b[1]], [b[2], b[3]]];
    };
    const parBureau = geo && geo.enfant === 'bv';
    const cadre = level === 'fr' ? [[-5.4, 41.2], [9.8, 51.3]] : geo && etendue(geo.contour && geo.contour.length ? geo.contour : geo.features);
    const FOND = {
    version: 8,
    glyphs: 'https://data.geopf.fr/annexes/ressources/vectorTiles/fonts/{fontstack}/{range}.pbf',
    sources: { ign: { type: 'raster', tileSize: 256, maxzoom: 18, attribution: '© IGN',
      tiles: ['https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'] } },
    layers: [{ id: 'fond', type: 'background', paint: { 'background-color': '#eef0f4' } },
      { id: 'ign', type: 'raster', source: 'ign', paint: { 'raster-saturation': -0.85, 'raster-opacity': 0.85, 'raster-fade-duration': 0 } }],
    };
    const map = new maplibregl.Map({ container: 'carte', style: FOND,
      bounds: cadre || [[-5.4, 41.2], [9.8, 51.3]], fitBoundsOptions: { padding: 14 }, interactive: false, preserveDrawingBuffer: true, attributionControl: { compact: true } });
    window._carte = map;
    map.on('error', (e) => console.warn('carte', e && e.error && e.error.message));
    let fait = false;
    const couches = () => {
      if (!geo || fait) return;
      fait = true;
      const avant = undefined;
      const vals = (carte && carte.valeurs) || {};
      if (parBureau) {
        map.addSource('bv', { type: 'vector', url: 'pmtiles://https://data-pipeline-open.s3.sbg.io.cloud.ovh.net/reu/reu-france-entiere-2022-06-01-v2.pmtiles' });
        const paires = Object.entries(vals).flatMap(([k, v]) => [k, v.c]);
        const filtre = ['==', ['slice', ['get', 'codeBureauVote'], 0, 5], code];
        map.addLayer({ id: 'bv', type: 'fill', source: 'bv', 'source-layer': 'repertoire-unique-electoral-polygons', filter: filtre,
          paint: { 'fill-color': '#8fa0e0', 'fill-opacity': 0.16 } }, avant);
        map.addLayer({ id: 'bv-l', type: 'line', source: 'bv', 'source-layer': 'repertoire-unique-electoral-polygons', filter: filtre, paint: { 'line-color': '#161a26', 'line-width': 0.6, 'line-opacity': 0.5 } });
      } else {
        geo.features.forEach((f) => { f.properties._c = '#8fa0e0'; });
        map.addSource('enfants', { type: 'geojson', data: { type: 'FeatureCollection', features: geo.features } });
        map.addLayer({ id: 'enfants', type: 'fill', source: 'enfants', paint: { 'fill-color': ['get', '_c'], 'fill-opacity': 0.16 } }, avant);
        map.addLayer({ id: 'enfants-l', type: 'line', source: 'enfants', paint: { 'line-color': '#34407a', 'line-width': 0.5, 'line-opacity': 0.6 } }, avant);
      }
      map.addSource('contour', { type: 'geojson', data: { type: 'FeatureCollection', features: geo.contour || [] } });
      map.addLayer({ id: 'contour', type: 'line', source: 'contour', paint: { 'line-color': '#161a26', 'line-width': 1.6 } });
      if (level !== 'com') {
        fetch(`/api/reperes/${level}/${c}`).then((r) => r.json()).then((l) => {
          map.addSource('villes', { type: 'geojson', data: { type: 'FeatureCollection', features: l.slice(0, 12).map((v) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [v.lon, v.lat] }, properties: { nom: v.nom, rang: v.rang } })) } });
          map.addLayer({ id: 'villes-pt', type: 'circle', source: 'villes', paint: { 'circle-radius': 3, 'circle-color': '#fff', 'circle-stroke-color': '#161a26', 'circle-stroke-width': 1.4 } });
          map.addLayer({ id: 'villes-nom', type: 'symbol', source: 'villes', layout: { 'text-field': ['get', 'nom'], 'text-font': ['Source Sans Pro Semibold'], 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 0.45], 'symbol-sort-key': ['get', 'rang'] },
            paint: { 'text-color': '#161a26', 'text-halo-color': '#fff', 'text-halo-width': 1.6 } });
        }).catch(() => {});
      }
    };
    if (map.isStyleLoaded()) couches(); else { map.once('style.load', couches); map.once('load', couches); }
    window.addEventListener('beforeprint', () => map.resize());
  } catch (e) { $('#carte').innerHTML = '<div class="attente" style="padding:20px;font-size:11px">Carte indisponible.</div>'; }
})();
