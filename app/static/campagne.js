/* Atlas des territoires — mode campagne : analyses par bureau de vote, sur données publiques agrégées */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('fr-FR');
  const n0 = (v) => (v == null || Number.isNaN(v) ? '—' : nf.format(Math.round(v)));
  const pc = (v, d = 1) => (v == null || Number.isNaN(v) ? '—' : v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }) + ' %');
  const pts = (v) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} pt${Math.abs(v) >= 2 ? 's' : ''}`);
  async function api(url) {
    const r = await fetch(url);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erreur || d.message || `Erreur ${r.status}`);
    return d;
  }
  const bloc = (titre, html, extra = '') => `<div class="bloc"><h3><span>${titre}</span>${extra}</h3>${html}</div>`;
  const NIVEAUX = { com: 'Commune', circo: 'Circonscription', epci: 'Intercommunalité', dep: 'Département' };
  const ONGLETS = { situation: 'Situation', priorites: 'Priorités', objectif: 'Objectif', typologie: 'Typologie', profil: 'Profil', reports: '2nd tour', terrain: 'Terrain' };
  // Profil social des bureaux : [clé, libellé, format, phrase « là où… »]
  const PROFIL = [['revenu', 'Niveau de vie médian', 'eur', 'le niveau de vie est élevé'], ['pauvrete', 'Taux de pauvreté', 'pct', 'la pauvreté est forte'],
    ['hlm', 'Locataires HLM', 'pct', 'le logement social est important'], ['proprio', 'Propriétaires', 'pct', 'les propriétaires sont nombreux'],
    ['chomage', 'Chômage', 'pct', 'le chômage est élevé'], ['cadres', 'Cadres parmi les actifs', 'pct', 'les cadres sont nombreux'],
    ['populaires', 'Ouvriers et employés parmi les actifs', 'pct', 'les ouvriers et employés sont nombreux'],
    ['p65', '65 ans et plus', 'pct', 'la population est âgée'], ['jeunes', 'Moins de 30 ans', 'pct', 'la population est jeune'], ['immigres', 'Immigrés', 'pct', 'les immigrés sont nombreux']];
  const fmtP = (v, f) => (v == null ? '—' : f === 'eur' ? nf.format(Math.round(v / 10) * 10) + ' €' : pc(v));
  const TYPES = { Bastion: '#3fa34d', 'Disputé': '#f0a81c', Volatil: '#7048e8', 'Défavorable': '#9aa3ad', 'Terre de mission': '#e0566f' };
  const memo = (k, d) => { try { return JSON.parse(localStorage.getItem('atlas.campagne.' + k)) ?? d; } catch (e) { return d; } };
  const noter = (k, v) => localStorage.setItem('atlas.campagne.' + k, JSON.stringify(v));

  const C = { level: null, code: null, info: null, ctx: null, data: null, camp: memo('camp', 'Gauche'), cible: memo('cible', 'legi'),
    taux: memo('taux', 7), tab: 'situation', jeton: 0, sel: null, tours: {}, scrutin: null, adversaire: null, hyp: null, lieux: null };

  // ------------------------------------------------------------------ carte
  maplibregl.addProtocol('pmtiles', new pmtiles.Protocol().tile);
  const VIDE = { type: 'FeatureCollection', features: [] };
  const map = new maplibregl.Map({ container: 'map', bounds: [[-5.4, 41.2], [9.8, 51.3]], attributionControl: { compact: true }, style: {
    version: 8, glyphs: 'https://data.geopf.fr/annexes/ressources/vectorTiles/fonts/{fontstack}/{range}.pbf',
    sources: { ign: { type: 'raster', tileSize: 256, maxzoom: 18, attribution: '© IGN',
      tiles: ['https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'] } },
    layers: [{ id: 'fond', type: 'background', paint: { 'background-color': '#eef0f4' } },
      { id: 'ign', type: 'raster', source: 'ign', paint: { 'raster-saturation': -0.85, 'raster-opacity': 0.8 } }] } });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  const AUCUN = ['==', '1', '0'];
  const pret = new Promise((res) => map.on('style.load', () => {
    map.addSource('bv', { type: 'vector', url: 'pmtiles://https://data-pipeline-open.s3.sbg.io.cloud.ovh.net/reu/reu-france-entiere-2022-06-01-v2.pmtiles' });
    const sl = 'repertoire-unique-electoral-polygons';
    map.addLayer({ id: 'bv-fill', type: 'fill', source: 'bv', 'source-layer': sl, filter: AUCUN, paint: { 'fill-color': '#8fa0e0', 'fill-opacity': 0.72 } });
    map.addLayer({ id: 'bv-line', type: 'line', source: 'bv', 'source-layer': sl, filter: AUCUN, paint: { 'line-color': '#fff', 'line-width': 0.7 } });
    map.addLayer({ id: 'bv-sel', type: 'line', source: 'bv', 'source-layer': sl, filter: AUCUN, paint: { 'line-color': '#161a26', 'line-width': 3 } });
    map.addSource('contour', { type: 'geojson', data: VIDE });
    map.addLayer({ id: 'contour', type: 'line', source: 'contour', paint: { 'line-color': '#161a26', 'line-width': 1.6 } });
    map.addSource('lieux', { type: 'geojson', data: VIDE });
    map.addLayer({ id: 'lieux', type: 'circle', source: 'lieux', paint: { 'circle-radius': 6, 'circle-color': '#161a26', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.6 } });
    const bulle = $('#bulle');
    map.on('mousemove', 'bv-fill', (e) => {
      const b = C.parBv && C.parBv[e.features[0].properties.codeBureauVote]; if (!b) return;
      map.getCanvas().style.cursor = 'pointer';
      bulle.innerHTML = `<b>${esc(nomBv(b))}</b><small>${n0(b.inscrits)} inscrits · ${esc(C.camp)} ${pc(b.force)}<br>${C.infoCarte ? esc(C.infoCarte(b)) : ''}</small>`;
      bulle.style.left = e.point.x + 'px'; bulle.style.top = e.point.y + 'px'; bulle.hidden = false;
    });
    map.on('mouseleave', 'bv-fill', () => { bulle.hidden = true; map.getCanvas().style.cursor = ''; });
    map.on('click', 'bv-fill', (e) => { if (map.queryRenderedFeatures(e.point, { layers: ['lieux'] }).length) return; choisir(e.features[0].properties.codeBureauVote); });
    map.on('click', 'lieux', (e) => { const p = e.features[0].properties; new maplibregl.Popup({ offset: 10 }).setLngLat(e.features[0].geometry.coordinates).setHTML(`<b>${esc(p.nom)}</b><br><small>${esc(p.detail)}</small>`).addTo(map); });
    res();
  }));
  const melange = (hex, t) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return '#' + c.map((x) => Math.round(247 + (x - 247) * t).toString(16).padStart(2, '0')).join(''); };
  function etendue(features) {
    let b = [180, 90, -180, -90];
    const tour = (x) => { if (typeof x[0] === 'number') b = [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[0]), Math.max(b[3], x[1])]; else x.forEach(tour); };
    features.forEach((f) => f.geometry && tour(f.geometry.coordinates));
    return b[0] > b[2] ? null : [[b[0], b[1]], [b[2], b[3]]];
  }
  // Colore les bureaux : valeurs {bv: nombre} en dégradé, ou {bv: couleur} en catégories
  async function colorer(valeurs, opts = {}) {
    await pret;
    const el = $('#legende');
    const cles = Object.keys(valeurs).filter((k) => valeurs[k] != null);
    if (!cles.length) { map.setPaintProperty('bv-fill', 'fill-color', '#c9ced8'); el.hidden = true; return; }
    let paires;
    if (opts.categories) {
      paires = cles.flatMap((k) => [k, valeurs[k]]);
      el.innerHTML = `<h4>${esc(opts.titre)}</h4>` + Object.entries(opts.categories).map(([nom, c]) => `<div class="ligne"><i class="pastille" style="background:${c}"></i>${esc(nom)}<span class="n">${opts.comptes ? opts.comptes[nom] || 0 : ''}</span></div>`).join('');
    } else {
      const tri = cles.map((k) => valeurs[k]).sort((a, b) => a - b);
      const qt = (p) => tri[Math.min(tri.length - 1, Math.floor(p * (tri.length - 1)))];
      let min = qt(0.03), max = qt(0.97); if (max === min) max = min + 1;
      const base = opts.couleur || '#c2410c';
      paires = cles.flatMap((k) => [k, melange(base, 0.12 + 0.88 * Math.max(0, Math.min(1, (valeurs[k] - min) / (max - min))))]);
      el.innerHTML = `<h4>${esc(opts.titre)}</h4><div class="degrade" style="background:linear-gradient(90deg, ${melange(base, 0.12)}, ${base})"></div>
        <div class="bornes"><span>${opts.fmt(min)}</span><span>${opts.fmt(max)}</span></div>${opts.note ? `<div class="note">${esc(opts.note)}</div>` : ''}`;
    }
    map.setPaintProperty('bv-fill', 'fill-color', ['match', ['get', 'codeBureauVote'], ...paires, '#dfe2ea']);
    el.hidden = false;
  }

  // ------------------------------------------------------------ recherche
  const champ = $('#q'), sugg = $('#suggestions');
  let props = [], tempo;
  champ.addEventListener('input', () => {
    clearTimeout(tempo);
    if (champ.value.trim().length < 2) { sugg.hidden = true; return; }
    tempo = setTimeout(async () => {
      props = (await api('/api/recherche?circos=1&q=' + encodeURIComponent(champ.value.trim())).catch(() => []));
      const com = (await api('/api/recherche?q=' + encodeURIComponent(champ.value.trim())).catch(() => [])).filter((r) => r.level === 'com').slice(0, 6);
      props = [...com, ...props].filter((r) => NIVEAUX[r.level]);
      sugg.innerHTML = props.map((r, i) => `<li data-i="${i}"><span>${esc(r.nom)}</span><small>${esc(r.detail)}</small></li>`).join('') || '<li class="muted">Aucun territoire trouvé</li>';
      sugg.hidden = false;
    }, 150);
  });
  sugg.addEventListener('mousedown', (e) => { const li = e.target.closest('li[data-i]'); if (li) { const r = props[+li.dataset.i]; champ.value = ''; sugg.hidden = true; location.hash = `#/${r.level}/${encodeURIComponent(r.code)}`; } });
  champ.addEventListener('blur', () => setTimeout(() => { sugg.hidden = true; }, 150));
  champ.addEventListener('keydown', (e) => { if (e.key === 'Enter' && props.length) { const r = props[0]; champ.value = ''; sugg.hidden = true; location.hash = `#/${r.level}/${encodeURIComponent(r.code)}`; } });

  // ------------------------------------------------------------- calculs
  const nomBv = (b) => `${C.level === 'com' ? '' : b.commune + ' — '}bureau ${b.num}`;
  function calculer() {
    C.parBv = {};
    C.data.bureaux.forEach((b) => {
      const f = (b.force ?? 0) / 100;
      b.abstentionnistes = b.abst != null ? b.inscrits * b.abst / 100 : null;
      b.reserve = b.abstentionnistes != null ? b.abstentionnistes * f : null;        // abstentionnistes proches du camp
      b.gain = b.reserve != null ? b.reserve * C.taux / 100 : null;                   // voix espérées du porte-à-porte
      b.intermittents = b.diff != null ? b.inscrits * Math.max(b.diff, 0) / 100 : null; // votent à la présidentielle, pas au scrutin visé
      b.intermFav = b.intermittents != null ? b.intermittents * f : null;
      C.parBv[b.bv] = b;
    });
  }
  const cibleNom = () => (C.ctx.cibles.find((c) => c.cle === C.cible) || {}).nom || '';
  const feuille = (b) => `/campagne/feuille?` + new URLSearchParams({ level: C.level, code: C.code, bv: b.bv, camp: C.camp, cible: C.cible, taux: C.taux });

  // ------------------------------------------------------------- réglages
  function rendreReglages() {
    $('#titre').innerHTML = `<div class="niveau">${NIVEAUX[C.level]}</div><h1>${esc(C.info.nom)}</h1>
      ${C.elus && C.elus.length ? `<div class="elus-tete">${C.elus.map((e) => `<span><small>${esc(e.role)}</small> <b>${esc(e.nom)}</b>${e.nuance ? `<i class="tag" style="background:${e.couleur}" title="${esc(e.nuance_nom || '')}">${esc(e.nuance)}</i>` : ''}</span>`).join('')}</div>` : ''}
      <div class="muted" style="font-size:12.5px">${n0(C.data.bureaux.length)} bureaux de vote · ${n0(C.data.totaux.inscrits_actuels)} inscrits (${esc(C.data.dernier.nom)})</div>`;
    $('#reglages').innerHTML = `<div class="camp">${C.ctx.camps.map((c) => `<button data-camp="${esc(c)}" class="${c === C.camp ? 'actif' : ''}"><i style="background:${C.ctx.couleurs[c]}"></i>${esc(c)}</button>`).join('')}</div>
      <div><label>Scrutin visé</label><select id="r-cible">${C.ctx.cibles.map((c) => `<option value="${c.cle}" ${c.cle === C.cible ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select></div>
      <div><label>Efficacité du porte-à-porte</label><select id="r-taux">${[3, 5, 7, 10, 15].map((t) => `<option value="${t}" ${t === C.taux ? 'selected' : ''}>${t} % des abstentionnistes proches${t === 7 ? ' (1 sur 14)' : ''}</option>`).join('')}</select></div>`;
    $('#tabs').innerHTML = Object.entries(ONGLETS).map(([k, v]) => `<button data-t="${k}" class="${k === C.tab ? 'actif' : ''}">${v}</button>`).join('');
  }
  $('#reglages').addEventListener('click', (e) => { const b = e.target.closest('[data-camp]'); if (b) { C.camp = b.dataset.camp; noter('camp', C.camp); C.hyp = null; recharger(); } });
  $('#reglages').addEventListener('change', (e) => {
    if (e.target.id === 'r-cible') { C.cible = e.target.value; noter('cible', C.cible); recharger(); }
    if (e.target.id === 'r-taux') { C.taux = +e.target.value; noter('taux', C.taux); calculer(); rendre(); }
  });
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { C.tab = b.dataset.t; rendreReglages(); rendre(); } });

  // ------------------------------------------------------- détail d'un bureau
  async function choisir(bv) {
    C.sel = bv;
    await pret;
    map.setFilter('bv-sel', bv ? ['==', ['get', 'codeBureauVote'], bv] : AUCUN);
    rendreDetail();
  }
  function rendreDetail() {
    const b = C.sel && C.parBv[C.sel];
    let el = $('#detail-bv');
    if (!b) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'detail-bv'; $('#contenu').prepend(el); }
    const h = C.data.historique, max = Math.max(...h.map((s) => (b.serie[s.id] && b.serie[s.id].c) || 0), 1);
    el.innerHTML = `<button class="fermer" title="Fermer">×</button><h4>${esc(nomBv(b))} ${b.type ? `<span class="puce-type t-${b.type.replace(/ /g, '-')}">${b.type}</span>` : ''}</h4>
      <div class="muted" style="font-size:12.5px">${n0(b.inscrits)} inscrits · abstention ${pc(b.abst)} (${esc(cibleNom().toLowerCase())}) · ${esc(C.camp)} ${pc(b.force)} en moyenne récente${b.tendance != null ? `, ${pts(b.tendance)} depuis ${h[0].nom.slice(-4)}` : ''}</div>
      <div class="mini-serie">${h.map((s) => { const v = b.serie[s.id]; return `<div title="${esc(s.nom)} : ${v && v.c != null ? pc(v.c) : '—'}" style="height:${v && v.c != null ? Math.max(4, 100 * v.c / max) : 2}%;background:${v && v.t === C.camp ? C.ctx.couleurs[C.camp] : '#c9ced8'}"></div>`; }).join('')}</div>
      <div class="mini-serie-l">${h.map((s) => `<span>${esc(s.nom.replace('Présidentielle', 'Prés.').replace('Législatives', 'Lég.').replace('Européennes', 'Eur.').replace(/ 20/, ' '))}</span>`).join('')}</div>
      <div class="source" style="margin-top:2px">Score du camp à chaque premier tour ; en couleur quand il arrive en tête du bureau.</div>
      ${b.profil ? `<div class="muted" style="font-size:12.5px;margin-top:6px">${b.profil.quartier ? `Quartier ${esc(b.profil.quartier)} · ` : ''}${b.profil.revenu != null ? `niveau de vie ${fmtP(b.profil.revenu, 'eur')} · ` : ''}HLM ${pc(b.profil.hlm, 0)} · chômage ${pc(b.profil.chomage, 0)} · 65 ans et plus ${pc(b.profil.p65, 0)}</div>` : ''}
      <div style="margin-top:8px;font-size:13px"><b>${n0(b.gain)}</b> voix espérées du porte-à-porte · <b>${n0(b.intermFav)}</b> électeurs intermittents proches</div>
      <div style="margin-top:8px"><a class="btn fort" href="${feuille(b)}" target="_blank" rel="noopener">Feuille de route du bureau →</a></div>`;
    el.querySelector('.fermer').onclick = () => choisir(null);
  }

  // ---------------------------------------------------------------- onglets
  const exportCsv = (nom, entetes, lignes) => {
    const q2 = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + [entetes, ...lignes].map((l) => l.map(q2).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = nom; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const lignesBureaux = (l, cols, max = 150) => `<div class="table-large"><table class="simple"><tr><th>Bureau</th>${cols.map((c) => `<th class="num">${c[0]}</th>`).join('')}</tr>
    ${l.slice(0, max).map((b) => `<tr class="clic" data-bv="${b.bv}"><td>${esc(nomBv(b))}${b.type ? ` <small class="type t-${b.type.replace(/ /g, '-')}">${b.type}</small>` : ''}</td>${cols.map((c) => `<td class="num">${c[1](b)}</td>`).join('')}</tr>`).join('')}</table></div>
    ${l.length > max ? `<div class="source">${max} premiers bureaux sur ${n0(l.length)} ; l'export les contient tous.</div>` : ''}`;
  const brancherLignes = () => $('#contenu').querySelectorAll('tr[data-bv]').forEach((tr) => tr.addEventListener('click', () => { choisir(tr.dataset.bv); $('#panel').scrollTop = 0; }));

  // Situation : qui tient le territoire, et les derniers scrutins en un coup d'œil
  async function ongletSituation(jeton) {
    const cle = `${C.level}/${C.code}`;
    if (!C.scrutins || C.scrutinsCle !== cle) {
      $('#contenu').innerHTML = '<div class="vide">Chargement des derniers scrutins…</div>';
      const liste = await api(`/api/elections?level=${C.level}&code=${encodeURIComponent(C.code)}`).catch(() => []);
      // Pour chaque type de scrutin, le plus récent ; on montre son tour décisif (le second s'il a eu lieu)
      const choix = ['muni', 'legi', 'pres', 'euro', 'dpmt', 'regi'].map((ty) => {
        const l = liste.filter((e) => e.type === ty); if (!l.length) return null;
        const an = Math.max(...l.map((e) => e.annee)), tours = l.filter((e) => e.annee === an);
        return tours.find((e) => e.tour === 2) || tours[0];
      }).filter(Boolean).sort((a, b) => b.annee - a.annee).slice(0, 5);
      C.scrutins = (await Promise.all(choix.map((e) => api(`/api/elections/resultats?election=${e.id}&level=${C.level}&code=${encodeURIComponent(C.code)}`).catch(() => null)))).filter((r) => r && !r.vide);
      C.scrutinsCle = cle;
    }
    if (jeton !== C.jeton || C.tab !== 'situation') return;
    const scrutin = (r) => {
      const g = r.general, top = Math.max(...r.candidats.map((x) => x.pct_exprimes || 0), 1), tete = r.candidats[0], second = r.candidats[1];
      return `<div class="scrutin-c"><div class="sc-t"><b>${esc(r.nom)}</b><small>participation ${pc(100 * g.votants / g.inscrits)}${tete && second ? ` · écart ${pts(tete.pct_exprimes - second.pct_exprimes).replace('+', '')}` : ''}${r.mode === 'nuance' ? ' · par nuance' : ''}</small></div>
        ${r.candidats.slice(0, 4).map((x) => `<div class="sc-l"><span><i class="pastille" style="background:${x.couleur}"></i>${esc(x.nom.length > 38 ? x.nom.slice(0, 37) + '…' : x.nom)}${r.mode === 'label' && x.nuance ? ` <small class="muted">${esc(x.nuance)}</small>` : ''}</span><b>${pc(x.pct_exprimes)}</b>
          <div class="sc-b"><i style="width:${(100 * (x.pct_exprimes || 0) / top).toFixed(1)}%;background:${x.couleur}"></i></div></div>`).join('')}</div>`;
    };
    const blocs = C.data.historique.slice(-4);
    const totBloc = (e) => { let v = 0, ex = 0; C.data.bureaux.forEach((b) => { const s = b.serie[e.id]; if (s && s.c != null) { v += s.c * b.inscrits; ex += b.inscrits; } }); return ex ? v / ex : null; };
    const elusHtml = (l) => l.map((e) => `<div class="elu"><div class="qui"><b>${esc(e.nom)}</b>${e.nuance ? ` <span class="tag" style="background:${e.couleur}" title="${esc(e.nuance_source || 'nuance aux législatives 2024')}">${esc(e.nuance)}</span>` : ''}
          <small>${esc(e.role)}${e.detail ? ' · ' + esc(e.detail) : ''}</small></div><div class="cote">${e.depuis ? 'depuis ' + esc(e.depuis) : ''}</div></div>`).join('');
    $('#contenu').innerHTML = (C.elusDetail && C.elusDetail.length ? bloc('Qui tient le territoire', elusHtml(C.elusDetail.slice(0, 3)) + (C.elusDetail.length > 3 ? `<details class="replie"><summary>Voir les ${C.elusDetail.length - 3} autres élus</summary>${elusHtml(C.elusDetail.slice(3))}</details>` : '') +
        `<div class="source">L'étiquette d'un maire est celle de la liste arrivée en tête aux municipales 2026 ; celle d'un député, sa nuance aux législatives 2024. Sans étiquette : liste sans nuance officielle (petites communes).</div>`) : '') +
      bloc('Derniers scrutins', C.scrutins.length ? [...C.scrutins].sort((x, y) => (y.election.split('_')[1] === C.cible) - (x.election.split('_')[1] === C.cible)).map(scrutin).join('') + '<div class="source">Le scrutin du type visé est en premier. Tour décisif de chaque scrutin (le second quand il a eu lieu sur tout le territoire), quatre premiers candidats ou listes, en % des exprimés.</div>' : '<div class="vide">Aucun résultat disponible.</div>') +
      (blocs.length ? bloc(`Le camp « ${esc(C.camp)} » aux derniers premiers tours`, `<table class="simple">${blocs.map((e) => { const v = totBloc(e); return `<tr><td>${esc(e.nom)}</td><td class="num"><b>${pc(v)}</b></td><td style="width:45%"><div class="sc-b" style="margin:0"><i style="width:${Math.min(100, (v || 0) * 1.6).toFixed(0)}%;background:${C.ctx.couleurs[C.camp]}"></i></div></td></tr>`; }).join('')}</table>
        <div class="source">Tous candidats du camp confondus, moyenne des bureaux pondérée par les inscrits. La carte montre la force du camp par bureau.</div>`) : '');
    C.infoCarte = (b) => (b.type ? b.type : '');
    colorer(Object.fromEntries(C.data.bureaux.filter((b) => b.force != null).map((b) => [b.bv, b.force])), { titre: `Force du camp « ${C.camp} »`, fmt: (v) => pc(v, 0), couleur: C.ctx.couleurs[C.camp], note: 'Moyenne des quatre derniers scrutins nationaux.' });
  }

  function ongletPriorites() {
    const l = [...C.data.bureaux].filter((b) => b.gain != null).sort((a, b) => b.gain - a.gain);
    const tot = l.reduce((s, b) => s + b.gain, 0), dix = Math.max(1, Math.ceil(l.length / 5));
    $('#contenu').innerHTML = (C.data.ref_cible ? '' : `<div class="avert">Aucun scrutin de ce type n'est disponible ici : l'abstention de référence manque.</div>`) +
      bloc('Où faire du porte-à-porte', `<div class="indics">
        <div class="indic"><b>${n0(tot)}</b><span>voix espérées sur tout le territoire</span><small>à ${C.taux} % d'abstentionnistes proches convaincus</small></div>
        <div class="indic"><b>${pc(100 * l.slice(0, dix).reduce((s, b) => s + b.gain, 0) / (tot || 1), 0)}</b><span>de ce gain dans les ${n0(dix)} premiers bureaux</span><small>soit un bureau sur cinq</small></div></div>
        <div class="source" style="margin:8px 0">Colonnes : abstention au scrutin de référence, score moyen du camp, abstentionnistes proches du camp, voix espérées. Pour chaque bureau : abstentionnistes au scrutin de référence (${esc(C.data.ref_cible ? C.data.ref_cible.nom : '—')}) × part du camp « ${esc(C.camp)} » aux quatre derniers scrutins nationaux × efficacité du porte-à-porte. Un bureau favorable où l'on vote peu est une réserve ; un bureau acquis où l'on vote déjà beaucoup n'en est pas une.</div>
        ${lignesBureaux(l, [['Inscrits', (b) => n0(b.inscrits)], ['Abst.', (b) => pc(b.abst, 0)], [esc(C.camp.replace('Extrême droite', 'Ext. dr.')), (b) => pc(b.force, 0)], ['Proches', (b) => n0(b.reserve)], ['Voix', (b) => `<b>${n0(b.gain)}</b>`]])}`,
        '<button class="btn mini" id="exp">Exporter (CSV)</button>') +
      bloc('Électeurs intermittents', `<div class="source" style="margin:0 0 8px">Ils ont voté à la présidentielle (${esc(C.data.ref_pres ? C.data.ref_pres.nom : '—')}) mais pas au scrutin visé : ce sont les plus faciles à remobiliser. Estimation = écart de participation × inscrits × part du camp.</div>
        ${lignesBureaux([...C.data.bureaux].filter((b) => b.intermFav != null).sort((a, b) => b.intermFav - a.intermFav), [['Écart de participation', (b) => pts(b.diff)], ['Intermittents', (b) => n0(b.intermittents)], ['dont proches', (b) => `<b>${n0(b.intermFav)}</b>`]], 40)}`);
    brancherLignes();
    $('#exp').onclick = () => exportCsv(`campagne-priorites-${C.code}.csv`, ['Bureau', 'Commune', 'Numéro', 'Inscrits', 'Abstention (%)', `${C.camp} (%)`, 'Abstentionnistes proches', 'Voix espérées', 'Intermittents proches', 'Type'],
      l.map((b) => [b.bv, b.commune, b.num, b.inscrits, b.abst, b.force, Math.round(b.reserve), Math.round(b.gain), b.intermFav != null ? Math.round(b.intermFav) : '', b.type || '']));
    C.infoCarte = (b) => `${n0(b.gain)} voix espérées · abstention ${pc(b.abst)}`;
    colorer(Object.fromEntries(l.map((b) => [b.bv, b.gain])), { titre: 'Voix espérées du porte-à-porte', fmt: n0, couleur: C.ctx.couleurs[C.camp], note: 'Plus foncé : bureau prioritaire.' });
  }

  // Les marches à franchir dépendent du mode de scrutin : qualification, victoire au premier tour, victoire au second
  const ETAPES = {
    legi: [['qualif', 'Se qualifier pour le second tour', '12,5 % des inscrits (ou finir dans les deux premiers)', (x) => Math.ceil(0.125 * x.inscrits)],
      ['t1', 'Être élu dès le premier tour', '50 % des exprimés et 25 % des inscrits', (x) => Math.max(Math.floor(x.exprimes / 2) + 1, Math.ceil(0.25 * x.inscrits))],
      ['duel', 'Gagner un duel au second tour', '50 % des exprimés', (x) => Math.floor(x.exprimes / 2) + 1],
      ['tri', 'Gagner une triangulaire au second tour', 'arriver en tête : score à régler', (x, s) => Math.floor(x.exprimes * s / 100) + 1]],
    muni: [['qualif', 'Pouvoir se maintenir au second tour', '10 % des exprimés (5 % pour fusionner)', (x) => Math.floor(0.10 * x.exprimes) + 1],
      ['t1', 'Gagner dès le premier tour', '50 % des exprimés', (x) => Math.floor(x.exprimes / 2) + 1],
      ['duel', 'Gagner un duel au second tour', '50 % des exprimés', (x) => Math.floor(x.exprimes / 2) + 1],
      ['tri', 'Arriver en tête au second tour à trois listes ou plus', 'la liste en tête obtient la prime majoritaire : score à régler', (x, s) => Math.floor(x.exprimes * s / 100) + 1]],
    regi: [['qualif', 'Pouvoir se maintenir au second tour', '10 % des exprimés (5 % pour fusionner)', (x) => Math.floor(0.10 * x.exprimes) + 1],
      ['tri', 'Arriver en tête au second tour', 'la liste en tête obtient la prime majoritaire : score à régler', (x, s) => Math.floor(x.exprimes * s / 100) + 1]],
    pres: [['tri', 'Se qualifier pour le second tour', 'finir dans les deux premiers : score à régler', (x, s) => Math.floor(x.exprimes * s / 100) + 1],
      ['duel', 'Gagner le second tour', '50 % des exprimés', (x) => Math.floor(x.exprimes / 2) + 1]],
    euro: [['qualif', 'Obtenir des élus', '5 % des exprimés (scrutin à un seul tour)', (x) => Math.floor(0.05 * x.exprimes) + 1],
      ['tri', 'Atteindre un score', 'score à régler', (x, s) => Math.floor(x.exprimes * s / 100) + 1]],
  };
  ETAPES.dpmt = ETAPES.legi;

  function ongletObjectif() {
    const t = C.data.totaux, part0 = t.inscrits ? 100 - 100 * t.abst / t.inscrits : 60;
    const etapes = ETAPES[C.cible] || ETAPES.legi;
    const defaut = etapes.find((e) => e[0] === 'duel') || etapes[etapes.length - 1];
    if (!C.objectif || C.objectif.cible !== C.cible) C.objectif = { cible: C.cible, participation: Math.round(part0), seuil: C.cible === 'pres' ? 22 : C.cible === 'euro' ? 15 : 38, etape: defaut[0] };
    const o = C.objectif;
    const bn = t.exprimes + t.blancs_nuls ? t.blancs_nuls / (t.exprimes + t.blancs_nuls) : 0.03;
    const dessiner = () => {
      const x = { inscrits: t.inscrits_actuels, exprimes: t.inscrits_actuels * o.participation / 100 * (1 - bn) };
      const socle = t.voix_camp;
      const marches = etapes.map((e) => ({ cle: e[0], nom: e[1], regle: e[2], besoin: e[3](x, o.seuil) }));
      const m = marches.find((e) => e.cle === o.etape) || marches[0], ecart = m.besoin - socle;
      const l = [...C.data.bureaux].filter((b) => b.gain != null).sort((a, b) => b.gain - a.gain);
      let cumul = 0; const plan = [];
      for (const b of l) { cumul += b.gain; plan.push({ b, cumul }); if (ecart > 0 && cumul >= ecart) break; }
      const totGain = l.reduce((s, b) => s + b.gain, 0);
      $('#obj-res').innerHTML = `<table class="simple marches"><tr><th>Marche à franchir</th><th class="num">Voix</th><th class="num">Écart avec le socle</th></tr>
          ${marches.map((e) => { const d = e.besoin - socle; return `<tr class="clic ${e.cle === m.cle ? 'choisie' : ''}" data-etape="${e.cle}"><td><b>${esc(e.nom)}</b><br><small class="muted">${esc(e.regle)}${e.cle === 'tri' ? ` — ${o.seuil} %` : ''}</small></td>
            <td class="num"><b>${n0(e.besoin)}</b><br><small class="muted">${pc(100 * e.besoin / x.exprimes, 0)} des exprimés</small></td><td class="num" style="color:${d > 0 ? '#a4262c' : '#1d6b2c'}"><b>${d > 0 ? '−' + n0(d) : 'atteint'}</b></td></tr>`; }).join('')}</table>
        <div class="source" style="margin-bottom:10px">Socle du camp « ${esc(C.camp)} » : <b>${n0(socle)} voix</b> au premier tour de référence (${esc(C.data.ref_cible ? C.data.ref_cible.nom : '—')}), tous candidats du camp confondus ; ${n0(x.exprimes)} exprimés estimés. Cliquez sur une marche pour voir le plan de terrain correspondant.${m.cle === 'duel' || m.cle === 'tri' ? ' Au second tour, le socle s\'augmente des reports des autres camps : testez-les dans l\'onglet « 2nd tour ».' : ''}</div>
        <div class="indics">
          <div class="indic"><b style="color:${ecart > 0 ? '#a4262c' : '#1d6b2c'}">${ecart > 0 ? n0(ecart) : 'atteint'}</b><span>${ecart > 0 ? `voix à gagner pour : ${esc(m.nom.toLowerCase())}` : `avance de ${n0(-ecart)} voix sur cette marche`}</span></div>
          <div class="indic"><b>${n0(totGain)}</b><span>voix espérées du porte-à-porte</span><small>${ecart > 0 ? (totGain >= ecart ? `suffisant : ${n0(plan.length)} bureaux prioritaires comblent l'écart` : `couvre ${pc(100 * totGain / ecart, 0)} de l'écart : il faudra aussi des reports ou convaincre des votants`) : ''}</small></div></div>
        ${ecart > 0 ? `<div class="table-large" style="margin-top:8px"><table class="simple"><tr><th>Bureaux à faire en priorité</th><th class="num">Voix espérées</th><th class="num">Cumul</th><th class="num">% de l'écart</th></tr>
          ${plan.slice(0, 60).map(({ b, cumul: c }) => `<tr class="clic" data-bv="${b.bv}"><td>${esc(nomBv(b))}</td><td class="num">${n0(b.gain)}</td><td class="num">${n0(c)}</td><td class="num">${pc(Math.min(100, 100 * c / ecart), 0)}</td></tr>`).join('')}</table></div>` : ''}`;
      brancherLignes();
      $('#obj-res').querySelectorAll('tr[data-etape]').forEach((tr) => tr.addEventListener('click', () => { o.etape = tr.dataset.etape; $('#o-seuil-bloc').hidden = o.etape !== 'tri'; dessiner(); }));
    };
    $('#contenu').innerHTML = bloc(`Combien de voix faut-il — ${esc(cibleNom().toLowerCase())}`, `
      <div class="glisse"><label><span>Participation attendue</span><b id="o-p">${o.participation} %</b></label><input type="range" id="o-part" min="20" max="90" value="${o.participation}">
        <small>${pc(part0)} au dernier premier tour de ce type ici. Elle change souvent entre les deux tours : réglez-la selon la marche visée.</small></div>
      <div class="glisse" id="o-seuil-bloc" ${o.etape === 'tri' ? '' : 'hidden'}><label><span>Score nécessaire pour arriver en tête</span><b id="o-s">${o.seuil} %</b></label><input type="range" id="o-seuil" min="10" max="50" value="${o.seuil}">
        <small>À régler selon le nombre de concurrents et le rapport de force attendu.</small></div>
      <div id="obj-res"></div>
      <div class="source">Les exprimés sont estimés à partir des inscrits d'aujourd'hui, de la participation choisie et de la part habituelle de blancs et nuls (${pc(100 * bn)}). Les seuils sont ceux du code électoral ; pour les législatives et les départementales, un candidat est aussi qualifié s'il finit dans les deux premiers.</div>`);
    $('#o-part').oninput = (e) => { o.participation = +e.target.value; $('#o-p').textContent = o.participation + ' %'; dessiner(); };
    $('#o-seuil').oninput = (e) => { o.seuil = +e.target.value; $('#o-s').textContent = o.seuil + ' %'; dessiner(); };
    dessiner();
    C.infoCarte = (b) => `${n0(b.voix_ref)} voix au scrutin de référence (${pc(b.pct_ref)})`;
    colorer(Object.fromEntries(C.data.bureaux.filter((b) => b.force != null).map((b) => [b.bv, b.force])), { titre: `Force du camp « ${C.camp} »`, fmt: (v) => pc(v, 0), couleur: C.ctx.couleurs[C.camp], note: 'Moyenne des quatre derniers scrutins nationaux.' });
  }

  function ongletTypologie() {
    const comptes = {}, ins = {};
    C.data.bureaux.forEach((b) => { if (b.type) { comptes[b.type] = (comptes[b.type] || 0) + 1; ins[b.type] = (ins[b.type] || 0) + b.inscrits; } });
    const DEF = { Bastion: 'le camp arrive en tête presque à chaque scrutin, avec de la marge', 'Disputé': 'faible écart avec le premier concurrent, ou victoires irrégulières',
      Volatil: 'le camp en tête change souvent, ou le score varie fortement', 'Défavorable': 'jamais en tête, écart modéré', 'Terre de mission': 'jamais en tête, écart supérieur à 12 points' };
    const sans = C.data.bureaux.filter((b) => !b.type).length;
    $('#contenu').innerHTML = bloc('Typologie des bureaux', `<table class="simple"><tr><th></th><th class="num">Bureaux</th><th class="num">Inscrits</th></tr>
        ${Object.keys(TYPES).map((k) => `<tr><td><span class="puce-type t-${k.replace(/ /g, '-')}">${k}</span><br><small class="muted">${DEF[k]}</small></td><td class="num"><b>${n0(comptes[k] || 0)}</b></td><td class="num">${n0(ins[k] || 0)}</td></tr>`).join('')}</table>
      <div class="source">D'après les ${C.data.historique.length} premiers tours nationaux depuis 2017 (${C.data.historique.map((s) => esc(s.nom)).join(', ')}), pour le camp « ${esc(C.camp)} ».${sans ? ` ${n0(sans)} bureaux sans historique suffisant ne sont pas classés.` : ''} Un bastion se mobilise, un bureau disputé ou volatil se convainc, une terre de mission se délaisse — sauf pour limiter l'écart.</div>`) +
      bloc('Bureaux disputés et volatils', lignesBureaux(C.data.bureaux.filter((b) => ['Disputé', 'Volatil'].includes(b.type)).sort((a, b) => b.inscrits - a.inscrits),
        [['Inscrits', (b) => n0(b.inscrits)], [esc(C.camp), (b) => pc(b.force)], ['Tendance', (b) => pts(b.tendance)]], 80));
    brancherLignes();
    C.infoCarte = (b) => b.type || 'non classé';
    colorer(Object.fromEntries(C.data.bureaux.filter((b) => b.type).map((b) => [b.bv, TYPES[b.type]])), { categories: TYPES, comptes, titre: `Bureaux pour « ${C.camp} »` });
  }

  function ongletProfil() {
    const avec = C.data.bureaux.filter((b) => b.profil);
    if (!avec.length) { $('#contenu').innerHTML = bloc('Profil social des bureaux', '<div class="vide">Profil indisponible pour ce territoire.</div>'); colorer({}); return; }
    if (!C.indic || !PROFIL.find((p) => p[0] === C.indic)) C.indic = 'revenu';
    const [cle, lib, fmt] = PROFIL.find((p) => p[0] === C.indic);
    // Lien entre la force du camp et chaque caractéristique, d'un bureau à l'autre (corrélation)
    const corr = (k) => {
      const pts2 = avec.filter((b) => b.profil[k] != null && b.force != null).map((b) => [b.profil[k], b.force]);
      if (pts2.length < 15) return null;
      const mx = pts2.reduce((s, p) => s + p[0], 0) / pts2.length, my = pts2.reduce((s, p) => s + p[1], 0) / pts2.length;
      const sxy = pts2.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0), sx = Math.sqrt(pts2.reduce((s, p) => s + (p[0] - mx) ** 2, 0)), sy = Math.sqrt(pts2.reduce((s, p) => s + (p[1] - my) ** 2, 0));
      return sx && sy ? sxy / (sx * sy) : null;
    };
    const liens = PROFIL.map((p) => ({ p, r: corr(p[0]) })).filter((x) => x.r != null).sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
    const moy = (k) => { const l = avec.filter((b) => b.profil[k] != null); const w = l.reduce((s, b) => s + b.inscrits, 0); return w ? l.reduce((s, b) => s + b.profil[k] * b.inscrits, 0) / w : null; };
    $('#contenu').innerHTML = (liens.length ? bloc(`Où « ${esc(C.camp)} » est fort`, `<div class="source" style="margin:0 0 6px">Lien entre le score du camp et le profil des bureaux, sur ${n0(avec.length)} bureaux. Plus la barre est longue, plus le lien est net.</div>
        ${liens.slice(0, 6).map(({ p, r }) => `<div class="rep"><div class="rep-l"><span>${r >= 0 ? 'Plus fort' : 'Plus faible'} là où ${p[3]}</span><b>${Math.abs(r) >= 0.6 ? 'lien fort' : Math.abs(r) >= 0.35 ? 'lien net' : 'lien faible'}</b></div>
          <div class="rep-b"><i style="width:${(100 * Math.abs(r)).toFixed(0)}%;background:${r >= 0 ? C.ctx.couleurs[C.camp] : '#9aa3ad'}"></i></div></div>`).join('')}
        <div class="source">Un lien entre bureaux ne dit rien du vote de chaque électeur : il décrit des quartiers, pas des personnes.</div>`) : '') +
      bloc('Profil des bureaux', `<label class="sel-scrutin" style="margin:0 0 8px">Indicateur <select id="p-indic">${PROFIL.map((p) => `<option value="${p[0]}" ${p[0] === cle ? 'selected' : ''}>${p[1]}</option>`).join('')}</select></label>
        <div class="muted" style="font-size:12.5px;margin-bottom:6px">Moyenne du territoire : <b>${fmtP(moy(cle), fmt)}</b></div>
        ${lignesBureaux(avec.filter((b) => b.profil[cle] != null).sort((a, b) => b.profil[cle] - a.profil[cle]), [[esc(lib), (b) => `<b>${fmtP(b.profil[cle], fmt)}</b>`], [esc(C.camp.replace('Extrême droite', 'Ext. dr.')), (b) => pc(b.force, 0)], ['Quartier', (b) => `<small>${esc(b.profil.quartier || '')}</small>`]], 120)}
        <div class="source">Source : INSEE, recensement 2021 et Filosofi 2021, par quartier (IRIS). Chaque bureau reçoit le profil moyen des quartiers où habitent ses électeurs. Dans les communes non découpées en quartiers, tous les bureaux ont le profil de la commune ; le niveau de vie par quartier n'existe que dans les villes.</div>`);
    brancherLignes();
    $('#p-indic').onchange = (e) => { C.indic = e.target.value; rendre(); };
    C.infoCarte = (b) => (b.profil ? `${lib} : ${fmtP(b.profil[cle], fmt)}${b.profil.quartier ? ' · ' + b.profil.quartier : ''}` : '');
    colorer(Object.fromEntries(avec.filter((b) => b.profil[cle] != null).map((b) => [b.bv, b.profil[cle]])), { titre: lib, fmt: (v) => fmtP(v, fmt), couleur: '#0e7490' });
  }

  async function ongletReports(jeton) {
    if (!C.ctx.deux_tours.length) { $('#contenu').innerHTML = bloc('Reports de voix', '<div class="vide">Aucun scrutin à deux tours disponible par bureau sur ce territoire.</div>'); colorer({}); return; }
    if (!C.scrutin || !C.ctx.deux_tours.find((s) => s.id === C.scrutin)) C.scrutin = C.ctx.deux_tours[0].id;
    $('#contenu').innerHTML = '<div class="vide">Estimation des reports…</div>';
    const cle = `${C.level}/${C.code}/${C.scrutin}`;
    const d = C.tours[cle] || (C.tours[cle] = await api(`/api/campagne/tours?level=${C.level}&code=${encodeURIComponent(C.code)}&scrutin=${C.scrutin}`));
    if (jeton !== C.jeton || C.tab !== 'reports') return;
    const G = d.groupes, iCamp = G.indexOf(C.camp), iAbs = G.indexOf('Abstention'), iBn = G.indexOf('Blancs et nuls');
    const autres = C.ctx.camps.filter((c) => c !== C.camp);
    if (!C.adversaire || C.adversaire === C.camp) C.adversaire = (d.totaux2 && autres.slice().sort((a, b) => d.totaux2[G.indexOf(b)] - d.totaux2[G.indexOf(a)])[0]) || autres[0];
    const iAdv = G.indexOf(C.adversaire);
    // Hypothèses de report : celles estimées sur ce scrutin quand les deux camps étaient au second tour, sinon des valeurs prudentes
    const defaut = () => G.map((g, i) => {
      if (d.matrice && d.totaux2[iCamp] > 0 && d.totaux2[iAdv] > 0) return [Math.round(d.matrice[i][iCamp]), Math.round(d.matrice[i][iAdv])];
      if (i === iCamp) return [90, 2]; if (i === iAdv) return [2, 90]; if (i === iAbs) return [3, 3]; if (i === iBn) return [10, 10]; return [30, 30];
    });
    if (!C.hyp || C.hypCle !== cle + C.camp + C.adversaire) { C.hyp = defaut(); C.hypCle = cle + C.camp + C.adversaire; }
    const cols = d.totaux2 ? G.map((g, i) => i).filter((i) => d.totaux2[i] > 0) : [];
    const simuler = () => {
      let vc = 0, va = 0, gagnes = 0; const coul = {};
      d.bureaux.forEach((b) => {
        const c = b.x.reduce((s, x, i) => s + x * C.hyp[i][0] / 100, 0), a = b.x.reduce((s, x, i) => s + x * C.hyp[i][1] / 100, 0);
        vc += c; va += a; if (c > a) gagnes++;
        coul[b.bv] = c >= a ? C.ctx.couleurs[C.camp] : C.ctx.couleurs[C.adversaire];
      });
      const tot = vc + va || 1, inscrits = d.totaux1.reduce((s, x) => s + x, 0);
      $('#sim-res').innerHTML = `<div class="resultat-sim"><div style="width:${100 * vc / tot}%;background:${C.ctx.couleurs[C.camp]}">${pc(100 * vc / tot)}</div><div style="width:${100 * va / tot}%;background:${C.ctx.couleurs[C.adversaire]}">${pc(100 * va / tot)}</div></div>
        <div style="font-size:13px"><b>${esc(C.camp)}</b> : ${n0(vc)} voix · <b>${esc(C.adversaire)}</b> : ${n0(va)} voix · écart ${n0(Math.abs(vc - va))} voix · participation ${pc(100 * tot / inscrits)} (hors blancs et nuls)<br>
        Bureaux où « ${esc(C.camp)} » arrive en tête : <b>${n0(gagnes)}</b> sur ${n0(d.bureaux.length)}.</div>`;
      C.infoCarte = () => 'second tour simulé';
      colorer(coul, { categories: { [C.camp]: C.ctx.couleurs[C.camp], [C.adversaire]: C.ctx.couleurs[C.adversaire] }, comptes: { [C.camp]: gagnes, [C.adversaire]: d.bureaux.length - gagnes }, titre: 'Second tour simulé' });
    };
    $('#contenu').innerHTML = bloc('Reports de voix estimés', `
        <label class="sel-scrutin" style="margin:0 0 8px">Scrutin <select id="rp-scrutin">${C.ctx.deux_tours.map((s) => `<option value="${s.id}" ${s.id === C.scrutin ? 'selected' : ''}>${esc(s.nom)}</option>`).join('')}</select></label>
        ${d.matrice && d.r2 < 0.6 ? `<div class="avert">Ajustement faible (${pc(100 * d.r2, 0)}) : cette estimation est peu fiable ici. C'est fréquent quand le territoire est à cheval sur plusieurs circonscriptions, où les duels du second tour diffèrent, ou quand il compte peu de bureaux.</div>` : ''}
        ${d.matrice ? `<div class="table-large"><table class="simple matrice"><tr><th>Au 1er tour ↓ / au 2nd →</th>${cols.map((i) => `<th class="num">${esc(G[i].replace('Extrême droite', 'Ext. droite').replace('Blancs et nuls', 'Blancs'))}</th>`).join('')}</tr>
          ${G.map((g, i) => (d.totaux1[i] > 0 ? `<tr><td>${esc(g)} <small class="muted">${n0(d.totaux1[i])}</small></td>${cols.map((j) => `<td class="num ${d.matrice[i][j] >= 50 ? 'fort' : ''}" style="background:${melange('#2b4acb', Math.min(1, d.matrice[i][j] / 100) * 0.55)}">${d.matrice[i][j] >= 0.5 ? Math.round(d.matrice[i][j]) + ' %' : '·'}</td>`).join('')}</tr>` : '')).join('')}</table></div>
          <div class="source">Lecture : sur 100 électeurs d'une ligne au premier tour, combien se retrouvent dans chaque colonne au second. Estimation statistique sur ${n0(d.n)} bureaux (qualité de l'ajustement : ${pc(100 * d.r2, 0)}), pas un sondage : elle suppose que les électeurs se comportent de la même façon d'un bureau à l'autre. À lire comme un ordre de grandeur, surtout pour les petits groupes.</div>`
          : `<div class="vide">${esc(d.erreur_matrice || 'Estimation indisponible.')}</div>`}`) +
      bloc('Simulateur de second tour', `
        <label class="sel-scrutin" style="margin:0 0 8px">« ${esc(C.camp)} » face à <select id="rp-adv">${autres.map((c) => `<option ${c === C.adversaire ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <div class="sim-ligne tete"><span>Électeurs du 1er tour (${esc(d.t1.replace(' — 1er tour', ''))})</span><span>→ ${esc(C.camp)}</span><span>→ ${esc(C.adversaire.replace('Extrême droite', 'Ext. dr.'))}</span></div>
        ${G.map((g, i) => (d.totaux1[i] > 0 ? `<div class="sim-ligne"><span>${esc(g)} <small class="muted">${n0(d.totaux1[i])}</small></span><input type="number" min="0" max="100" data-h="${i},0" value="${C.hyp[i][0]}"><input type="number" min="0" max="100" data-h="${i},1" value="${C.hyp[i][1]}"></div>` : '')).join('')}
        <div id="sim-res" style="margin-top:8px"></div>
        <div class="source">En % de chaque groupe ; le reste s'abstient ou vote blanc. Modifiez les hypothèses pour tester un scénario (meilleur report, mobilisation des abstentionnistes…). <a href="#" id="sim-raz">Rétablir les valeurs de départ</a></div>`);
    $('#rp-scrutin').onchange = (e) => { C.scrutin = e.target.value; C.hyp = null; rendre(); };
    $('#rp-adv').onchange = (e) => { C.adversaire = e.target.value; C.hyp = null; rendre(); };
    $('#sim-raz').onclick = (e) => { e.preventDefault(); C.hyp = null; rendre(); };
    $('#contenu').querySelectorAll('[data-h]').forEach((inp) => inp.addEventListener('input', () => {
      const [i, j] = inp.dataset.h.split(',').map(Number);
      C.hyp[i][j] = Math.max(0, Math.min(100, +inp.value || 0));
      if (C.hyp[i][0] + C.hyp[i][1] > 100) { C.hyp[i][1 - j] = 100 - C.hyp[i][j]; $('#contenu').querySelector(`[data-h="${i},${1 - j}"]`).value = C.hyp[i][1 - j]; }
      simuler();
    }));
    simuler();
  }

  async function ongletTerrain(jeton) {
    $('#contenu').innerHTML = '<div class="vide">Chargement…</div>';
    const cle = `${C.level}/${C.code}`;
    if (!C.lieux || C.lieuxCle !== cle) { C.lieux = await api(`/api/campagne/terrain?level=${C.level}&code=${encodeURIComponent(C.code)}`).catch(() => ({ lieux: [], commerces: [] })); C.lieuxCle = cle; }
    if (jeton !== C.jeton || C.tab !== 'terrain') return;
    const top = [...C.data.bureaux].filter((b) => b.gain != null).sort((a, b) => b.gain - a.gain).slice(0, 12);
    const parType = {};
    C.lieux.lieux.forEach((l) => { (parType[l.type] = parType[l.type] || []).push(l); });
    $('#contenu').innerHTML = bloc('Feuilles de route', `<div class="source" style="margin:0 0 6px">Une page imprimable par bureau : périmètre, rues, chiffres clés, arguments locaux. Voici les douze bureaux prioritaires ; cliquez sur n'importe quel bureau de la carte pour obtenir la sienne.</div>
        <table class="simple">${top.map((b) => `<tr><td>${esc(nomBv(b))}</td><td class="num">${n0(b.gain)} voix espérées</td><td class="num"><a href="${feuille(b)}" target="_blank" rel="noopener">Feuille →</a></td></tr>`).join('')}</table>`) +
      bloc('Lieux de passage', Object.keys(parType).length ? Object.entries(parType).map(([t, l]) => `<details class="replie" ${t === 'Gare' ? 'open' : ''}><summary>${esc(t)} (${l.length})</summary>
          ${l.map((x) => `<div class="ent"><b>${esc(x.nom)}</b><small>${esc(x.detail)}</small></div>`).join('')}</details>`).join('') +
        (C.lieux.commerces.length ? `<div class="puces" style="margin-top:10px">${C.lieux.commerces.map((c) => `<span><b>${n0(c.n)}</b> ${esc(c.nom.toLowerCase())}</span>`).join('')}</div>` : '') +
        `<div class="source">Gares classées par fréquentation, établissements scolaires (sorties de cours), France services, lieux culturels : tous sont sur la carte. Les marchés forains ne figurent dans aucun fichier national ; à compléter à la main.</div>`
        : '<div class="vide">Aucun lieu recensé.</div>');
    C.infoCarte = (b) => `${n0(b.gain)} voix espérées`;
    colorer(Object.fromEntries(C.data.bureaux.filter((b) => b.gain != null).map((b) => [b.bv, b.gain])), { titre: 'Voix espérées du porte-à-porte', fmt: n0, couleur: C.ctx.couleurs[C.camp] });
    await pret;
    map.getSource('lieux').setData({ type: 'FeatureCollection', features: C.lieux.lieux.map((l) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [l.lon, l.lat] }, properties: { nom: l.nom, detail: `${l.type} · ${l.detail}` } })) });
  }

  async function rendre() {
    const jeton = C.jeton;
    await pret;
    if (C.tab !== 'terrain') map.getSource('lieux').setData(VIDE);
    try {
      await ({ situation: ongletSituation, priorites: ongletPriorites, objectif: ongletObjectif, typologie: ongletTypologie, profil: ongletProfil, reports: ongletReports, terrain: ongletTerrain }[C.tab])(jeton);
      rendreDetail();
    } catch (e) { $('#contenu').innerHTML = `<div class="bloc erreur">${esc(e.message)}</div>`; }
  }

  // -------------------------------------------------------------- chargement
  async function recharger() {
    const jeton = ++C.jeton, lv = C.level, cd = encodeURIComponent(C.code);
    $('#contenu').innerHTML = '<div class="vide">Calcul par bureau de vote…</div>';
    try {
      C.data = await api(`/api/campagne/bureaux?level=${lv}&code=${cd}&camp=${encodeURIComponent(C.camp)}&cible=${C.cible}`);
      if (jeton !== C.jeton) return;
      calculer(); rendreReglages();
      await pret;
      const codes = C.data.bureaux.map((b) => b.bv);
      const f = ['in', ['get', 'codeBureauVote'], ['literal', codes]];
      map.setFilter('bv-fill', f); map.setFilter('bv-line', f);
      rendre();
    } catch (e) { if (jeton === C.jeton) $('#contenu').innerHTML = `<div class="bloc erreur">${esc(e.message)}</div>`; }
  }
  async function route() {
    const m = location.hash.match(/^#\/([a-z]+)\/([^/?]+)/);
    if (!m || !NIVEAUX[m[1]]) { $('#retour').href = '/'; return; }
    C.level = m[1]; C.code = decodeURIComponent(m[2]); C.sel = null; C.hyp = null; C.scrutin = null; C.lieux = null;
    $('#retour').href = `/#/${C.level}/${encodeURIComponent(C.code)}`;
    $('#contenu').innerHTML = '<div class="vide">Chargement…</div>'; $('#titre').innerHTML = ''; $('#reglages').innerHTML = ''; $('#tabs').innerHTML = '';
    try {
      [C.info, C.ctx] = await Promise.all([api(`/api/territoire/${C.level}/${encodeURIComponent(C.code)}`), api(`/api/campagne/contexte?level=${C.level}&code=${encodeURIComponent(C.code)}`)]);
      document.title = `${C.info.nom} — mode campagne`;
      C.scrutins = null; C.elus = []; C.elusDetail = [];
      api(`/api/elus/${C.level}/${encodeURIComponent(C.code)}`).then((d) => {
        const nomE = (e) => `${e.prenom || ''} ${e.nom || ''}`.trim();
        // Les mandats à un ou quelques titulaires : maire, député(s), présidents ; pas les listes de conseillers
        const cles = d.groupes.filter((g) => g.elus.length <= (C.level === 'dep' ? 12 : 4)).slice(0, 5);
        C.elusDetail = cles.flatMap((g) => g.elus.map((e) => ({ nom: nomE(e), role: (e.fonction || g.titre).replace(/\(s\)$/, '').replace(/s$/, ''), nuance: e.nuance, nuance_nom: e.nuance_nom, couleur: e.couleur, nuance_source: e.nuance_source,
          detail: [e.circo_nom && e.circo_nom.split(' — ')[0], e.commune, e.departement].filter(Boolean).join(' · '), depuis: (e.debut_fonction || e.debut || '').slice(0, 4) })));
        const principal = { com: /^Maire/, circo: /^Député/, epci: /Président|Exécutif/, dep: /Président du conseil départemental/ }[C.level];
        C.elus = C.elusDetail.filter((e) => principal.test(e.role)).slice(0, 2);
        if (!C.elus.length) C.elus = C.elusDetail.slice(0, 1);
        if (C.data) { rendreReglages(); if (C.tab === 'situation') rendre(); }
      }).catch(() => {});
      if (C.ctx.trop) { $('#titre').innerHTML = `<h1>${esc(C.info.nom)}</h1>`; $('#contenu').innerHTML = `<div class="bloc erreur">Ce territoire compte ${n0(C.ctx.bureaux)} bureaux de vote : c'est trop pour une analyse bureau par bureau. Choisissez une circonscription, une intercommunalité ou une commune.</div>`; return; }
      if (!C.ctx.cibles.find((c) => c.cle === C.cible)) C.cible = (C.ctx.cibles[0] || {}).cle || 'legi';
      api(`/api/geo/${C.level}/${encodeURIComponent(C.code)}`).then(async (g) => {
        await pret;
        const contour = g.contour && g.contour.length ? g.contour : [];
        map.getSource('contour').setData({ type: 'FeatureCollection', features: contour });
        const b = etendue(contour.length ? contour : g.features);
        if (b) map.fitBounds(b, { padding: 50, duration: 500 });
      }).catch(() => {});
      await recharger();
    } catch (e) { $('#contenu').innerHTML = `<div class="bloc erreur">Territoire introuvable : ${esc(e.message)}</div>`; }
  }
  window.addEventListener('hashchange', route);
  route();
})();
