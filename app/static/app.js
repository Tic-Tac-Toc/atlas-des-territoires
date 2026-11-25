/* Atlas des territoires — interface */
(() => {
  'use strict';

  // ---------------------------------------------------------------- utilitaires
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
  const fmtVal = (v, f) => {
    if (v == null) return '—';
    if (f === 'eur') return n0(v) + ' €';
    if (f === 'nb') return n0(v);
    if (f === 'dec') return v.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
    return pc(v, f === 'pct2' ? 2 : 1);
  };
  const estInsee = () => /^(insee|plus):/.test(String(S.metric));
  const estElection = () => ['gagnant', 'abstention', 'score'].includes(S.metric);
  const voisinage = () => (S.level === 'com' && estInsee() && S.info ? (S.info.epci ? { level: 'epci', code: S.info.epci, nom: S.info.epci_nom } : { level: 'dep', code: S.info.dep, nom: 'département' }) : null);
  const parCirco = () => S.decoupage === 'circo' && ['fr', 'reg', 'dep'].includes(S.level);
  const DEC_ZONES = { canton: 'Par canton', arr: 'Par arrondissement', epci: 'Par intercommunalité', bassin: 'Par bassin de vie', ze: "Par zone d'emploi", aav: "Par aire d'attraction" };
  const decoupageActif = () => (S.level === 'fr' && S.decoupage === 'region' ? 'region' : ['fr', 'reg', 'dep'].includes(S.level) && (S.decoupage === 'circo' || DEC_ZONES[S.decoupage]) ? S.decoupage : '');
  const suffixeDecoupage = () => (decoupageActif() ? 'decoupage=' + decoupageActif() : '');
  const dateFr = (s) => (s ? s.split('-').reverse().join('/') : '');
  const nomPropre = (prenom, nom) => `${prenom || ''} ${nom || ''}`.trim();
  const lien = (level, code, tab) => `#/${level}/${encodeURIComponent(code)}${tab ? '/' + tab : ''}`;

  async function api(url) {
    const r = await fetch(url);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erreur || `Erreur ${r.status}`);
    return d;
  }

  const NIVEAUX = { fr: 'Pays', reg: 'Région', dep: 'Département', circo: 'Circonscription législative', epci: 'Intercommunalité', com: 'Commune', bv: 'Bureau de vote' };
  const ONGLETS = {
    synthese: 'Fiche', insee: 'Population', elections: 'Élections', elus: 'Élus', comparer: 'Comparer', economie: 'Économie', finances: 'Finances', foncier: 'Foncier', services: 'Services', securite: 'Sécurité', aides: 'Aides', selection: 'Recherche',
  };
  const ONGLETS_PAR_NIVEAU = {
    fr: ['selection', 'synthese', 'comparer', 'insee', 'services', 'securite', 'aides', 'elus', 'elections'],
    reg: ['selection', 'synthese', 'comparer', 'insee', 'services', 'securite', 'economie', 'finances', 'aides', 'elus', 'elections'],
    dep: ['selection', 'synthese', 'comparer', 'insee', 'services', 'securite', 'economie', 'finances', 'aides', 'elus', 'elections'],
    circo: ['selection', 'synthese', 'comparer', 'insee', 'services', 'securite', 'aides', 'elus', 'elections'],
    epci: ['selection', 'synthese', 'comparer', 'insee', 'services', 'securite', 'economie', 'finances', 'aides', 'elus', 'elections'],
    com: ['synthese', 'comparer', 'insee', 'services', 'securite', 'economie', 'finances', 'aides', 'foncier', 'elus', 'elections'],
    bv: ['elections'],
  };
  // Familles d'onglets : un premier rang de familles, un second rang de rubriques quand il y en a plusieurs
  const FAMILLES = [['Fiche', ['synthese']], ['Population', ['insee']], ['Cadre de vie', ['services', 'securite']],
    ['Économie', ['economie', 'finances', 'aides', 'foncier']], ['Politique', ['elus', 'elections']], ['Comparer', ['comparer']]];
  const RUBRIQUES = { services: 'Services et équipements', securite: 'Sécurité et risques', economie: 'Activité', finances: 'Finances locales', aides: "Aides de l'État", foncier: 'Foncier', elus: 'Élus', elections: 'Élections' };
  const TYPES = { pres: 'Présidentielle', legi: 'Législatives', euro: 'Européennes', muni: 'Municipales', regi: 'Régionales', dpmt: 'Départementales', cant: 'Cantonales' };
  const ABR = { pres: 'Prés.', legi: 'Lég.', euro: 'Eur.', muni: 'Mun.', regi: 'Rég.', dpmt: 'Dép.', cant: 'Cant.' };

  const S = {
    level: null, code: null, tab: 'synthese', info: null, elections: [], geo: null,
    election: localStorage.getItem('atlas.election') || null,
    metric: 'aucun', metricAuto: true, cle: null, carte: null, jeton: 0, charts: [], indicateurs: [],
    decoupage: localStorage.getItem('atlas.decoupage') || '', programmes: [], progsActifs: new Set(), progCodes: new Set(), villes: [], indicPlus: [], lieux: new Set(),
  };

  // ---------------------------------------------------------------- carte
  const proto = new pmtiles.Protocol();
  maplibregl.addProtocol('pmtiles', proto.tile);
  const BV_URL = 'pmtiles://https://data-pipeline-open.s3.sbg.io.cloud.ovh.net/reu/reu-france-entiere-2022-06-01-v2.pmtiles';
  const BV_COUCHE = 'repertoire-unique-electoral-polygons';
  const FRANCE = [[-5.4, 41.2], [9.8, 51.3]];
  const VIDE = { type: 'FeatureCollection', features: [] };
  const GRIS = '#dfe2ea';
  // Pictogrammes des programmes (tracés 24×24, dessinés en blanc sur une pastille de la couleur du programme)
  const PICTOS = {
    id_pvd: 'M12 3 3 11h2.5v9h5v-6h3v6h5v-9H21z',
    id_acv: 'M3 21V11h5v10zM9.5 21V4h5v17zM16 21V8h5v13z',
    id_va: 'M12 2 5 12h3l-4 6h6.5v4h3v-4H20l-4-6h3z',
    id_fs: 'M12 3 2.5 10.5h2.5V20h14v-9.5h2.5zM11 12h2v6h-2zM11 8.5h2v2h-2z',
    id_cite: 'M12 4 2 9l10 5 8-4v6h2V9zM6 12.5V16c0 1.5 3 3 6 3s6-1.5 6-3v-3.5l-6 3z',
    id_ami: 'M3 20 9.5 8l3.5 6 2-3 6 9z',
    id_amm: 'M3 6l18-3v1.5L3 7.5zM11 6.5h2V10h4a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-7a1 1 0 0 1 1-1h4zM8 12v4h3v-4zM13 12v4h3v-4z',
    id_habinclus: 'M7 5 1.5 10H3v8h8v-8h1.5zM17 9l-4.5 4H14v5h7v-5h1.5z',
    id_ti: 'M3 21V10l6 4v-4l6 4V5h4v16z',
  };
  const pictoSvg = (cle, couleur, taille = 26) => `<svg xmlns="http://www.w3.org/2000/svg" width="${taille}" height="${taille}" viewBox="0 0 26 26"><circle cx="13" cy="13" r="12" fill="${couleur}" stroke="#fff" stroke-width="1.6"/><g transform="translate(5.2 5) scale(0.65)"><path fill="#fff" fill-rule="evenodd" d="${PICTOS[cle] || PICTOS.id_pvd}"/></g></svg>`;
  const NEUTRE = '#8fa0e0';
  // Fond de carte : tuiles image IGN (léger). Le style est en ligne : la carte est prête sans attendre le réseau.
  const FOND = {
    version: 8,
    glyphs: 'https://data.geopf.fr/annexes/ressources/vectorTiles/fonts/{fontstack}/{range}.pbf',
    sources: { photo: { type: 'raster', tileSize: 256, maxzoom: 19, attribution: '© IGN',
      tiles: ['https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'] },
      ign: { type: 'raster', tileSize: 256, maxzoom: 18, attribution: '© IGN',
      tiles: ['https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'] } },
    layers: [{ id: 'fond', type: 'background', paint: { 'background-color': '#eef0f4' } },
      { id: 'photo', type: 'raster', source: 'photo', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0 } },
      { id: 'ign', type: 'raster', source: 'ign', paint: { 'raster-saturation': -0.85, 'raster-opacity': 0.85, 'raster-fade-duration': 0 } }],
  };

  const map = new maplibregl.Map({
    container: 'map',
    style: FOND,
    bounds: FRANCE, fitBoundsOptions: { padding: 30 }, attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  let carteProte = false;
  // « style.load » et non « load » : on n'attend pas que toutes les tuiles du fond soient arrivées
  const quandCarte = new Promise((res) => {
    const pret = () => { if (carteProte) return; initCouches(); carteProte = true; res(); };
    if (map.isStyleLoaded()) pret(); else { map.once('style.load', pret); map.once('load', pret); }
  });
  map.on('error', (e) => console.warn('carte :', e && e.error && e.error.message));

  function initCouches() {
    const avant = undefined;
    map.addSource('enfants', { type: 'geojson', data: VIDE, generateId: true });
    map.addSource('contour', { type: 'geojson', data: VIDE });
    map.addSource('circos', { type: 'geojson', data: VIDE });
    map.addSource('points', { type: 'geojson', data: VIDE });
    map.addSource('sel', { type: 'geojson', data: VIDE, promoteId: 'code' });
    map.addSource('bv', { type: 'vector', url: BV_URL });
    map.addSource('cadastre', { type: 'vector', url: 'https://openmaptiles.geo.data.gouv.fr/data/cadastre.json' });

    map.addLayer({ id: 'enfants-fill', type: 'fill', source: 'enfants',
      paint: { 'fill-color': ['coalesce', ['get', '_c'], GRIS], 'fill-opacity': 0.74 } }, avant);
    map.addLayer({ id: 'bv-fill', type: 'fill', source: 'bv', 'source-layer': BV_COUCHE, filter: ['==', '1', '0'],
      paint: { 'fill-color': GRIS, 'fill-opacity': 0.72 } }, avant);
    map.addLayer({ id: 'enfants-line', type: 'line', source: 'enfants',
      paint: { 'line-color': '#fff', 'line-width': ['case', ['boolean', ['feature-state', 'survol'], false], 2.5, 0.6],
        'line-opacity': 0.9 } }, avant);
    map.addLayer({ id: 'bv-line', type: 'line', source: 'bv', 'source-layer': BV_COUCHE, filter: ['==', '1', '0'],
      paint: { 'line-color': '#161a26', 'line-width': 0.8, 'line-opacity': 0.45 } });
    map.addLayer({ id: 'bv-sel', type: 'line', source: 'bv', 'source-layer': BV_COUCHE, filter: ['==', '1', '0'],
      paint: { 'line-color': '#161a26', 'line-width': 3 } });
    map.addLayer({ id: 'cad-parcelles', type: 'line', source: 'cadastre', 'source-layer': 'parcelles', minzoom: 14,
      layout: { visibility: 'none' }, paint: { 'line-color': '#b45309', 'line-width': 0.7 } });
    map.addLayer({ id: 'cad-parcelles-fill', type: 'fill', source: 'cadastre', 'source-layer': 'parcelles', minzoom: 14,
      layout: { visibility: 'none' }, paint: { 'fill-color': '#b45309', 'fill-opacity': 0.02 } });
    map.addLayer({ id: 'cad-batiments', type: 'fill', source: 'cadastre', 'source-layer': 'batiments', minzoom: 14,
      layout: { visibility: 'none' }, paint: { 'fill-color': '#78350f', 'fill-opacity': 0.25 } });
    map.addLayer({ id: 'circos-line', type: 'line', source: 'circos',
      paint: { 'line-color': '#161a26', 'line-width': 1.6, 'line-dasharray': [3, 2] } });
    // Résultats d'une recherche : territoires coloriés selon le critère choisi
    map.addLayer({ id: 'sel-fill', type: 'fill', source: 'sel', paint: { 'fill-color': ['coalesce', ['get', '_c'], '#c2410c'], 'fill-opacity': 0.82 } });
    map.addLayer({ id: 'sel-line', type: 'line', source: 'sel', paint: { 'line-color': ['case', ['boolean', ['feature-state', 'survol'], false], '#161a26', '#fff'],
      'line-width': ['case', ['boolean', ['feature-state', 'survol'], false], 2.6, 0.6], 'line-opacity': 0.95 } });
    map.addLayer({ id: 'contour-line', type: 'line', source: 'contour', paint: { 'line-color': '#161a26', 'line-width': 2 } });
    map.addSource('villes', { type: 'geojson', data: VIDE });
    map.addSource('prog', { type: 'geojson', data: VIDE });
    const POLICE = ['Source Sans Pro Semibold'];
    map.addLayer({ id: 'circo-num', type: 'symbol', source: 'enfants', minzoom: 6.5, filter: ['==', ['get', 'level'], 'circo'],
      layout: { 'text-field': ['get', 'num'], 'text-font': ['Source Sans Pro Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 5, 9, 8, 15, 11, 20] },
      paint: { 'text-color': '#161a26', 'text-halo-color': '#fff', 'text-halo-width': 1.6 } });
    map.addLayer({ id: 'prog-zone', type: 'fill', source: 'enfants', filter: ['==', '1', '0'],
      paint: { 'fill-color': '#b45309', 'fill-opacity': 0.32, 'fill-outline-color': '#7c3a06' } });
    // un calque par « rang » : quand une commune relève de plusieurs programmes, les pictogrammes se rangent côte à côte
    [[0, 0], [26, 0], [-26, 0], [0, -26]].forEach((dec, n) => map.addLayer({ id: n ? `prog-${n}` : 'prog', type: 'symbol', source: 'prog', filter: ['==', ['get', 'rang'], n],
      layout: { 'icon-image': ['get', 'icone'], 'icon-offset': dec, 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.62, 8, 0.85, 11, 1.05],
        ...(n ? {} : { 'text-field': ['step', ['zoom'], '', 8.6, ['case', ['==', ['get', 'ville'], 1], '', ['get', 'nom']]], 'text-font': ['Source Sans Pro Regular'], 'text-size': 11.5, 'text-anchor': 'top', 'text-offset': [0, 1.15], 'text-optional': true }) },
      paint: { 'text-color': '#161a26', 'text-halo-color': 'rgba(255,255,255,.95)', 'text-halo-width': 1.6 } }));
    const COUCHES_PROG = ['prog', 'prog-1', 'prog-2', 'prog-3'];
    map.addLayer({ id: 'villes-pt', type: 'circle', source: 'villes', filter: ['!=', ['get', 'prog'], 1],
      paint: { 'circle-radius': ['case', ['<', ['get', 'rang'], 3], 4.5, 3], 'circle-color': '#fff', 'circle-stroke-color': '#161a26', 'circle-stroke-width': 1.6 } });
    map.addLayer({ id: 'villes-nom', type: 'symbol', source: 'villes',
      layout: { 'text-field': ['get', 'nom'], 'text-font': POLICE, 'text-anchor': 'top', 'text-max-width': 8,
        'text-offset': ['case', ['==', ['get', 'prog'], 1], ['literal', [0, 1.0]], ['literal', [0, 0.5]]],
        'text-size': ['case', ['<', ['get', 'rang'], 3], 14.5, 12.5], 'symbol-sort-key': ['get', 'rang'], 'text-padding': 4 },
      paint: { 'text-color': '#161a26', 'text-halo-color': 'rgba(255,255,255,.95)', 'text-halo-width': 1.8 } });
    ['qpv', 'lieux-culture', 'lieux-fs', 'lieux-gares', 'lieux-etabs'].forEach((s) => map.addSource(s, { type: 'geojson', data: VIDE }));
    map.addLayer({ id: 'qpv-fill', type: 'fill', source: 'qpv', paint: { 'fill-color': '#c2255c', 'fill-opacity': 0.28 } }, 'villes-pt');
    map.addLayer({ id: 'qpv-line', type: 'line', source: 'qpv', paint: { 'line-color': '#c2255c', 'line-width': 1.6 } }, 'villes-pt');
    map.addLayer({ id: 'lieux-culture', type: 'circle', source: 'lieux-culture',
      paint: { 'circle-radius': 4.5, 'circle-color': '#7048e8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.2 } });
    map.addLayer({ id: 'lieux-etabs', type: 'circle', source: 'lieux-etabs',
      paint: { 'circle-radius': 4.5, 'circle-color': '#e67700', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.2 } });
    map.addLayer({ id: 'lieux-gares', type: 'circle', source: 'lieux-gares',
      paint: { 'circle-radius': 5.5, 'circle-color': '#161a26', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
    map.addLayer({ id: 'lieux-fs', type: 'circle', source: 'lieux-fs',
      paint: { 'circle-radius': 5.5, 'circle-color': '#1971c2', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
    map.addLayer({ id: 'points', type: 'circle', source: 'points',
      paint: { 'circle-radius': 5, 'circle-color': '#2b4acb', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });

    const bulle = $('#bulle');
    let survol = null;
    let survolSel = null;
    const quitter = () => {
      if (survolSel != null) { map.setFeatureState({ source: 'sel', id: survolSel }, { survol: false }); survolSel = null; }
      if (survol != null) map.setFeatureState({ source: 'enfants', id: survol }, { survol: false });
      survol = null; bulle.hidden = true; map.getCanvas().style.cursor = '';
    };
    const texteValeur = (k) => {
      if (S.metric === 'aucun') return '';
      const v = S.carte && S.carte.valeurs[k];
      if (!v) return `<small>${estInsee() ? 'Donnée non diffusée' : 'Pas de donnée pour ce scrutin'}</small>`;
      if (S.carte.metric === 'insee') return `<small>${esc(S.carte.titre)} : ${fmtVal(v.v, S.carte.format)}</small>`;
      return S.carte.metric === 'gagnant'
        ? `<small>${esc(v.t)} · ${pc(v.v)}</small>`
        : `<small>${esc(S.carte.titre)} : ${pc(v.v)}</small>`;
    };
    map.on('mousemove', 'enfants-fill', (e) => {
      if (surPoint(e.point) || (S.selAffichee && map.queryRenderedFeatures(e.point, { layers: ['sel-fill'] }).length)) return;
      const f = e.features[0];
      if (survol !== f.id) { quitter(); survol = f.id; map.setFeatureState({ source: 'enfants', id: f.id }, { survol: true }); }
      map.getCanvas().style.cursor = 'pointer';
      bulle.innerHTML = `<b>${esc(f.properties.nom)}</b>${texteValeur(f.properties.code)}`;
      bulle.style.left = e.point.x + 'px'; bulle.style.top = e.point.y + 'px'; bulle.hidden = false;
    });
    map.on('mouseleave', 'enfants-fill', quitter);
    const surPoint = (pt) => map.queryRenderedFeatures(pt, { layers: [...COUCHES_PROG, 'villes-pt', 'points', 'lieux-fs', 'lieux-culture', 'lieux-gares', 'lieux-etabs'] }).length > 0;
    const progsIci = (pt) => map.queryRenderedFeatures(pt, { layers: COUCHES_PROG });
    COUCHES_PROG.forEach((couche) => {
      map.on('mousemove', couche, (e) => {
        const fs = progsIci(e.point); if (!fs.length) return;
        map.getCanvas().style.cursor = 'pointer';
        const code = e.features[0].properties.code, ici = fs.filter((f) => f.properties.code === code);
        bulle.innerHTML = `<b>${esc(e.features[0].properties.nom)}</b><small>${[...new Set(ici.map((f) => f.properties.prog))].map(esc).join(' · ')}</small>`;
        bulle.style.left = e.point.x + 'px'; bulle.style.top = e.point.y + 'px'; bulle.hidden = false;
      });
      map.on('mouseleave', couche, quitter);
      map.on('click', couche, (e) => {
        const p = e.features[0].properties;
        const ici = progsIci(e.point).filter((f) => f.properties.code === p.code);
        new maplibregl.Popup({ offset: 14 }).setLngLat(e.features[0].geometry.coordinates).setHTML(
          `<b>${esc(p.nom)}</b><br>${[...new Set(ici.map((f) => f.properties.prog))].map(esc).join('<br>')}<br><a href="${lien('com', p.code)}">Ouvrir la commune →</a>`).addTo(map);
      });
    });
    map.on('mouseenter', 'villes-pt', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('click', 'villes-pt', (e) => {
      if (progsIci(e.point).length) return;
      location.hash = lien('com', e.features[0].properties.code, S.tab);
    });
    map.on('click', 'enfants-fill', (e) => {
      if (surPoint(e.point) || (S.selAffichee && map.queryRenderedFeatures(e.point, { layers: ['sel-fill'] }).length)) return;
      const p = e.features[0].properties;
      if (!NIVEAUX[p.level]) return;  // cantons, bassins de vie… : pas de fiche dédiée
      location.hash = lien(p.level, p.code, ONGLETS_PAR_NIVEAU[p.level].includes(S.tab) ? S.tab : 'synthese');
    });
    map.on('mousemove', 'bv-fill', (e) => {
      const p = e.features[0].properties;
      map.getCanvas().style.cursor = 'pointer';
      bulle.innerHTML = `<b>Bureau ${esc(String(p.numeroBureauVote || '').replace(/^0+/, '') || '0')}</b>${texteValeur(p.codeBureauVote)}`;
      bulle.style.left = e.point.x + 'px'; bulle.style.top = e.point.y + 'px'; bulle.hidden = false;
    });
    map.on('mouseleave', 'bv-fill', quitter);
    map.on('click', 'bv-fill', (e) => {
      if (surPoint(e.point)) return;
      if (map.getLayoutProperty('cad-parcelles', 'visibility') === 'visible' && map.getZoom() >= 15) return;
      location.hash = lien('bv', e.features[0].properties.codeBureauVote, 'elections');
    });
    map.on('click', 'cad-parcelles-fill', (e) => {
      const p = e.features[0].properties;
      new maplibregl.Popup().setLngLat(e.lngLat).setHTML(
        `<b>Parcelle ${esc(p.section || '')} ${esc(p.numero || '')}</b><br>Identifiant : ${esc(p.id || '')}` +
        (p.contenance ? `<br>Contenance : ${n0(p.contenance)} m²` : '')).addTo(map);
    });
    map.on('mousemove', 'sel-fill', (e) => {
      if (surPoint(e.point)) return;
      const p = e.features[0].properties, d = S.selDonnees && S.selDonnees(), l = d && d.lignes.find((x) => x.code === p.code);
      if (survolSel !== p.code) { quitter(); survolSel = p.code; map.setFeatureState({ source: 'sel', id: p.code }, { survol: true }); }
      map.getCanvas().style.cursor = 'pointer';
      bulle.innerHTML = `<b>${esc(p.nom || '')}</b>` + (l ? `<small>${[`${n0(l.population)} habitants`, ...l.v.map((x, i) => (d.colonnes[i].nom === 'Population' || x == null ? null : `${esc(d.colonnes[i].nom)} : ${d.colonnes[i].format === 'bool' ? 'oui' : fmtVal(x, d.colonnes[i].format)}`)).filter(Boolean)].join('<br>')}</small>` : '');
      bulle.style.left = e.point.x + 'px'; bulle.style.top = e.point.y + 'px'; bulle.hidden = false;
    });
    map.on('mouseleave', 'sel-fill', quitter);
    map.on('click', 'sel-fill', (e) => { if (surPoint(e.point)) return; const p = e.features[0].properties; if (NIVEAUX[p.level]) location.hash = lien(p.level, p.code); });
    ['lieux-fs', 'lieux-culture', 'lieux-gares', 'lieux-etabs', 'qpv-fill'].forEach((couche) => {
      map.on('mousemove', couche, (e) => {
        if (couche === 'qpv-fill' && surPoint(e.point)) return;
        const p = e.features[0].properties;
        map.getCanvas().style.cursor = 'pointer';
        bulle.innerHTML = `<b>${esc(p.nom)}</b><small>${esc(couche === 'qpv-fill' ? 'Quartier prioritaire de la politique de la ville' : couche === 'lieux-fs' ? 'France services · ' + (p.detail || '') : p.detail || '')}</small>`;
        bulle.style.left = e.point.x + 'px'; bulle.style.top = e.point.y + 'px'; bulle.hidden = false;
      });
      map.on('mouseleave', couche, quitter);
    });
    map.on('click', 'points', (e) => {
      const p = e.features[0].properties;
      new maplibregl.Popup().setLngLat(e.lngLat).setHTML(`<b>${esc(p.nom)}</b><br><small>${esc(p.adresse || '')}</small>${p.lien ? `<br><a href="${esc(p.lien)}">Ouvrir la fiche →</a>` : ''}`).addTo(map);
    });
  }

  function etendue(features) {
    let b = [180, 90, -180, -90];
    const parcours = (c) => {
      if (typeof c[0] === 'number') { b = [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[0]), Math.max(b[3], c[1])]; } else c.forEach(parcours);
    };
    features.forEach((f) => f.geometry && parcours(f.geometry.coordinates));
    return b[0] > b[2] ? null : [[b[0], b[1]], [b[2], b[3]]];
  }

  function melange(hex, t) { // du blanc cassé vers la couleur
    const de = [246, 247, 251];
    const a = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return '#' + a.map((v, i) => Math.round(de[i] + (v - de[i]) * t).toString(16).padStart(2, '0')).join('');
  }

  /** Calcule la couleur de chaque sous-territoire d'après la réponse /elections/carte. */
  function couleurs(carte) {
    const out = {};
    const vals = carte.valeurs;
    if (carte.metric === 'gagnant') {
      for (const k in vals) out[k] = vals[k].c;
      return { out };
    }
    const base = carte.metric === 'abstention' ? '#5b3fa0' : (carte.couleur || '#2b4acb');
    const tri = Object.values(vals).map((v) => v.v).sort((a, b) => a - b);
    if (!tri.length) return { out, base };
    const q = (p) => tri[Math.min(tri.length - 1, Math.floor(p * (tri.length - 1)))];
    let min = q(0.03), max = q(0.97);
    if (max - min < 0.5) { min = tri[0]; max = tri[tri.length - 1] + 0.01; }
    for (const k in vals) out[k] = melange(base, 0.08 + 0.92 * Math.max(0, Math.min(1, (vals[k].v - min) / (max - min))));
    return { out, base, min, max };
  }

  function legende(carte, ech) {
    const el = $('#legende');
    if (carte && carte.note && !Object.keys(carte.valeurs).length) { el.innerHTML = `<h4>${esc(carte.titre)}</h4><div class="note">${esc(carte.note)}</div>`; el.hidden = false; return; }
    if (!carte || !Object.keys(carte.valeurs).length) { el.hidden = true; return; }
    const el2 = S.elections.find((e) => e.id === S.election);
    let h = `<h4>${esc(carte.metric === 'insee' ? (carte.source || `INSEE ${carte.annee || ''}`) : (el2 ? el2.nom : ''))}</h4>`;
    if (carte.metric === 'insee') {
      h += `${voisinage() ? `<div class="note">${esc(S.info.nom)} parmi les communes de : ${esc(voisinage().nom)}</div>` : ''}<div>${esc(carte.titre)} <span class="muted">(${esc(carte.unite)})</span></div>
        <div class="degrade" style="background:linear-gradient(90deg, ${melange(ech.base, 0.08)}, ${ech.base})"></div>
        <div class="bornes"><span>${fmtVal(ech.min, carte.format)}</span><span>${fmtVal(ech.max, carte.format)}</span></div>`;
    } else if (carte.metric === 'gagnant') {
      h += (carte.legende || []).map((l) => `<div class="ligne"><i class="pastille" style="background:${l.couleur}"></i>${esc(l.nom)}<span class="n">${l.n}</span></div>`).join('');
    } else {
      h += `<div>${esc(carte.titre)} <span class="muted">(${esc(carte.unite)})</span></div>
        <div class="degrade" style="background:linear-gradient(90deg, ${melange(ech.base, 0.08)}, ${ech.base})"></div>
        <div class="bornes"><span>${pc(ech.min)}</span><span>${pc(ech.max)}</span></div>`;
    }
    el.innerHTML = h; el.hidden = false;
  }

  async function majGeometrie(jeton) {
    await quandCarte;
    const geo = S.geo;
    if (jeton !== S.jeton || !geo) return;
    const parBureau = geo.enfant === 'bv';
    map.getSource('enfants').setData(parBureau ? VIDE : { type: 'FeatureCollection', features: geo.features });
    map.getSource('contour').setData({ type: 'FeatureCollection', features: geo.contour || [] });
    const com = parBureau ? S.code.split('_')[0] : null;
    const filtre = parBureau ? ['==', ['slice', ['get', 'codeBureauVote'], 0, 5], com] : ['==', '1', '0'];
    map.setFilter('bv-fill', filtre); map.setFilter('bv-line', filtre);
    map.setFilter('bv-sel', S.level === 'bv' ? ['==', ['get', 'codeBureauVote'], S.code] : ['==', '1', '0']);
    if (S.level !== 'bv') {
      const b = S.level === 'fr' ? FRANCE : etendue(parBureau ? geo.contour : (geo.contour && geo.contour.length && !geo.voisinage ? geo.contour : geo.features));
      if (b) map.fitBounds(b, { padding: { top: 90, bottom: 60, left: 40, right: 40 }, duration: 600, maxZoom: 15 });
    }
    majCirconscriptions();
  }

  async function majCarte() {
    const jeton = S.jeton;
    await quandCarte;
    if (S.level === 'com' && S.geo && !!S.geo.voisinage !== !!voisinage()) return chargerGeo(jeton);  // changer de fond : bureaux de vote ou communes voisines
    if (S.metric === 'aucun' || (!S.election && !estInsee())) {
      S.carte = null; styleCarte(); legende(null); $('#chargement').hidden = true; return;
    }
    $('#chargement').hidden = false;
    try {
      const p = new URLSearchParams({ election: S.election, level: S.level, code: S.code, metric: S.metric });
      if (S.metric === 'score') p.set('cle', S.cle ?? '');
      if (decoupageActif()) p.set('decoupage', decoupageActif());
      const carte = estInsee()
        ? await api(`/api/${S.metric.split(':')[0]}/carte?` + new URLSearchParams({ level: (voisinage() || S).level, code: (voisinage() || S).code, cle: S.metric.split(':')[1], ...(decoupageActif() ? { decoupage: decoupageActif() } : {}) }))
        : await api('/api/elections/carte?' + p);
      if (jeton !== S.jeton) return;
      S.carte = carte;
      const ech = couleurs(carte);
      if (S.geo && S.geo.enfant === 'bv') {
        const paires = Object.entries(ech.out).flat();
        map.setPaintProperty('bv-fill', 'fill-color', paires.length ? ['match', ['get', 'codeBureauVote'], ...paires, GRIS] : GRIS);
      } else if (S.geo) {
        S.geo.features.forEach((f) => { f.properties._c = ech.out[f.properties.code] || null; });
        map.getSource('enfants').setData({ type: 'FeatureCollection', features: S.geo.features });
      }
      styleCarte();
      legende(carte, ech);
    } catch (e) { console.error(e); } finally { $('#chargement').hidden = true; }
  }

  async function majCirconscriptions() {
    const dep = S.level === 'dep' ? S.code : (S.info && S.info.dep);
    const actif = $('#chk-circos').checked && dep;
    map.getSource('circos').setData(actif ? await api('/api/geo/circos/' + dep) : VIDE);
  }
  $('#chk-circos').addEventListener('change', majCirconscriptions);

  // Villes repères : si une ville relève d'un programme affiché, son pictogramme remplace le point blanc
  function dessinerVilles() {
    if (!carteProte) return;
    const feats = (S.villes || []).map((v) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [v.lon, v.lat] },
      properties: { nom: v.nom, code: v.code, rang: v.rang, prog: S.progCodes.has(v.code) ? 1 : 0 } }));
    map.getSource('villes').setData({ type: 'FeatureCollection', features: feats });
  }
  async function majVilles() {
    const jeton = S.jeton;
    await quandCarte;
    let l = [];
    if ($('#chk-villes').checked && !['com', 'bv'].includes(S.level)) l = await api(`/api/reperes/${S.level}/${encodeURIComponent(S.code)}`).catch(() => []);
    if (jeton !== S.jeton) return;
    S.villes = l; dessinerVilles();
  }
  $('#chk-villes').addEventListener('change', majVilles);

  async function chargerPictos() {
    await quandCarte;
    await Promise.all(S.programmes.map((p) => new Promise((res) => {
      if (map.hasImage('picto-' + p.cle)) return res();
      const img = new Image(52, 52);
      img.onload = () => { if (!map.hasImage('picto-' + p.cle)) map.addImage('picto-' + p.cle, img, { pixelRatio: 2 }); res(); };
      img.onerror = () => res();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(pictoSvg(p.cle, p.couleur, 52));
    })));
  }

  async function majProgrammes() {
    const jeton = S.jeton;
    await quandCarte; await S.pictosPrets;
    const actifs = S.programmes.filter((p) => S.progsActifs.has(p.cle));
    const rep = await Promise.all(actifs.map((p) => api(`/api/programmes/points/${S.level}/${encodeURIComponent(S.code)}?prog=${p.cle}`).catch(() => null)));
    if (jeton !== S.jeton) return;
    const parCommune = {}, zones = new Set();
    document.querySelectorAll('small[data-k]').forEach((el) => { el.textContent = ''; });
    const villes = new Set((S.villes || []).map((v) => v.code));
    actifs.forEach((p, i) => {
      const d = rep[i]; if (!d) return;
      document.querySelectorAll(`small[data-k="${p.cle}"]`).forEach((el) => { el.textContent = nf.format(d.points.length); });
      if (p.type === 'zone') { d.points.forEach((pt) => zones.add(pt.code)); return; }
      d.points.forEach((pt) => { (parCommune[pt.code] = parCommune[pt.code] || { pt, progs: [] }).progs.push(p); });
    });
    const feats = [];
    Object.values(parCommune).forEach(({ pt, progs }) => progs.slice(0, 4).forEach((p, rang) => feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [pt.lon, pt.lat] },
      properties: { nom: pt.nom, code: pt.code, prog: p.nom, icone: 'picto-' + p.cle, rang, ville: villes.has(pt.code) ? 1 : 0 } })));
    S.progCodes = new Set(Object.keys(parCommune));
    map.getSource('prog').setData({ type: 'FeatureCollection', features: feats });
    map.setFilter('prog-zone', zones.size && S.geo && S.geo.enfant === 'com' ? ['in', ['get', 'code'], ['literal', [...zones]]] : ['==', '1', '0']);
    const tz = S.programmes.find((p) => p.type === 'zone' && S.progsActifs.has(p.cle));
    $('#note-zone').hidden = !(tz && !(S.geo && S.geo.enfant === 'com'));
    dessinerVilles();
  }
  const LIEUX = { fs: ['lieux-fs', 'points', 'couche=fs'], culture: ['lieux-culture', 'points', 'couche=culture'], gares: ['lieux-gares', 'points', 'couche=gares'], etabs: ['lieux-etabs', 'points', 'couche=etabs'], qpv: ['qpv', 'qpv', ''] };
  async function majLieux() {
    const jeton = S.jeton;
    await quandCarte;
    await Promise.all(Object.entries(LIEUX).map(async ([k, [source, route, param]]) => {
      let data = VIDE;
      if (S.lieux.has(k) && S.level !== 'bv') data = await api(`/api/plus/${route}/${S.level}/${encodeURIComponent(S.code)}?${param}`).catch(() => VIDE);
      if (jeton === S.jeton) map.getSource(source).setData(data);
    }));
  }
  document.addEventListener('change', (e) => {
    const k = e.target.dataset && e.target.dataset.lieu; if (!k) return;
    if (e.target.checked) S.lieux.add(k); else S.lieux.delete(k);
    document.querySelectorAll(`input[data-lieu="${k}"]`).forEach((c) => { c.checked = e.target.checked; });
    majLieux();
  });
  const caseLieu = (k, texte) => `<label class="check mini"><input type="checkbox" data-lieu="${k}" ${S.lieux.has(k) ? 'checked' : ''}> ${texte}</label>`;
  function cartographier(cle) {
    S.metric = cle; S.metricAuto = false; rendreSelecteurs(); $('#sel-metric').value = S.metric; majCarte();
  }
  S.pictosPrets = api('/api/programmes').then((l) => {
    S.programmes = l;
    $('#liste-programmes').innerHTML = l.map((p) => `<label class="check"><input type="checkbox" data-prog="${p.cle}">${pictoSvg(p.cle, p.couleur, 18)}<span>${esc(p.nom)}</span><small data-k="${p.cle}"></small></label>`).join('') || '<span class="muted">Aucun programme chargé</span>';
    return chargerPictos();
  }).catch(() => {});
  // Les cases « Voir sur la carte » (fiche) et celles des calques pilotent le même état
  document.addEventListener('change', (e) => {
    const k = e.target.dataset && e.target.dataset.prog; if (!k) return;
    if (e.target.checked) S.progsActifs.add(k); else S.progsActifs.delete(k);
    document.querySelectorAll(`input[data-prog="${k}"]`).forEach((c) => { c.checked = e.target.checked; });
    majProgrammes();
  });

  const opaciteFill = () => (S.metric === 'aucun' ? 0.14 : !$('#chk-fond').checked ? 0 : $('#sel-fond').value === 'photo' ? 0.5 : 0.74);
  /** Applique l'apparence des polygones selon la donnée affichée et le fond choisi. */
  function styleCarte() {
    if (!carteProte) return;
    const neutre = S.metric === 'aucun' || !S.carte;
    const sombre = neutre || $('#sel-fond').value === 'clair';
    map.setPaintProperty('enfants-fill', 'fill-color', neutre ? NEUTRE : ['coalesce', ['get', '_c'], GRIS]);
    if (neutre) map.setPaintProperty('bv-fill', 'fill-color', NEUTRE);
    map.setPaintProperty('enfants-fill', 'fill-opacity', opaciteFill());
    map.setPaintProperty('bv-fill', 'fill-opacity', opaciteFill());
    map.setPaintProperty('enfants-line', 'line-color', sombre ? '#34407a' : '#fff');
    map.setPaintProperty('enfants-line', 'line-opacity', sombre ? 0.6 : 0.9);
  }
  $('#sel-fond').addEventListener('change', async (e) => {
    await quandCarte;
    map.setLayoutProperty('ign', 'visibility', e.target.value === 'plan' ? 'visible' : 'none');
    map.setLayoutProperty('photo', 'visibility', e.target.value === 'photo' ? 'visible' : 'none');
    styleCarte();
  });
  $('#btn-calques').addEventListener('click', (e) => {
    const ouvert = e.currentTarget.getAttribute('aria-expanded') !== 'true';
    e.currentTarget.setAttribute('aria-expanded', String(ouvert));
    $('#calques-corps').hidden = !ouvert;
  });
  document.addEventListener('click', (e) => {  // un clic ailleurs referme les calques
    if (!e.target.closest('#calques') && !$('#calques-corps').hidden) { $('#btn-calques').setAttribute('aria-expanded', 'false'); $('#calques-corps').hidden = true; }
  });
  $('#btn-panneau').addEventListener('click', () => {
    document.querySelector('main').classList.toggle('panneau-masque');
    setTimeout(() => map.resize(), 230);
  });

  async function chargerGeo(jeton) {
    $('#chargement').hidden = false;
    const s = suffixeDecoupage();
    const v = voisinage();
    const geo = await api(v ? `/api/geo/${v.level}/${encodeURIComponent(v.code)}` : `/api/geo/${S.level}/${encodeURIComponent(S.code)}${s ? '?' + s : ''}`);
    if (jeton !== S.jeton) return;
    if (v) { geo.voisinage = v; geo.contour = geo.features.filter((f) => f.properties.code === S.code); }
    S.geo = geo;
    await majGeometrie(jeton);
    if (S.progsActifs.size) majProgrammes();
    await majCarte();
  }
  $('#sel-decoupage').addEventListener('change', (e) => {
    S.decoupage = e.target.value; localStorage.setItem('atlas.decoupage', S.decoupage);
    S.carte = null;
    chargerGeo(S.jeton).catch((err) => { console.error(err); $('#chargement').hidden = true; });
  });
  $('#chk-cadastre').addEventListener('change', (e) => {
    const v = e.target.checked ? 'visible' : 'none';
    ['cad-parcelles', 'cad-parcelles-fill', 'cad-batiments'].forEach((l) => map.setLayoutProperty(l, 'visibility', v));
    if (e.target.checked && map.getZoom() < 14.5) map.easeTo({ zoom: 15 });
  });
  $('#chk-fond').addEventListener('change', (e) => {
    styleCarte();
  });

  // ---------------------------------------------------------------- recherche
  const champ = $('#q'), sugg = $('#suggestions');
  let tempo, actif = -1, propositions = [];
  const fermer = () => { sugg.hidden = true; actif = -1; };
  const choisir = (r) => { champ.value = ''; fermer(); location.hash = lien(r.level, r.code, ONGLETS_PAR_NIVEAU[r.level].includes(S.tab) ? S.tab : 'synthese'); };
  champ.addEventListener('input', () => {
    clearTimeout(tempo);
    const v = champ.value.trim();
    if (v.length < 2) return fermer();
    tempo = setTimeout(async () => {
      propositions = await api('/api/recherche?q=' + encodeURIComponent(v));
      sugg.innerHTML = propositions.length
        ? propositions.map((r, i) => `<li data-i="${i}"><span>${esc(r.nom)}</span><small>${esc(r.detail)}</small></li>`).join('')
        : '<li class="muted">Aucun territoire trouvé</li>';
      sugg.hidden = false; actif = -1;
    }, 140);
  });
  champ.addEventListener('keydown', (e) => {
    if (sugg.hidden || !propositions.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      actif = (actif + (e.key === 'ArrowDown' ? 1 : -1) + propositions.length) % propositions.length;
      [...sugg.children].forEach((li, i) => li.classList.toggle('actif', i === actif));
    } else if (e.key === 'Enter') { choisir(propositions[Math.max(actif, 0)]); } else if (e.key === 'Escape') fermer();
  });
  sugg.addEventListener('mousedown', (e) => { const li = e.target.closest('li[data-i]'); if (li) choisir(propositions[+li.dataset.i]); });
  champ.addEventListener('blur', () => setTimeout(fermer, 150));

  // ---------------------------------------------------------------- en-tête du panneau
  function rendreEntete() {
    const i = S.info;
    $('#fil').innerHTML = (i.parents || []).map((p) => `<a href="${lien(p.level, p.code, ONGLETS_PAR_NIVEAU[p.level].includes(S.tab) ? S.tab : 'synthese')}">${esc(p.nom)}</a><span class="sep">›</span>`).join('');
    $('#titre').innerHTML = `<div class="niveau">${NIVEAUX[i.level]}${i.level === 'com' || i.level === 'dep' ? ' · ' + esc(i.code) : ''}</div><h1>${esc(i.nom)}</h1>`;
    const k = [];
    const pop = i.population ?? i.population_approx;
    if (pop != null) k.push([n0(pop), i.population_approx != null ? 'habitants (env.)' : 'habitants']);
    if (i.surface) k.push([n0(i.surface) + ' km²', 'superficie']);
    if (i.population && i.surface) k.push([n0(i.population / i.surface), 'hab./km²']);
    if (i.nb_communes) k.push([n0(i.nb_communes), 'communes']);
    if (i.nb_epci) k.push([n0(i.nb_epci), 'intercommunalités']);
    if (i.nb_circos) k.push([n0(i.nb_circos), 'circonscriptions']);
    if (i.nb_bv) k.push([n0(i.nb_bv), 'bureaux de vote']);
    if (i.codes_postaux) k.push([esc(i.codes_postaux.split(',').slice(0, 2).join(', ')), 'code postal']);
    $('#kpis').innerHTML = k.map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join('');
    rendreOnglets();
    document.title = `${i.nom} — Atlas des territoires`;
    majLienFiche();
  }
  function rendreOnglets() {
    const dispo = ONGLETS_PAR_NIVEAU[S.level] || [];
    const familles = FAMILLES.map(([nom, tabs]) => [nom, tabs.filter((t) => dispo.includes(t))]).filter(([, tabs]) => tabs.length);
    const active = familles.find(([, tabs]) => tabs.includes(S.tab));
    $('#tabs').innerHTML = familles.map(([nom, tabs]) => `<button role="tab" data-t="${tabs.includes(S.tab) ? S.tab : tabs[0]}" class="${active && active[0] === nom ? 'actif' : ''}">${nom}</button>`).join('');
    const sous = $('#sous-tabs');
    sous.hidden = !(active && active[1].length > 1);
    sous.innerHTML = sous.hidden ? '' : active[1].map((t) => `<button data-t="${t}" class="${t === S.tab ? 'actif' : ''}">${RUBRIQUES[t] || ONGLETS[t]}</button>`).join('');
  }
  function majBoutonComparer() {
    const b = $('#btn-comparer'); if (!b) return;
    const n = lireComparaison().filter((t) => !(t.level === S.level && t.code === S.code)).length;
    b.hidden = S.level === 'bv';
    b.href = lien(S.level === 'bv' ? 'com' : S.level, S.code, 'comparer');
    b.innerHTML = `Comparer${n ? ` <span class="pastille-n">${n + 1}</span>` : ''}`;
    b.classList.toggle('actif', S.tab === 'comparer');
  }
  function majLienFiche() {
    majBoutonComparer();
    const b = $('#btn-fiche');
    const t = S.level === 'bv' ? { level: 'com', code: S.code.split('_')[0] } : { level: S.level, code: S.code };
    b.href = '/fiche?' + new URLSearchParams({ ...t, ...(S.election ? { election: S.election } : {}) });
    const zs = ['com', 'bv'].includes(S.level) && S.info ? { level: 'dep', code: S.info.dep } : { level: S.level, code: S.code };
    $('#btn-selection').href = lien(zs.level, zs.code, 'selection');
    $('#btn-selection').classList.toggle('actif', S.tab === 'selection');
    const lc = $('#lien-campagne');
    const urlCampagne = S.level === 'bv' ? `/campagne#/com/${S.code.split('_')[0]}` : ['com', 'circo', 'epci', 'dep'].includes(S.level) ? `/campagne#/${S.level}/${encodeURIComponent(S.code)}` : '/campagne';
    if (lc) lc.href = urlCampagne;
    $('#btn-campagne').href = urlCampagne;
    $('#btn-note').href = '/fiche?' + new URLSearchParams({ ...t, mode: 'note' });
  }
  ['#tabs', '#sous-tabs'].forEach((s) => $(s).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) location.hash = lien(S.level, S.code, b.dataset.t); }));

  function rendreSelecteurs() {
    const sel = $('#sel-election');
    const groupes = {};
    S.elections.forEach((e) => { (groupes[e.annee] = groupes[e.annee] || []).push(e); });
    sel.innerHTML = Object.keys(groupes).sort((a, b) => b - a).map((a) =>
      `<optgroup label="${a}">${groupes[a].map((e) => `<option value="${e.id}" ${e.id === S.election ? 'selected' : ''}>${esc(e.nom)}</option>`).join('')}</optgroup>`).join('');
    const zones = Object.entries(DEC_ZONES);
    const dec = { fr: [['', 'Par département'], ['region', 'Par région'], ['circo', 'Par circonscription'], ...zones], reg: [['', 'Par département'], ['circo', 'Par circonscription'], ...zones], dep: [['', 'Par commune'], ['circo', 'Par circonscription'], ...zones] }[S.level];
    $('#sel-decoupage').hidden = !dec;
    if (dec) $('#sel-decoupage').innerHTML = dec.map(([v, l]) => `<option value="${v}" ${v === decoupageActif() ? 'selected' : ''}>${l}</option>`).join('');
    const m = $('#sel-metric');
    const insee = S.level === 'bv' ? [] : S.indicateurs;
    m.innerHTML = '<option value="aucun">Limites et repères</option>' +
      (insee.length ? `<optgroup label="Population et société (INSEE)">${insee.map((i) => `<option value="insee:${i.cle}">${esc(i.nom)}</option>`).join('')}</optgroup>` : '') +
      (insee.length ? [...new Set(S.indicPlus.map((i) => i.groupe || 'Services, sécurité, économie'))].map((g) => `<optgroup label="${esc(g)}">${S.indicPlus.filter((i) => (i.groupe || 'Services, sécurité, économie') === g).map((i) => `<option value="plus:${i.cle}">${esc(i.nom)}</option>`).join('')}</optgroup>`).join('') : '') +
      (S.elections.length ? `<optgroup label="Élections"><option value="gagnant">Candidat ou nuance en tête</option><option value="abstention">Abstention</option>` +
        (S.metric === 'score' ? `<option value="score" selected>Score : ${esc(S.cleNom || S.cle)}</option>` : '') + '</optgroup>' : '');
    m.value = S.metric;
    sel.hidden = !estElection();
  }
  $('#sel-election').addEventListener('change', (e) => changerElection(e.target.value));
  $('#sel-metric').addEventListener('change', (e) => { S.metric = e.target.value; S.metricAuto = S.metric === 'aucun'; if (S.metric !== 'score') S.cle = null; rendreSelecteurs(); majCarte(); if (S.tab === 'elections') rendreOnglet(); });

  function changerElection(id) {
    S.election = id; localStorage.setItem('atlas.election', id);
    majLienFiche();
    if (estElection() || S.tab === 'elections') S.metric = 'gagnant';
    S.cle = null;
    rendreSelecteurs(); majCarte();
    if (['elections', 'synthese', 'comparer'].includes(S.tab)) rendreOnglet();
  }

  // ---------------------------------------------------------------- onglets
  const contenu = $('#contenu');
  const bloc = (titre, html, extra = '') => `<div class="bloc"><h3><span>${titre}</span>${extra}</h3>${html}</div>`;
  const attente = '<div class="vide">Chargement…</div>';
  function nettoyerGraphiques() { S.charts.forEach((c) => c.destroy()); S.charts = []; }
  function graphique(canvas, config) { const c = new Chart(canvas, config); S.charts.push(c); return c; }
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.font.size = 11.5;
  Chart.defaults.color = '#667085';

  function tableResultats(r, max) {
    const cs = max ? r.candidats.slice(0, max) : r.candidats;
    const top = Math.max(...r.candidats.map((c) => c.pct_exprimes || 0), 1);
    return `<table class="res">${cs.map((c) => `
      <tr data-cle="${esc(c.cle)}" data-nom="${esc(c.nom)}" class="${S.metric === 'score' && S.cle === c.cle ? 'actif' : ''}" title="Afficher ce score sur la carte">
        <td><div class="nom"><i class="pastille" style="background:${c.couleur}"></i>${esc(c.nom)}
          ${r.mode === 'label' && c.nuance ? `<span class="nu">${esc(c.nuance)}</span>` : ''}</div>
          <div class="barre"><i style="width:${(100 * (c.pct_exprimes || 0) / top).toFixed(1)}%;background:${c.couleur}"></i></div></td>
        <td class="num"><b>${pc(c.pct_exprimes, 2)}</b></td>
        <td class="num muted">${n0(c.voix)}</td>
      </tr>`).join('')}</table>`;
  }
  function brancherTable(racine) {
    racine.querySelectorAll('table.res tr[data-cle]').forEach((tr) => tr.addEventListener('click', () => {
      S.metric = 'score'; S.metricAuto = false; S.cle = tr.dataset.cle; S.cleNom = tr.dataset.nom;
      rendreSelecteurs(); majCarte();
      racine.querySelectorAll('table.res tr').forEach((x) => x.classList.toggle('actif', x === tr));
    }));
  }

  async function ongletSynthese(jeton) {
    contenu.innerHTML = attente;
    const der = (type) => S.elections.find((e) => e.type === type && e.tour === 1);
    const scrutinsCles = [der('pres'), der('legi'), S.level === 'com' ? der('muni') : null].filter(Boolean);
    const [insee, ...resCles] = await Promise.all([
      api(`/api/insee/${S.level}/${S.code}`).catch(() => null),
      ...scrutinsCles.map((e) => api(`/api/elections/resultats?election=${e.id}&level=${S.level}&code=${S.code}`).catch(() => null)),
    ]);
    const synPlus = S.level === 'fr' ? null : await api(`/api/plus/synthese/${S.level}/${encodeURIComponent(S.code)}`).catch(() => null);
    const [elus, anct, enfants, res] = await Promise.all([
      api(`/api/elus/${S.level}/${S.code}`).catch(() => ({ groupes: [] })),
      api(`/api/anct/${S.level}/${S.code}`).catch(() => ({ programmes: [] })),
      api(`/api/enfants/${S.level}/${S.code}`).catch(() => ({})),
      S.election ? api(`/api/elections/resultats?election=${S.election}&level=${S.level}&code=${S.code}`).catch(() => null) : null,
    ]);
    if (jeton !== S.jeton) return;
    let h = '';
    // L'essentiel : quelques faits rédigés, pour préparer un déplacement
    const faits = [], politique = [];
    const fr = S.level !== 'fr';
    const cle = (k) => (insee && !insee.vide ? insee.cles.find((x) => x.cle === k) : null);
    const pop = S.info.population ?? S.info.population_approx;
    if (pop != null) {
      const e = insee && insee.evolution;
      const tendance = !e ? '' : `, population ${e.taux > 0.3 ? 'en hausse' : e.taux < -0.3 ? 'en baisse' : 'stable'} (${e.taux >= 0 ? '+' : '−'}${pc(Math.abs(e.taux), 2)} par an depuis ${e.de})`;
      faits.push(`<b>${n0(pop)} habitants</b>${S.info.nb_communes > 1 ? ` dans ${n0(S.info.nb_communes)} communes` : ''}${tendance}.`);
    }
    const sen = cle('seniors');
    if (sen && fr && Math.abs(sen.valeur - sen.france) >= 2) faits.push(`Population <b>plus ${sen.valeur > sen.france ? 'âgée' : 'jeune'}</b> que la moyenne : ${pc(sen.valeur)} de 65 ans et plus (France ${pc(sen.france)}).`);
    const rev = cle('revenu'), pau = cle('pauvrete');
    if (rev) faits.push(`Niveau de vie médian de <b>${n0(rev.valeur)} €</b>${fr && rev.france ? `, ${rev.valeur >= rev.france ? 'supérieur' : 'inférieur'} de ${n0(Math.abs(rev.valeur - rev.france))} € à la moyenne nationale` : ''}${pau ? ` ; ${pc(pau.valeur)} de pauvreté${fr ? ` (France ${pc(pau.france)})` : ''}` : ''}.`);
    const cho = cle('chomage');
    if (cho) faits.push(`Chômage au sens du recensement : <b>${pc(cho.valeur)}</b>${fr ? ` (France ${pc(cho.france)})` : ''}.`);
    const con = cle('concentration');
    if (con && fr && con.valeur >= 125) faits.push(`<b>Pôle d'emploi</b> : ${n0(con.valeur)} emplois pour 100 actifs résidents.`);
    if (con && fr && con.valeur <= 65) faits.push(`<b>Territoire résidentiel</b> : ${n0(con.valeur)} emplois pour 100 actifs résidents, beaucoup travaillent ailleurs.`);
    const vac = cle('vacance');
    if (vac && fr && vac.valeur - vac.france >= 3) faits.push(`Vacance élevée : <b>${pc(vac.valeur)}</b> de logements vacants (France ${pc(vac.france)}).`);
    resCles.forEach((r) => {
      if (!r || r.vide || !r.candidats.length) return;
      const [a, b] = r.candidats;
      const nom = (x) => esc(x.nom.length > 46 ? x.nom.slice(0, 45) + '…' : x.nom) + (r.mode === 'label' && x.nuance ? ` (${esc(x.nuance)})` : '');
      politique.push(`${esc(r.nom.replace(' — 1er tour', ''))}, 1er tour : <b>${nom(a)}</b> en tête avec ${pc(a.pct_exprimes)}${b ? `, devant ${nom(b)} (${pc(b.pct_exprimes)})` : ''} ; participation ${pc(100 * r.general.votants / r.general.inscrits)}.`);
    });
    if (anct.programmes.length && S.level === 'com') faits.push(`Commune concernée par : ${anct.programmes.map((p) => `<b>${esc(p.nom)}</b>`).join(', ')}.`);
    if (faits.length) h += bloc("Carte d'identité", `<ul class="essentiel">${faits.map((f) => `<li>${f}</li>`).join('')}</ul>`);
    const saillants = faitsSaillants(insee, synPlus);
    if (saillants.length) {
      h += bloc('Ce qui distingue ce territoire', `<div class="saillants">${saillants.map((s) => `<div class="saillant ${s.carte && cartoPossible() ? 'clic' : ''}" ${s.carte && cartoPossible() ? `data-metric="${s.carte}" title="Afficher sur la carte"` : ''}>
          <span class="fleche ${s.sens}">${s.sens === 'haut' ? '▲' : '▼'}</span><div><b>${esc(s.nom)}</b>
          <span>${s.valeur} <em>contre ${s.france} en France</em></span><small>${s.ecart}</small></div></div>`).join('')}</div>
        <div class="source">Les écarts les plus marqués avec la moyenne nationale, parmi une trentaine d'indicateurs. Un écart n'est ni bon ni mauvais en soi.</div>`,
        cartoPossible() ? '<small class="muted">cliquez pour cartographier</small>' : '');
    }
    const cles = elus.groupes.filter((g) => g.elus.length <= 4).slice(0, 6);
    if (cles.length) {
      h += bloc('Qui représente ce territoire', cles.map((g) => g.elus.map((e) => carteElu(e, g.titre)).join('')).join('') +
        `<div class="plus"><a href="${lien(S.level, S.code, 'elus')}">Tous les élus →</a></div>`);
    }
    if (S.level !== 'fr') {
      const dejaCmp = lireComparaison();
      const cibles = [...(S.info.parents || [])].reverse().filter((p) => !dejaCmp.some((t) => t.level === p.level && t.code === p.code)).slice(0, 4);
      h += `<div class="bloc encart-cmp"><div><b>Comparer ${esc(S.info.nom)}</b><span>Population, niveau de vie, emploi, votes : jusqu'à quatre territoires côte à côte.</span></div>
        <div class="liste-liens">${cibles.map((p) => `<a href="#" data-cmp='${esc(JSON.stringify({ level: p.level, code: p.code, nom: p.nom }))}'>avec ${esc(p.nom)}</a>`).join('')}
        <a href="${lien(S.level, S.code, 'comparer')}" class="fort">Choisir un territoire →</a></div></div>`;
    }
    if (politique.length) {
      h += bloc('Vie politique', `<ul class="politique">${politique.map((f) => `<li>${f}</li>`).join('')}</ul>
        <div class="plus"><a href="${lien(S.level, S.code, 'elections')}">Résultats détaillés et carte électorale →</a></div>`);
    }
    if (anct.programmes.length) {
      const surCarte = Object.fromEntries(S.programmes.map((p) => [p.cle, p]));
      h += bloc("Programmes de l'ANCT", `<div class="progs">${anct.programmes.map((p) => {
        const c = surCarte[p.cle];
        return `<div class="prog-tuile">
          <div class="prog-tete">${c ? pictoSvg(p.cle, c.couleur, 22) : '<span class="prog-puce"></span>'}<div><b>${S.level === 'com' ? '' : n0(p.n) + ' '}</b>${esc(p.nom)}</div></div>
          ${c ? `<label class="check"><input type="checkbox" data-prog="${p.cle}" ${S.progsActifs.has(p.cle) ? 'checked' : ''}> Voir sur la carte</label>` : ''}
          ${p.communes && S.level !== 'com' && p.communes.length <= 60 ? `<details><summary>Liste des communes</summary><div class="liste-liens" style="margin-top:6px">${p.communes.map((x) => `<a href="${lien('com', x.code)}">${esc(x.nom)}</a>`).join('')}</div></details>` : ''}
        </div>`;
      }).join('')}</div><div class="source">Fichier ANCT ${esc(anct.millesime || '')} repris de votre ancien tableau de bord — à actualiser.</div>`);
    }
    const liens = (titre, liste, level) => (liste && liste.length ? bloc(titre, `<div class="liste-liens">${liste.map((x) => `<a href="${lien(level, x.code)}">${esc(x.nom)}</a>`).join('')}</div>`) : '');
    h += liens('Régions', enfants.regions, 'reg');
    h += liens('Départements', (enfants.departements || []).map((d) => ({ code: d.code, nom: `${d.code} · ${d.nom}` })), 'dep');
    h += liens('Circonscriptions législatives', (enfants.circos || []).map((c) => ({ code: c.code, nom: c.nom.split(' — ')[0] })), 'circo');
    h += liens('Intercommunalités', enfants.epcis, 'epci');
    h += liens(S.level === 'dep' ? 'Principales communes' : 'Communes', enfants.communes, 'com');
    if (S.level === 'com') {
      const i = S.info;
      h += bloc('Rattachements', `<div class="liste-liens">
        ${i.epci ? `<a href="${lien('epci', i.epci)}">${esc(i.epci_nom)}</a>` : ''}
        ${i.circos.map((c) => `<a href="${lien('circo', c.code)}">${esc(c.nom)}</a>`).join('')}</div>`);
    }
    contenu.innerHTML = h || '<div class="vide">Aucune information disponible.</div>';
    brancherTable(contenu);
    contenu.querySelectorAll('.saillant.clic').forEach((el) => el.addEventListener('click', () => cartographier(el.dataset.metric)));
    contenu.querySelectorAll('[data-cmp]').forEach((el) => el.addEventListener('click', (e) => {
      e.preventDefault();
      const t = JSON.parse(el.dataset.cmp);
      ecrireComparaison([...lireComparaison().filter((x) => !(x.level === t.level && x.code === t.code)), t].slice(-3));
      location.hash = lien(S.level, S.code, 'comparer');
    }));
  }

  // Les indicateurs qui s'écartent le plus de la moyenne nationale (INSEE + base annexe)
  function faitsSaillants(insee, syn) {
    const cand = [];
    const inseeCarto = new Set(S.indicateurs.map((i) => i.cle)), plusCarto = new Set(S.indicPlus.map((i) => i.cle));
    if (insee && !insee.vide) insee.cles.forEach((k) => cand.push({ nom: k.nom, v: k.valeur, f: k.france, fmt: (x) => fmtVal(x, k.format), pct: k.format !== 'eur' && k.format !== 'nb', carte: inseeCarto.has(k.cle) ? 'insee:' + k.cle : null }));
    if (syn) syn.indicateurs.filter((k) => k.cle !== 'hlm').forEach((k) => cand.push({ nom: k.nom, v: k.valeur, f: k.france, fmt: (x) => fmtSyn(x, k.format), pct: k.format === 'pct', carte: plusCarto.has(k.cle) ? 'plus:' + k.cle : null }));
    return cand.filter((c) => c.v != null && c.f != null && c.f > 0 && c.v >= 0).map((c) => {
      const ratio = c.v / c.f, pts = c.v - c.f;
      // pour les pourcentages, un écart en points compte autant qu'un écart relatif (2 % contre 1 % n'est pas un fait marquant)
      const score = c.pct ? Math.min(Math.abs(Math.log(Math.max(ratio, 0.05))), Math.abs(pts) / 8) : Math.abs(Math.log(Math.max(ratio, 0.05)));
      const ecart = c.pct ? `${pts >= 0 ? '+' : '−'}${Math.abs(pts).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} point${Math.abs(pts) >= 2 ? 's' : ''}`
        : ratio >= 1.5 ? `${ratio.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} fois la moyenne nationale` : `${ratio >= 1 ? '+' : '−'}${Math.abs(100 * (ratio - 1)).toFixed(0)} % par rapport à la France`;
      return { nom: c.nom, valeur: c.fmt(c.v), france: c.fmt(c.f), ecart, score, sens: ratio >= 1 ? 'haut' : 'bas', carte: c.carte };
    }).filter((c) => c.score >= 0.22).sort((a, b) => b.score - a.score).slice(0, 6);
  }

  function carteElu(e, titre) {
    const detail = [titre && !e.fonction ? titre : null, e.fonction, e.canton && `Canton de ${e.canton}`, e.section, e.circo_nom, e.departement, e.region]
      .filter(Boolean).join(' · ');
    const commune = e.commune ? (e.commune_code ? `<a href="${lien('com', e.commune_code)}">${esc(e.commune)}</a>` : esc(e.commune)) : '';
    return `<div class="elu"><div class="qui"><b>${esc(nomPropre(e.prenom, e.nom))}</b>
      ${e.nuance ? `<span class="tag" style="background:${e.couleur}" title="${esc(e.nuance_nom)} (${esc(e.nuance_source || 'nuance aux législatives 2024')})">${esc(e.nuance)}</span>` : ''}
      <small>${[commune, esc(detail)].filter(Boolean).join(' · ')}</small>
      ${e.csp ? `<small>${esc(e.csp)}${e.naissance ? ` · né${e.sexe === 'F' ? 'e' : ''} en ${esc(e.naissance.slice(0, 4))}` : ''}</small>` : ''}</div>
      <div class="cote">${e.debut ? 'depuis ' + esc(dateFr(e.debut_fonction || e.debut).slice(3)) : ''}${e.population ? `<br>${n0(e.population)} hab.` : ''}</div></div>`;
  }

  async function ongletElus(jeton) {
    contenu.innerHTML = attente;
    const d = await api(`/api/elus/${S.level}/${S.code}`);
    if (jeton !== S.jeton) return;
    contenu.innerHTML = d.groupes.map((g) => {
      const cartes = g.elus.map((e) => carteElu(e));
      const corps = cartes.length > 12
        ? cartes.slice(0, 8).join('') + `<details><summary class="plus">Afficher les ${cartes.length - 8} autres</summary>${cartes.slice(8).join('')}</details>`
        : cartes.join('');
      return bloc(esc(g.titre), corps, `<small class="muted">${g.elus.length > 1 ? g.elus.length : ''}</small>`);
    }).join('') + `<div class="source">Source : ${esc(d.source)}. Le RNE ne publie pas l'étiquette politique ; celle des députés est déduite des législatives 2024.</div>`
      || '<div class="vide">Aucun élu trouvé.</div>';
  }

  async function ongletElections(jeton) {
    if (!S.election) { contenu.innerHTML = '<div class="vide">Aucun scrutin disponible pour ce territoire.</div>'; return; }
    contenu.innerHTML = attente;
    const [res, hist, bureaux] = await Promise.all([
      api(`/api/elections/resultats?election=${S.election}&level=${S.level}&code=${S.code}`),
      api(`/api/elections/historique?level=${S.level}&code=${S.code}`),
      S.level === 'com' ? api(`/api/elections/bureaux?election=${S.election}&code=${S.code}`) : null,
    ]);
    if (jeton !== S.jeton) return;
    let h = '';
    if (res.vide) {
      h += bloc('Résultats', '<div class="vide">Pas de résultat pour ce scrutin sur ce territoire.</div>');
    } else {
      const g = res.general;
      h += bloc(esc(res.nom), `
        <div class="stats">
          <div><b>${n0(g.inscrits)}</b><span>inscrits</span></div>
          <div><b>${pc(100 * g.votants / g.inscrits)}</b><span>participation</span></div>
          <div><b>${pc(100 * g.abstentions / g.inscrits)}</b><span>abstention</span></div>
          <div><b>${n0(g.exprimes)}</b><span>exprimés</span></div>
          <div><b>${pc(100 * (g.blancs || 0) / g.votants)}</b><span>blancs (des votants)</span></div>
          <div><b>${pc(100 * (g.nuls || 0) / g.votants)}</b><span>nuls (des votants)</span></div>
        </div>
        <div class="source" style="margin:8px 0">${res.mode === 'nuance' ? 'Résultats regroupés par nuance politique (plusieurs circonscriptions ou listes sur ce territoire).' : 'Résultats par candidat ou liste.'}${res.plurinominal ? ' Scrutin plurinominal dans les petites communes : parts calculées sur le total des voix.' : ''} Cliquez une ligne pour cartographier son score.</div>
        ${tableResultats(res)}`);
    }
    if (bureaux && bureaux.length > 1) {
      h += bloc('Par bureau de vote', `<table class="simple"><tr><th>Bureau</th><th class="num">Inscrits</th><th class="num">Abst.</th><th>En tête</th><th class="num"></th></tr>
        ${bureaux.map((b) => `<tr class="clic" data-bv="${esc(b.bv)}"><td>${esc(b.bv.split('_')[1].replace(/^0+/, '') || '0')}</td><td class="num">${n0(b.inscrits)}</td>
          <td class="num">${pc(b.abstention)}</td><td><i class="pastille" style="background:${b.couleur}"></i>${esc((b.tete || '').slice(0, 34))}</td><td class="num">${pc(b.tete_pct)}</td></tr>`).join('')}</table>`);
    }
    h += bloc('Évolution depuis 1999', `
      <div class="boutons" id="filtre-type">${['tous', 'pres', 'legi', 'euro', 'regi', 'muni'].map((t) => `<button class="btn ${t === (S.histType || 'tous') ? 'actif' : ''}" data-t="${t}">${t === 'tous' ? 'Tous' : TYPES[t]}</button>`).join('')}</div>
      <div style="height:190px"><canvas id="g-abst"></canvas></div>
      <div class="source" style="margin-bottom:14px">Abstention au 1er tour, en % des inscrits.</div>
      <div style="height:230px"><canvas id="g-blocs"></canvas></div>
      <div class="source">Poids des blocs politiques au 1er tour (% des exprimés), d'après les nuances officielles du ministère de l'Intérieur. Regroupement indicatif.</div>`);
    contenu.innerHTML = `<div class="scrutin-choix"><select id="sel-election-tab" title="Scrutin">${$('#sel-election').innerHTML}</select></div>
      <div class="astuce">La carte affiche ce scrutin tant que vous êtes sur cet onglet ; le menu « Carte » permet de revenir aux limites ou à un autre indicateur.</div>` + h;
    $('#sel-election-tab').value = S.election;
    $('#sel-election-tab').addEventListener('change', (e) => changerElection(e.target.value));
    brancherTable(contenu);
    contenu.querySelectorAll('tr[data-bv]').forEach((tr) => tr.addEventListener('click', () => { location.hash = lien('bv', tr.dataset.bv, 'elections'); }));
    const dessiner = () => {
      nettoyerGraphiques();
      const t = S.histType || 'tous';
      const sc = hist.scrutins.filter((s) => s.tour === 1 && (t === 'tous' || s.type === t));
      const labels = sc.map((s) => `${ABR[s.type]} ${String(s.annee).slice(2)}`);
      const opts = { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { boxWidth: 10, boxHeight: 10 } }, tooltip: { callbacks: { title: (it) => sc[it[0].dataIndex].nom, label: (c) => `${c.dataset.label} : ${pc(c.parsed.y)}` } } },
        scales: { y: { beginAtZero: true, ticks: { callback: (v) => v + ' %' } }, x: { ticks: { maxRotation: 60, minRotation: 45 } } },
        onClick: (_, els) => { if (els.length) changerElection(sc[els[0].index].id); } };
      graphique($('#g-abst'), { type: 'line', data: { labels, datasets: [{ label: 'Abstention', data: sc.map((s) => s.abstention), borderColor: '#5b3fa0', backgroundColor: '#5b3fa022', fill: true, tension: 0.25, pointRadius: 3 }] },
        options: { ...opts, plugins: { ...opts.plugins, legend: { display: false } } } });
      const blocs = ['Gauche', 'Centre', 'Droite', 'Extrême droite', 'Divers'];
      graphique($('#g-blocs'), { type: 'line', data: { labels, datasets: blocs.map((b) => ({ label: b, data: sc.map((s) => (s.blocs ? (s.blocs[b] ?? 0) : null)), borderColor: hist.couleurs[b], backgroundColor: hist.couleurs[b], tension: 0.25, pointRadius: 2.5, borderWidth: 2 })) }, options: opts });
    };
    dessiner();
    $('#filtre-type').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      S.histType = b.dataset.t;
      $('#filtre-type').querySelectorAll('button').forEach((x) => x.classList.toggle('actif', x === b));
      dessiner();
    });
  }

  async function ongletInsee(jeton) {
    contenu.innerHTML = attente;
    const d = await api(`/api/insee/${S.level}/${S.code}`);
    if (jeton !== S.jeton) return;
    if (d.vide) { contenu.innerHTML = '<div class="vide">Pas de données INSEE pour ce territoire.</div>'; return; }
    const cartographiable = S.level !== 'bv';
    let h = '';
    if (d.approx) h += '<div class="source" style="margin:0 0 10px">Circonscription : valeurs obtenues en additionnant les communes rattachées (approximation pour les communes partagées entre plusieurs circonscriptions).</div>';
    h += bloc('Indicateurs clés', `<div class="indics">${d.cles.map((k) => {
      const ecart = k.france != null ? k.valeur - k.france : null;
      const rel = ecart == null ? '' : (k.format === 'eur' ? `${ecart >= 0 ? '+' : '−'}${n0(Math.abs(ecart))} €` : `${ecart >= 0 ? '+' : '−'}${Math.abs(ecart).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} pt${Math.abs(ecart) >= 2 ? 's' : ''}`);
      return `<div class="indic ${cartographiable ? 'clic' : ''}" data-cle="${k.cle}" ${cartographiable ? 'title="Afficher sur la carte"' : ''}>
        <b>${fmtVal(k.valeur, k.format)}</b><span>${esc(k.nom)}</span>
        ${k.france != null ? `<small>France : ${fmtVal(k.france, k.format)} <em>(${rel})</em></small>` : ''}</div>`;
    }).join('')}</div>`, S.level !== 'fr' && cartographiable ? '<small class="muted">cliquez pour cartographier</small>' : '');
    if (d.population.length > 1) {
      const e = d.evolution;
      h += bloc('Population depuis 1968', '<div style="height:180px"><canvas id="g-pop"></canvas></div>' +
        (e ? `<div class="source">${e.taux >= 0 ? '+' : '−'}${Math.abs(e.taux).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} % par an entre ${e.de} et ${e.a}.</div>` : ''));
    }
    if (d.etat_civil.length > 1) h += bloc('Naissances et décès', '<div style="height:170px"><canvas id="g-ec"></canvas></div>');
    h += d.blocs.map((b) => {
      const max = Math.max(...b.items.map((i) => Math.max(i.pct, i.france || 0)), 1);
      return bloc(esc(b.titre), b.items.map((i) => `<div class="rep">
          <div class="rep-l"><span>${esc(i.nom)}</span><b>${pc(i.pct)}</b></div>
          <div class="rep-b"><i style="width:${(100 * i.pct / max).toFixed(1)}%"></i>${i.france != null ? `<u style="left:${(100 * i.france / max).toFixed(1)}%" title="France : ${pc(i.france)}"></u>` : ''}</div>
          <div class="rep-d">${n0(i.valeur)}${i.france != null ? ` · France ${pc(i.france)}` : ''}${i.avant != null ? ` · ${pc(i.avant)} en ${b.annee_ref}` : ''}</div>
        </div>`).join('') + `<div class="source">${esc(b.precision)}, ${b.annee}.${S.level !== 'fr' ? ' Le trait noir indique la moyenne nationale.' : ''}</div>`);
    }).join('');
    h += `<div class="source">Source : ${esc(d.source)}.</div>`;
    contenu.innerHTML = h;
    contenu.querySelectorAll('.indic.clic').forEach((el) => el.addEventListener('click', () => {
      S.metric = 'insee:' + el.dataset.cle; S.metricAuto = false; rendreSelecteurs(); $('#sel-metric').value = S.metric; majCarte();
    }));
    const base = { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      plugins: { legend: { labels: { boxWidth: 10, boxHeight: 10 } }, tooltip: { callbacks: { label: (c) => `${c.dataset.label} : ${n0(c.parsed.y)}` } } },
      scales: { y: { ticks: { callback: (v) => n0(v) } } } };
    if ($('#g-pop')) graphique($('#g-pop'), { type: 'line', data: { labels: d.population.map((p) => p.annee), datasets: [{ label: 'Habitants', data: d.population.map((p) => p.valeur), borderColor: '#2b4acb', backgroundColor: '#2b4acb22', fill: true, tension: 0.2, pointRadius: 3 }] },
      options: { ...base, plugins: { ...base.plugins, legend: { display: false } } } });
    if ($('#g-ec')) graphique($('#g-ec'), { type: 'line', data: { labels: d.etat_civil.map((p) => p.annee), datasets: [
      { label: 'Naissances', data: d.etat_civil.map((p) => p.naissances), borderColor: '#1d7a5f', backgroundColor: '#1d7a5f', tension: 0.2 },
      { label: 'Décès', data: d.etat_civil.map((p) => p.deces), borderColor: '#6b7280', backgroundColor: '#6b7280', tension: 0.2 }] }, options: base });
  }

  // ------------------------------------------------------------ comparaison
  const COULEURS_T = ['#2b4acb', '#e0566f', '#1d7a5f', '#f0a81c'];
  const lireComparaison = () => { try { return JSON.parse(localStorage.getItem('atlas.comparaison') || '[]'); } catch (e) { return []; } };
  const ecrireComparaison = (l) => { localStorage.setItem('atlas.comparaison', JSON.stringify(l.slice(0, 3))); majBoutonComparer(); };

  async function ongletComparer(jeton) {
    const autres = lireComparaison().filter((t) => !(t.level === S.level && t.code === S.code));
    const terr = [{ level: S.level, code: S.code, nom: S.info.nom }, ...autres];
    const deja = (p) => terr.some((t) => t.level === p.level && t.code === p.code);
    const rapides = [...(S.info.parents || [])].reverse().filter((p) => !deja(p));
    contenu.innerHTML = bloc('Territoires comparés', `
      <div class="cmp-chips">${terr.map((t, i) => `<span class="cmp-chip" style="border-color:${COULEURS_T[i]}"><i class="pastille" style="background:${COULEURS_T[i]}"></i>${esc(t.nom)}${i ? `<button data-suppr="${i - 1}" title="Retirer">×</button>` : ''}</span>`).join('')}</div>
      ${terr.length < 4 ? `<div class="search" style="max-width:none;margin-top:10px"><input class="champ" id="cmp-q" style="width:100%" placeholder="Ajouter une commune, un département, une intercommunalité…" autocomplete="off"><ul id="cmp-sugg" class="cmp-sugg" hidden></ul></div>
      <div id="cmp-semblables"></div>
      ${rapides.length ? `<div class="liste-liens" style="margin-top:8px">${rapides.map((p) => `<a href="#" data-ajout='${esc(JSON.stringify({ level: p.level, code: p.code, nom: p.nom }))}'>+ ${esc(p.nom)}</a>`).join('')}</div>` : ''}` : '<div class="source">Quatre territoires au maximum.</div>'}`) +
      `<div id="cmp-corps">${terr.length > 1 ? attente : '<div class="vide">Ajoutez au moins un territoire pour lancer la comparaison.</div>'}</div>`;
    const ajouter = (t) => { ecrireComparaison([...autres, t]); rendreOnglet(); };
    contenu.querySelectorAll('[data-ajout]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); ajouter(JSON.parse(a.dataset.ajout)); }));
    if (terr.length < 4) api(`/api/plus/semblables/${S.level}/${encodeURIComponent(S.code)}`).then((l) => {
      const el = $('#cmp-semblables'); l = l.filter((p) => !deja(p));
      if (!el || jeton !== S.jeton || !l.length) return;
      el.innerHTML = `<div class="liste-liens" style="margin-top:8px"><span class="muted">Territoires de taille comparable :</span> ${l.map((p) => `<a href="#" data-ajout='${esc(JSON.stringify({ level: p.level, code: p.code, nom: p.nom }))}' title="${n0(p.population)} habitants">+ ${esc(p.nom)}</a>`).join('')}</div>`;
      el.querySelectorAll('[data-ajout]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); ajouter(JSON.parse(a.dataset.ajout)); }));
    }).catch(() => {});
    contenu.querySelectorAll('[data-suppr]').forEach((b) => b.addEventListener('click', () => { autres.splice(+b.dataset.suppr, 1); ecrireComparaison(autres); rendreOnglet(); }));
    const cq = $('#cmp-q'), cs = $('#cmp-sugg');
    if (cq) {
      let t, props = [];
      cq.addEventListener('input', () => {
        clearTimeout(t);
        if (cq.value.trim().length < 2) { cs.hidden = true; return; }
        t = setTimeout(async () => {
          props = (await api('/api/recherche?q=' + encodeURIComponent(cq.value.trim()))).filter((p) => !deja(p));
          cs.innerHTML = props.map((r, i) => `<li data-i="${i}"><span>${esc(r.nom)}</span><small>${esc(r.detail)}</small></li>`).join('') || '<li class="muted">Aucun territoire trouvé</li>';
          cs.hidden = false;
        }, 140);
      });
      cs.addEventListener('mousedown', (e) => { const li = e.target.closest('li[data-i]'); if (li) { const r = props[+li.dataset.i]; ajouter({ level: r.level, code: r.code, nom: r.nom }); } });
      cq.addEventListener('keydown', (e) => { if (e.key === 'Enter' && props.length) ajouter({ level: props[0].level, code: props[0].code, nom: props[0].nom }); });
      cq.addEventListener('blur', () => setTimeout(() => { cs.hidden = true; }, 150));
    }
    if (terr.length < 2) return;

    const url = (t, par) => `/api/elections/resultats?election=${S.election}&level=${t.level}&code=${encodeURIComponent(t.code)}${par ? '&par=' + par : ''}`;
    const sur = (p) => p.catch(() => null);
    const [infos, insee, hist, res0] = await Promise.all([
      Promise.all(terr.map((t) => sur(api(`/api/territoire/${t.level}/${encodeURIComponent(t.code)}`)))),
      Promise.all(terr.map((t) => sur(api(`/api/insee/${t.level}/${encodeURIComponent(t.code)}`)))),
      Promise.all(terr.map((t) => sur(api(`/api/elections/historique?level=${t.level}&code=${encodeURIComponent(t.code)}`)))),
      S.election ? Promise.all(terr.map((t) => sur(api(url(t))))) : terr.map(() => null),
    ]);
    if (jeton !== S.jeton || S.tab !== 'comparer') return;
    // Résultats : mêmes candidats partout (présidentielle, européennes…) sinon regroupement par nuance
    let res = res0;
    const valides = res0.filter((r) => r && !r.vide);
    const tete = valides[0] && valides[0].candidats[0] && valides[0].candidats[0].cle;
    const memes = valides.length && valides.every((r) => r.mode === 'label' && r.candidats.some((c) => c.cle === tete));
    const parNuance = valides.length > 1 && !memes;
    if (parNuance && valides.some((r) => r.mode !== 'nuance')) {
      res = await Promise.all(terr.map((t) => sur(api(url(t, 'nuance')))));
      if (jeton !== S.jeton || S.tab !== 'comparer') return;
    }

    const entete = `<tr><th></th>${terr.map((t, i) => `<th class="num"><i class="pastille" style="background:${COULEURS_T[i]}"></i>${esc(t.nom.length > 22 ? t.nom.slice(0, 21) + '…' : t.nom)}</th>`).join('')}</tr>`;
    const ligne = (lib, vals, fmt, opts = {}) => {
      const nums = vals.filter((v) => v != null);
      const max = nums.length ? Math.max(...nums) : null;
      return `<tr><td>${opts.pastille ? `<i class="pastille" style="background:${opts.pastille}"></i>` : ''}${esc(lib)}</td>${vals.map((v) => `<td class="num ${opts.relief !== false && nums.length > 1 && v === max ? 'fort' : ''}">${fmt(v)}</td>`).join('')}</tr>`;
    };
    const table = (lignes) => `<div class="cmp-table"><table class="simple">${entete}${lignes.join('')}</table></div>`;
    const pop = (i) => (i ? (i.population ?? i.population_approx) : null);
    let h = bloc('Repères', table([
      ligne('Population', infos.map(pop), n0),
      ligne('Superficie (km²)', infos.map((i) => (i ? i.surface : null)), n0),
      ligne('Densité (hab./km²)', infos.map((i) => (i && i.surface && pop(i) ? pop(i) / i.surface : null)), n0),
      ligne('Communes', infos.map((i) => (i ? i.nb_communes ?? (i.level === 'com' ? 1 : null) : null)), n0),
    ]));
    const cles = [];
    insee.forEach((d) => d && !d.vide && d.cles.forEach((k) => { if (!cles.find((c) => c.cle === k.cle)) cles.push(k); }));
    if (cles.length) {
      const evol = insee.map((d) => (d && d.evolution ? d.evolution.taux : null));
      h += bloc('Population et niveau de vie', table([
        ligne('Évolution annuelle de la population', evol, (v) => (v == null ? '—' : (v >= 0 ? '+' : '−') + pc(Math.abs(v), 2))),
        ...cles.map((k) => ligne(k.nom, insee.map((d) => { const x = d && !d.vide && d.cles.find((c) => c.cle === k.cle); return x ? x.valeur : null; }), (v) => fmtVal(v, k.format))),
      ]) + '<div class="source">INSEE, recensement 2023 et Filosofi. La valeur la plus élevée de chaque ligne est en gras.</div>');
      const ref = insee.find((d) => d && !d.vide);
      h += bloc('Structure détaillée', ref.blocs.map((b) => `<details class="cmp-det"><summary>${esc(b.titre)}</summary>${table(b.items.map((it, n) => ligne(it.nom, insee.map((d) => { const bb = d && !d.vide && d.blocs.find((x) => x.cle === b.cle); return bb && bb.items[n] ? bb.items[n].pct : null; }), (v) => pc(v))))}<div class="source">${esc(b.precision)}</div></details>`).join(''));
    }
    const syn = await Promise.all(terr.map((t) => sur(api(`/api/plus/synthese/${t.level}/${encodeURIComponent(t.code)}`))));
    if (jeton !== S.jeton || S.tab !== 'comparer') return;
    const indSyn = [];
    syn.forEach((d) => d && d.indicateurs.forEach((k) => { if (!indSyn.find((x) => x.cle === k.cle)) indSyn.push(k); }));
    [...new Set(indSyn.map((k) => k.groupe))].forEach((g) => {
      h += bloc(esc(g), table(indSyn.filter((k) => k.groupe === g).map((k) => ligne(k.nom, syn.map((d) => { const x = d && d.indicateurs.find((y) => y.cle === k.cle); return x ? x.valeur : null; }), (v) => fmtSyn(v, k.format)))) +
        `<div class="source">${{ Services: 'DREES 2024, INSEE (équipements 2025), ANCT.', 'Sécurité et risques': 'Ministère de l\'Intérieur (faits enregistrés en 2025), base GASPAR.', "Aides de l'État": 'DGCL et ministère de la Transition écologique.', Économie: 'INSEE (créations 2025, salaires 2024).', 'Finances des communes': 'OFGL, comptes consolidés des communes (budgets principaux et annexes).' }[g] || ''} La valeur la plus élevée de chaque ligne est en gras.</div>`);
    });
    if (valides.length) {
      const ordre = [];
      res.forEach((r) => r && !r.vide && r.candidats.slice(0, 8).forEach((c) => { if (!ordre.find((o) => o.cle === c.cle)) ordre.push(c); }));
      h += bloc(esc(valides[0].nom), table([
        ligne('Participation', res.map((r) => (r && !r.vide ? 100 * r.general.votants / r.general.inscrits : null)), (v) => pc(v)),
        ligne('Inscrits', res.map((r) => (r && !r.vide ? r.general.inscrits : null)), n0, { relief: false }),
        ...ordre.slice(0, 12).map((c) => ligne(c.nom, res.map((r) => { const x = r && !r.vide && r.candidats.find((y) => y.cle === c.cle); return x ? x.pct_exprimes : (r && !r.vide ? 0 : null); }), (v) => pc(v, 2), { pastille: c.couleur })),
      ]) + `<div class="source">${parNuance ? 'Scores regroupés par nuance politique pour rester comparables.' : 'Scores par candidat ou liste.'} En % des exprimés. Changez de scrutin avec le menu de la carte.</div>`);
    }
    h += bloc('Trajectoires électorales', `
      <div class="boutons" id="cmp-serie">${['Abstention', 'Gauche', 'Centre', 'Droite', 'Extrême droite'].map((b) => `<button class="btn ${b === (S.cmpSerie || 'Abstention') ? 'actif' : ''}" data-s="${b}">${b}</button>`).join('')}</div>
      <div style="height:230px"><canvas id="g-cmp"></canvas></div>
      <div class="source">Premiers tours des scrutins nationaux (présidentielle, législatives, européennes). Abstention en % des inscrits, blocs en % des exprimés.</div>`);
    $('#cmp-corps').innerHTML = h;
    const dessiner = () => {
      nettoyerGraphiques();
      const serie = S.cmpSerie || 'Abstention';
      const garde = (s) => s.tour === 1 && ['pres', 'legi', 'euro'].includes(s.type);
      const ids = [];
      hist.forEach((d) => d && d.scrutins.filter(garde).forEach((s) => { if (!ids.find((x) => x.id === s.id)) ids.push(s); }));
      ids.sort((a, b) => a.annee - b.annee || a.id.localeCompare(b.id));
      graphique($('#g-cmp'), { type: 'line',
        data: { labels: ids.map((s) => `${ABR[s.type]} ${String(s.annee).slice(2)}`), datasets: terr.map((t, i) => ({ label: t.nom, borderColor: COULEURS_T[i], backgroundColor: COULEURS_T[i], tension: 0.25, pointRadius: 2.5, borderWidth: 2, spanGaps: true,
          data: ids.map((s) => { const x = hist[i] && hist[i].scrutins.find((y) => y.id === s.id); if (!x) return null; return serie === 'Abstention' ? x.abstention : (x.blocs ? (x.blocs[serie] ?? 0) : null); }) })) },
        options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
          plugins: { legend: { labels: { boxWidth: 10, boxHeight: 10 } }, tooltip: { callbacks: { title: (it) => ids[it[0].dataIndex].nom, label: (c) => `${c.dataset.label} : ${pc(c.parsed.y)}` } } },
          scales: { y: { beginAtZero: true, ticks: { callback: (v) => v + ' %' } }, x: { ticks: { maxRotation: 60, minRotation: 45 } } } } });
    };
    dessiner();
    $('#cmp-serie').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      S.cmpSerie = b.dataset.s;
      $('#cmp-serie').querySelectorAll('button').forEach((x) => x.classList.toggle('actif', x === b));
      dessiner();
    });
  }

  const SECTIONS = { A: 'Agriculture', C: 'Industrie', F: 'Construction', G: 'Commerce', H: 'Transports', I: 'Hébergement-restauration', J: 'Information-communication', K: 'Finance-assurance', L: 'Immobilier', M: 'Activités scientifiques et techniques', N: 'Services administratifs', O: 'Administration publique', P: 'Enseignement', Q: 'Santé et action sociale', R: 'Arts et spectacles', S: 'Autres services' };
  const EFFECTIFS = { NN: 'non employeur', '00': '0 salarié', '01': '1-2 sal.', '02': '3-5 sal.', '03': '6-9 sal.', 11: '10-19 sal.', 12: '20-49 sal.', 21: '50-99 sal.', 22: '100-199 sal.', 31: '200-249 sal.', 32: '250-499 sal.', 41: '500-999 sal.', 42: '1 000-1 999 sal.', 51: '2 000-4 999 sal.', 52: '5 000-9 999 sal.', 53: '10 000 sal. et +' };
  const ent = { q: '', section: '', nature: '', effectif: '', page: 1 };

  async function ongletEconomie(jeton) {
    contenu.innerHTML = '<div id="eco-plus"></div>' + bloc('Entreprises et établissements', `
      <div class="filtres">
        <input class="champ" id="ent-q" placeholder="Nom, dirigeant, activité…" value="${esc(ent.q)}">
        <select id="ent-section"><option value="">Tous secteurs</option>${Object.entries(SECTIONS).map(([k, v]) => `<option value="${k}" ${ent.section === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <select id="ent-effectif"><option value="">Toutes tailles</option>
          <option value="11,12" ${ent.effectif === '11,12' ? 'selected' : ''}>10 à 49 salariés</option>
          <option value="21,22,31" ${ent.effectif === '21,22,31' ? 'selected' : ''}>50 à 249 salariés</option>
          <option value="32,41,42,51,52,53" ${ent.effectif === '32,41,42,51,52,53' ? 'selected' : ''}>250 salariés et plus</option></select>
        <select id="ent-nature"><option value="">Toutes structures</option>
          <option value="association" ${ent.nature === 'association' ? 'selected' : ''}>Associations</option>
          <option value="ess" ${ent.nature === 'ess' ? 'selected' : ''}>Économie sociale et solidaire</option>
          <option value="collectivite" ${ent.nature === 'collectivite' ? 'selected' : ''}>Collectivités</option></select>
      </div><div id="ent-liste">${attente}</div>`);
    const charger = async () => {
      const liste = $('#ent-liste');
      liste.innerHTML = attente;
      try {
        const d = await api(`/api/entreprises/${S.level}/${S.code}?` + new URLSearchParams(ent));
        if (jeton !== S.jeton) return;
        if (d.indisponible) { liste.innerHTML = `<div class="vide">${esc(d.indisponible)}</div>`; return; }
        liste.innerHTML = `<div class="muted" style="margin-bottom:4px">${d.total >= 10000 ? 'Plus de 10 000' : n0(d.total)} structures actives</div>` +
          d.resultats.map((r) => `<div class="ent"><b><a href="https://annuaire-entreprises.data.gouv.fr/entreprise/${esc(r.siren)}" target="_blank" rel="noopener">${esc(r.nom)}</a></b>
            <small>${[SECTIONS[r.section], r.naf, EFFECTIFS[r.effectif], r.categorie, r.creation && 'créée en ' + r.creation.slice(0, 4)].filter(Boolean).map(esc).join(' · ')}</small>
            <small>Siège : ${esc(r.adresse || r.commune || '—')}${r.nb_etab > 1 ? ` · ${n0(r.nb_etab)} établissements` : ''}</small>
            ${r.dirigeants.length ? `<small>Dirigeants : ${esc(r.dirigeants.join(', '))}</small>` : ''}</div>`).join('') +
          `<div class="pagination"><button class="btn" id="ent-prec" ${ent.page <= 1 ? 'disabled' : ''}>← Précédent</button>
            <span class="muted">Page ${d.page} / ${n0(d.pages)}</span>
            <button class="btn" id="ent-suiv" ${d.page >= d.pages ? 'disabled' : ''}>Suivant →</button></div>
          <div class="source">Source : API Recherche d'entreprises (base Sirene, INSEE / RNE, INPI). Entreprises ayant au moins un établissement sur le territoire.</div>`;
        $('#ent-prec').onclick = () => { ent.page--; charger(); };
        $('#ent-suiv').onclick = () => { ent.page++; charger(); };
        await quandCarte;
        map.getSource('points').setData({ type: 'FeatureCollection', features: S.level === 'com' ? d.resultats.filter((r) => r.lat && r.commune && S.info.nom.toUpperCase() === r.commune.toUpperCase()).map((r) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [+r.lon, +r.lat] }, properties: { nom: r.nom, adresse: r.adresse } })) : [] });
      } catch (e) { liste.innerHTML = `<div class="vide erreur">${esc(e.message)}</div>`; }
    };
    complementsEco(jeton);
    let t;
    const maj = () => { ent.q = $('#ent-q').value; ent.section = $('#ent-section').value; ent.nature = $('#ent-nature').value; ent.effectif = $('#ent-effectif').value; ent.page = 1; charger(); };
    $('#ent-q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(maj, 400); });
    ['#ent-section', '#ent-nature', '#ent-effectif'].forEach((s) => $(s).addEventListener('change', maj));
    charger();
  }

  async function ongletFinances(jeton) {
    contenu.innerHTML = attente;
    const d = await api(`/api/finances/${S.level}/${S.code}`);
    if (jeton !== S.jeton) return;
    if (d.indisponible || !d.annees || !d.annees.length) { contenu.innerHTML = `<div class="vide">${esc(d.indisponible || 'Aucun compte disponible.')}</div>`; return; }
    const serie = (nom, champ = 'montant') => d.annees.map((a) => (d.series[nom] && d.series[nom][a] ? d.series[nom][a][champ] : null));
    const der = d.annees[d.annees.length - 1];
    const lignes = ['Recettes de fonctionnement', 'Dépenses de fonctionnement', 'Epargne brute', 'Epargne nette', "Dépenses d'investissement", 'Encours de dette'];
    const eb = d.series['Epargne brute'] && d.series['Epargne brute'][der], dette = d.series['Encours de dette'] && d.series['Encours de dette'][der];
    const capa = eb && dette && eb.montant > 0 ? dette.montant / eb.montant : null;
    // Santé financière : deux ratios de référence, avec les repères d'usage (Cour des comptes, Sénat, Banque des Territoires)
    const SEUIL = { reg: 9, dep: 10 }[S.level] || 12;
    const mont = (nom, a) => (d.series[nom] && d.series[nom][a] ? d.series[nom][a].montant : null);
    const tauxEB = d.annees.map((a) => (mont('Recettes de fonctionnement', a) ? 100 * mont('Epargne brute', a) / mont('Recettes de fonctionnement', a) : null));
    const cdd = d.annees.map((a) => (mont('Epargne brute', a) > 0 && mont('Encours de dette', a) != null ? mont('Encours de dette', a) / mont('Epargne brute', a) : null));
    const tx = tauxEB[tauxEB.length - 1], an = cdd[cdd.length - 1], ebNeg = mont('Epargne brute', der) != null && mont('Epargne brute', der) <= 0;
    const etatTx = tx == null ? null : tx < 7 ? ['alerte', "seuil d'alerte franchi"] : tx < 10 ? ['vigilance', 'zone de vigilance'] : ['bon', 'niveau satisfaisant'];
    const etatAn = ebNeg ? ['alerte', 'épargne négative : la dette ne peut pas être remboursée'] : an == null ? null : an > 15 ? ['alerte', 'insolvabilité théorique'] : an > SEUIL ? ['alerte', `au-delà du plafond de ${SEUIL} ans`] : an > SEUIL - 4 ? ['vigilance', 'zone de vigilance'] : ['bon', 'niveau confortable'];
    const pastille = (e) => (e ? `<small class="etat ${e[0]}">${e[1]}</small>` : '');
    const sante = tx == null ? '' : bloc(`Santé financière ${esc(der)}`, `<div class="indics">
        <div class="indic"><b>${pc(tx)}</b><span>Taux d'épargne brute</span>${pastille(etatTx)}</div>
        <div class="indic"><b>${ebNeg ? '—' : an != null ? an.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' ans' : '—'}</b><span>Capacité de désendettement</span>${pastille(etatAn)}</div></div>
      <div style="height:190px;margin-top:10px"><canvas id="g-sante"></canvas></div>
      <div class="source"><b>Taux d'épargne brute</b> : part des recettes réelles de fonctionnement qui reste après les dépenses de fonctionnement, pour rembourser la dette et investir. En dessous de 7 %, seuil d'alerte ; au moins 8 à 10 % pour être jugé satisfaisant.<br>
        <b>Capacité de désendettement</b> : nombre d'années d'épargne brute nécessaires pour rembourser toute la dette. Repère d'alerte : ${SEUIL} ans pour ${S.level === 'reg' ? 'une région' : S.level === 'dep' ? 'un département' : 'une commune ou une intercommunalité'} ; au-delà de 15 ans, la situation est considérée comme critique.<br>
        Ces seuils sont des repères d'analyse, pas des règles : une collectivité peut les franchir une année à cause d'un investissement ponctuel.</div>`);
    contenu.innerHTML = sante + bloc('Fonctionnement', '<div style="height:220px"><canvas id="g-fonct"></canvas></div>') +
      bloc('Investissement et dette', '<div style="height:220px"><canvas id="g-inv"></canvas></div>') +
      bloc(`Chiffres clés ${esc(der)}`, `<table class="simple"><tr><th></th><th class="num">Montant</th><th class="num">€ / hab.</th></tr>
        ${lignes.map((l) => { const v = d.series[l] && d.series[l][der]; return `<tr><td>${esc(l.replace('Epargne', 'Épargne'))}</td><td class="num">${v ? eur(v.montant) : '—'}</td><td class="num">${v ? n0(v.hab) : '—'}</td></tr>`; }).join('')}
        <tr><td>Capacité de désendettement</td><td class="num">${capa != null ? capa.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' ans' : '—'}</td><td></td></tr></table>
        <div class="source">Source : ${esc(d.source)}. Budgets principaux et annexes consolidés.</div>`);
    const base = { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      plugins: { legend: { labels: { boxWidth: 10, boxHeight: 10 } }, tooltip: { callbacks: { label: (c) => `${c.dataset.label} : ${eur(c.parsed.y)}` } } },
      scales: { y: { ticks: { callback: (v) => eur(v) } } } };
    if ($('#g-sante')) graphique($('#g-sante'), { data: { labels: d.annees, datasets: [
      { type: 'bar', label: "Taux d'épargne brute (%)", data: tauxEB, backgroundColor: tauxEB.map((v) => (v == null ? '#ccc' : v < 7 ? '#e0566f' : v < 10 ? '#f0a81c' : '#3fa34d')), yAxisID: 'y' },
      { type: 'line', label: 'Capacité de désendettement (années)', data: cdd, borderColor: '#161a26', backgroundColor: '#161a26', tension: 0.2, yAxisID: 'y2', spanGaps: true }] },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { boxWidth: 10, boxHeight: 10, font: { size: 10.5 } } }, tooltip: { callbacks: { label: (c) => `${c.dataset.label} : ${c.parsed.y == null ? '—' : c.parsed.y.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}` } } },
        scales: { y: { position: 'left', title: { display: true, text: '% des recettes', font: { size: 10.5 } }, ticks: { callback: (v) => v + ' %' } },
          y2: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, title: { display: true, text: 'années', font: { size: 10.5 } } } } } });
    graphique($('#g-fonct'), { data: { labels: d.annees, datasets: [
      { type: 'bar', label: 'Recettes', data: serie('Recettes de fonctionnement'), backgroundColor: '#3b82c4' },
      { type: 'bar', label: 'Dépenses', data: serie('Dépenses de fonctionnement'), backgroundColor: '#e0566f' },
      { type: 'line', label: 'Épargne brute', data: serie('Epargne brute'), borderColor: '#161a26', backgroundColor: '#161a26', tension: 0.2 }] }, options: base });
    graphique($('#g-inv'), { data: { labels: d.annees, datasets: [
      { type: 'bar', label: "Dépenses d'investissement", data: serie("Dépenses d'investissement"), backgroundColor: '#3fa34d' },
      { type: 'line', label: 'Encours de dette', data: serie('Encours de dette'), borderColor: '#5b3fa0', backgroundColor: '#5b3fa0', tension: 0.2 }] }, options: base });
  }

  async function ongletFoncier(jeton) {
    contenu.innerHTML = attente;
    const d = await api(`/api/dvf/${S.code}`);
    if (jeton !== S.jeton) return;
    const types = [...new Set(d.medianes.map((m) => m.type))];
    const annees = [...new Set(d.medianes.map((m) => m.annee))].sort();
    const cell = (t, a) => { const m = d.medianes.find((x) => x.type === t && x.annee === a); return m ? `${n0(m.prix_m2)} € <small class="muted">(${m.n})</small>` : '—'; };
    contenu.innerHTML =
      bloc('Prix médian au m²', types.length ? `<table class="simple"><tr><th></th>${annees.map((a) => `<th class="num">${a}</th>`).join('')}</tr>
        ${types.map((t) => `<tr><td>${esc(t)}</td>${annees.map((a) => `<td class="num">${cell(t, a)}</td>`).join('')}</tr>`).join('')}</table>
        <div class="source">Médiane des ventes d'un seul bien bâti ; nombre de ventes entre parenthèses.</div>` : '<div class="vide">Trop peu de ventes pour calculer une médiane.</div>') +
      bloc('Ventes récentes', d.ventes.length ? `<table class="simple"><tr><th>Date</th><th>Bien</th><th class="num">Surface</th><th class="num">Prix</th><th class="num">€/m²</th></tr>
        ${d.ventes.slice(0, 80).map((v) => `<tr><td>${esc(dateFr(v.date))}</td><td>${esc(v.type)}</td><td class="num">${v.surface ? n0(v.surface) + ' m²' : (v.terrain ? n0(v.terrain) + ' m² terr.' : '—')}</td>
          <td class="num">${eur(v.prix)}</td><td class="num">${v.surface > 9 ? n0(v.prix / v.surface) : '—'}</td></tr>`).join('')}</table>` : '<div class="vide">Aucune vente publiée.</div>',
        `<small class="muted">${n0(d.total)} mutations depuis ${d.depuis}</small>`) +
      bloc('Cadastre', `<p style="margin:0 0 8px">Affichez le parcellaire sur la carte, puis cliquez une parcelle pour obtenir sa référence et sa contenance.</p>
        <button class="btn" id="btn-cad">Afficher le cadastre</button>`) +
      `<div class="source">Source : ${esc(d.source)} ; plan cadastral informatisé (cadastre.data.gouv.fr).</div>`;
    $('#btn-cad').onclick = () => { const c = $('#chk-cadastre'); if (!c.checked) c.click(); };
  }

  // ------------------------------------------- services, sécurité, aides (base annexe)
  const dec = (v, n = 1) => (v == null ? '—' : v.toLocaleString('fr-FR', { minimumFractionDigits: n, maximumFractionDigits: n }));
  const fmtSyn = (v, f) => (v == null ? '—' : f === 'eur' ? n0(v) + ' €' : f === 'nb' ? n0(v) : f === 'pct' ? pc(v) : dec(v, f === 'dec2' ? 2 : 1));
  const cartoPossible = () => S.level !== 'bv';
  const brancherCartes = () => contenu.querySelectorAll('[data-plus]').forEach((el) => el.addEventListener('click', () => cartographier('plus:' + el.dataset.plus)));
  const noteCirco = '<div class="source" style="margin:0 0 10px">Circonscription : valeurs obtenues en additionnant les communes rattachées.</div>';
  const replie = (titre, html) => `<details class="replie"><summary>${titre}</summary>${html}</details>`;

  async function ongletServices(jeton) {
    contenu.innerHTML = attente;
    const d = await api(`/api/plus/services/${S.level}/${S.code}`);
    if (jeton !== S.jeton) return;
    const carto = cartoPossible();
    const mg = d.sante.find((s) => s.cle === 'mg');
    const tuile = (valeur, nom, detail, attr = '') => `<div class="indic ${attr ? 'clic' : ''}" ${attr}><b>${valeur}</b><span>${nom}</span>${detail ? `<small>${detail}</small>` : ''}</div>`;
    let h = d.approx ? noteCirco : '';
    h += bloc('Repères', `<div class="indics">
      ${mg ? tuile(dec(mg.valeur), 'Accès aux médecins généralistes', `consultations par an et par habitant · France ${dec(mg.france)}`, carto ? 'data-plus="apl_mg" title="Afficher sur la carte"' : '') : ''}
      ${d.fibre ? tuile(pc(d.fibre.pct), 'Locaux raccordables à la fibre', `France ${pc(d.fibre.france)} · ${esc(d.fibre.trimestre || '')}`, carto ? 'data-plus="fibre" title="Afficher sur la carte"' : '') : ''}
      ${tuile(n0(d.france_services.n), 'Espaces France services', caseLieu('fs', 'Voir sur la carte'))}
      ${tuile(n0(d.qpv_n), 'Quartiers prioritaires de la ville', d.qpv_n ? caseLieu('qpv', 'Voir sur la carte') : 'aucun quartier classé')}
    </div>`, carto ? '<small class="muted">cliquez pour cartographier</small>' : '');
    if (d.sante.length) {
      h += bloc('Accès aux soins', `<table class="simple"><tr><th>Profession</th><th class="num">Territoire</th><th class="num">France</th></tr>
        ${d.sante.map((s) => `<tr><td>${esc(s.nom)}<br><small class="muted">${esc(s.unite)}</small></td><td class="num"><b>${dec(s.valeur, s.dec)}</b></td><td class="num">${dec(s.france, s.dec)}</td></tr>`).join('')}</table>
        <div class="source">Accessibilité potentielle localisée, DREES, ${esc(d.millesimes.apl || '')} : offre accessible depuis chaque commune, compte tenu de la distance et de l'âge de la population. En dessous de 2,5 consultations par an, une commune est considérée comme sous-dotée en médecins généralistes.</div>`);
    }
    h += d.equipements.map((g) => bloc(esc(g.titre), `<table class="simple"><tr><th></th><th class="num">Nombre</th><th class="num">pour 10 000 hab.</th><th class="num">France</th></tr>
      ${g.items.map((i) => `<tr class="${i.n ? '' : 'absent'}"><td>${esc(i.nom)}</td><td class="num"><b>${n0(i.n)}</b></td><td class="num">${i.n ? dec(i.taux) : '—'}</td><td class="num muted">${dec(i.france)}</td></tr>`).join('')}</table>`)).join('');
    h += `<div class="source" style="margin:-4px 0 12px">Source : INSEE, base permanente des équipements ${esc(d.millesimes.bpe || '')}.</div>`;
    const ed = d.education;
    if (ed && ed.etabs.length) {
      const NIV = { ecole: 'Écoles', college: 'Collèges', lycee: 'Lycées' }, TYP = { Ecole: 'Écoles', 'Collège': 'Collèges', 'Lycée': 'Lycées' };
      h += bloc('Éducation', `<table class="simple"><tr><th></th><th class="num">Établissements</th><th class="num">dont privés</th><th class="num">Éducation prioritaire</th></tr>
          ${ed.etabs.map((e) => `<tr><td>${TYP[e.type] || esc(e.type)}</td><td class="num"><b>${n0(e.n)}</b></td><td class="num">${n0(e.prive)}</td><td class="num">${e.rep ? n0(e.rep) : '—'}</td></tr>`).join('')}</table>
        ${ed.ips.length ? `<table class="simple" style="margin-top:10px"><tr><th>Indice de position sociale</th><th class="num">Moyenne</th><th class="num">Du plus bas au plus haut</th><th class="num">France</th></tr>
          ${ed.ips.map((i) => `<tr ${i.niveau === 'ecole' && carto ? 'class="clic" data-plus="ips" title="Afficher sur la carte"' : ''}><td>${NIV[i.niveau]}</td><td class="num"><b class="${i.valeur < i.france - 8 ? 'haut' : i.valeur > i.france + 8 ? 'bas' : ''}">${dec(i.valeur)}</b></td><td class="num muted">${i.n > 1 ? `${dec(i.min)} – ${dec(i.max)}` : '—'}</td><td class="num muted">${dec(i.france)}</td></tr>`).join('')}</table>` : ''}
        ${ed.secondaire.length ? replie(`Voir les ${ed.secondaire.length} collèges et lycées`, `<table class="simple">${ed.secondaire.map((e) => `<tr><td>${esc(e.nom)}<br><small class="muted">${[e.statut, e.rep, S.level !== 'com' && e.commune].filter(Boolean).map(esc).join(' · ')}</small></td><td class="num">${e.ips != null ? 'IPS ' + dec(e.ips) : ''}</td></tr>`).join('')}</table>`) : ''}
        <div class="source">Source : ministère de l'Éducation nationale, annuaire des établissements et indices de position sociale (${esc(d.millesimes.ips || '')}). L'indice résume le milieu social des élèves : plus il est bas, plus le public est défavorisé. Moyenne simple des établissements, sans pondération par les effectifs.</div>`, caseLieu('etabs', 'Voir sur la carte'));
    }
    if (d.logement_social.taux != null || d.gares.n) {
      h += bloc('Logement social et gares', `<div class="indics">
          ${d.logement_social.taux != null ? `<div class="indic ${carto ? 'clic' : ''}" ${carto ? 'data-plus="hlm" title="Afficher sur la carte"' : ''}><b>${pc(d.logement_social.taux)}</b><span>de logements sociaux</span><small>France ${pc(d.logement_social.france)}</small></div>` : ''}
          <div class="indic"><b>${n0(d.gares.n)}</b><span>gare${d.gares.n > 1 ? 's' : ''} de voyageurs</span>${d.gares.n ? `<small>${caseLieu('gares', 'Voir sur la carte')}</small>` : ''}</div></div>
        ${d.gares.liste.length ? `<table class="simple" style="margin-top:8px"><tr><th>Gare</th><th class="num">Voyageurs par an</th></tr>${d.gares.liste.slice(0, 8).map((g) => `<tr><td>${esc(g.nom)}${g.segment ? ` <small class="muted">${esc(g.segment)}</small>` : ''}</td><td class="num">${g.voyageurs != null ? n0(g.voyageurs) : '—'}</td></tr>`).join('')}</table>` : ''}
        <div class="source">Sources : Caisse des Dépôts d'après le répertoire des logements sociaux ; SNCF, fréquentation ${esc(d.millesimes.gares || '')}.</div>`);
    }
    if (d.france_services.liste.length) {
      h += bloc(`France services <small class="muted">${n0(d.france_services.n)}</small>`, d.france_services.liste.map((f) => `<div class="ent"><b>${esc(f.nom)}</b>
        <small>${[f.adresse, f.cp, f.commune].filter(Boolean).map(esc).join(' ')}</small>
        <small>${[f.format, f.tel].filter(Boolean).map(esc).join(' · ')}</small></div>`).join('') +
        `<div class="source">Source : ANCT, liste des structures labellisées France services, ${esc(d.millesimes.fs || '')}.</div>`, caseLieu('fs', 'Voir sur la carte'));
    }
    if (d.culture.length) {
      h += bloc('Culture et patrimoine', `<div class="puces">${d.culture.map((c) => `<span><b>${n0(c.n)}</b> ${esc(c.type.toLowerCase())}${c.n > 1 && !/s$/.test(c.type) ? 's' : ''}</span>`).join('')}</div>` +
        (d.lieux.length ? replie(`Voir les ${d.lieux.length} lieux culturels`, d.lieux.map((l) => `<div class="ent"><b>${esc(l.nom)}</b><small>${[l.type, l.label, S.level !== 'com' && l.commune].filter(Boolean).map(esc).join(' · ')}</small></div>`).join('')) : '') +
        '<div class="source">Source : ministère de la Culture, base des lieux et équipements culturels (Basilic).</div>', caseLieu('culture', 'Voir sur la carte'));
    }
    if (d.qpv.length) {
      h += bloc(`Quartiers prioritaires <small class="muted">${n0(d.qpv_n)}</small>`, `<table class="simple">${d.qpv.map((v) => `<tr><td>${esc(v.nom)}</td><td class="muted">${S.level !== 'com' ? esc(v.commune || '') : esc(v.code)}</td></tr>`).join('')}</table>
        <div class="source">Source : ANCT, périmètres 2024 des quartiers prioritaires de la politique de la ville.</div>`, caseLieu('qpv', 'Voir sur la carte'));
    }
    contenu.innerHTML = h;
    brancherCartes();
  }

  async function ongletSecurite(jeton) {
    contenu.innerHTML = attente;
    const d = await api(`/api/plus/securite/${S.level}/${S.code}`);
    if (jeton !== S.jeton) return;
    const carto = cartoPossible();
    const CARTES_DELITS = { 'Cambriolages de logement': 'cambriolages', 'Destructions et dégradations volontaires': 'degradations' };
    let h = S.level === 'circo' ? noteCirco : '';
    if (d.delits.length) {
      h += bloc(`Délinquance enregistrée en ${d.annee}`, `<table class="simple"><tr><th></th><th class="num">Faits</th><th class="num">pour 1 000 hab.</th><th class="num">France</th></tr>
        ${d.delits.map((x) => { const k = carto && CARTES_DELITS[x.nom]; const haut = x.france && x.taux > 1.25 * x.france, bas = x.france && x.taux < 0.75 * x.france;
          return `<tr ${k ? `class="clic" data-plus="${k}" title="Afficher sur la carte"` : ''}><td>${esc(x.nom)}</td><td class="num">${x.estime ? '≈ ' : ''}${n0(x.n)}</td>
            <td class="num"><b class="${haut ? 'haut' : bas ? 'bas' : ''}">${dec(x.taux, 2)}</b></td><td class="num muted">${dec(x.france, 2)}</td></tr>`; }).join('')}</table>
        <div style="height:210px;margin-top:10px"><canvas id="g-delits"></canvas></div>
        <div class="source">Source : ministère de l'Intérieur (SSMSI), faits enregistrés par la police et la gendarmerie, au lieu de commission. Dans les petites communes, les chiffres non diffusés sont remplacés par l'estimation fournie par le ministère (signalés par ≈). Un taux élevé peut refléter la présence de visiteurs ou d'un commissariat, pas seulement l'insécurité vécue par les habitants.</div>`,
        carto ? '<small class="muted">lignes cliquables : carte</small>' : '');
    } else h += bloc('Délinquance enregistrée', '<div class="vide">Pas de données pour ce territoire.</div>');
    const c = d.catnat;
    h += bloc('Catastrophes naturelles', c.total ? `<div class="indics">
        <div class="indic ${carto ? 'clic' : ''}" ${carto ? 'data-plus="catnat" title="Afficher sur la carte"' : ''}><b>${n0(c.total)}</b><span>reconnaissances depuis 1982</span>${S.level !== 'com' ? `<small>${n0(c.communes)} communes concernées</small>` : ''}</div>
        <div class="indic"><b>${esc(c.risques[0].risque.split(' et/ou')[0])}</b><span>risque le plus fréquent</span><small>${n0(c.risques[0].n)} reconnaissances</small></div></div>
      <table class="simple" style="margin-top:8px"><tr><th>Type de risque</th><th class="num">Reconnaissances</th><th class="num">Dernier épisode</th></tr>
        ${c.risques.map((r) => `<tr><td>${esc(r.risque)}</td><td class="num">${n0(r.n)}</td><td class="num">${dateFr(r.dernier)}</td></tr>`).join('')}</table>
      ${c.decennies.length > 1 ? '<div style="height:150px;margin-top:10px"><canvas id="g-catnat"></canvas></div>' : ''}
      ${c.recents.length ? replie('Voir les derniers arrêtés', `<table class="simple">${c.recents.map((r) => `<tr><td>${esc(r.risque)}</td><td class="num">${dateFr(r.debut)}${r.fin && r.fin !== r.debut ? ' → ' + dateFr(r.fin) : ''}</td></tr>`).join('')}</table>`) : ''}
      <div class="source">Source : base GASPAR (Géorisques), arrêtés de reconnaissance de l'état de catastrophe naturelle. Une reconnaissance = un épisode dans une commune.</div>`
      : '<div class="vide">Aucun arrêté de catastrophe naturelle recensé.</div>');
    const p = d.pprn;
    h += bloc('Plans de prévention des risques naturels', p.plans.length ? `<div class="muted" style="margin-bottom:6px">${S.level === 'com' ? `${p.plans.length} plan${p.plans.length > 1 ? 's' : ''} opposable${p.plans.length > 1 ? 's' : ''}` : `${n0(p.communes)} communes couvertes par un plan opposable`}</div>
      ${replie(`Voir les plans${p.plans.length >= 40 ? ' (40 plus récents)' : ''}`, `<table class="simple">${p.plans.map((x) => `<tr><td>${esc(x.nom)}<br><small class="muted">${[x.risque, S.level !== 'com' && x.communes > 1 ? `${x.communes} communes` : ''].filter(Boolean).map(esc).join(' · ')}</small></td><td class="num">${dateFr(x.approbation)}</td></tr>`).join('')}</table>`)}
      <div class="source">Source : base GASPAR (Géorisques).</div>` : '<div class="vide">Aucun plan de prévention des risques naturels opposable.</div>');
    contenu.innerHTML = h;
    brancherCartes();
    if ($('#g-delits')) {
      const choisis = ['Cambriolages de logement', 'Violences physiques hors cadre familial', 'Violences physiques intrafamiliales', 'Destructions et dégradations volontaires', 'Vols dans les véhicules'];
      const coul = ['#b42318', '#2b4acb', '#5b3fa0', '#f0a81c', '#1d7a5f'];
      graphique($('#g-delits'), { type: 'line', data: { labels: d.annees, datasets: d.delits.filter((x) => choisis.includes(x.nom)).map((x, i) => ({ label: x.nom, data: x.serie, borderColor: coul[i], backgroundColor: coul[i], tension: 0.2, pointRadius: 2 })) },
        options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
          plugins: { legend: { labels: { boxWidth: 8, boxHeight: 8, font: { size: 10.5 } } }, tooltip: { callbacks: { label: (x) => `${x.dataset.label} : ${dec(x.parsed.y, 2)} ‰` } } },
          scales: { y: { beginAtZero: true, title: { display: true, text: 'pour 1 000 hab.', font: { size: 10.5 } } } } } });
    }
    if ($('#g-catnat')) graphique($('#g-catnat'), { type: 'bar', data: { labels: c.decennies.map((x) => `${x.decennie}s`), datasets: [{ label: 'Reconnaissances', data: c.decennies.map((x) => x.n), backgroundColor: '#9a3412' }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { ticks: { callback: (v) => n0(v) } } } } });
  }

  async function ongletAides(jeton) {
    contenu.innerHTML = attente;
    const d = await api(`/api/plus/aides/${S.level}/${S.code}`);
    if (jeton !== S.jeton) return;
    const carto = cartoPossible();
    const dot = d.dotations, fv = d.fonds_vert;
    const projets = (l, tag) => l.map((x) => `<div class="ent"><b>${esc(x.intitule || '—')}</b>
      <small>${[x.annee, x[tag], x.nom].filter(Boolean).map(esc).join(' · ')}</small>
      <small><b>${eur(x.subvention ?? x.montant)}</b>${x.cout ? ` sur un coût de ${eur(x.cout)} (${pc(100 * x.subvention / x.cout, 0)})` : ''}</small></div>`).join('');
    const liste = (l, tag) => projets(l.slice(0, 8), tag) + (l.length > 8 ? replie(`Voir ${l.length - 8} projets de plus${l.length >= 120 ? ' (120 plus importants et récents)' : ''}`, projets(l.slice(8), tag)) : '');
    let h = '';
    const g = d.dgf;
    if (g) {
      const der = g.annees[g.annees.length - 1], prem = g.annees[0];
      const v = (s, k, a) => (s[k] && s[k][a] != null ? s[k][a] : null);
      const c = g.communes, tot = v(c, 'dgf', der), hab = tot != null && v(c, 'pop', der) ? tot / v(c, 'pop', der) : null;
      const evol = (s) => (v(s, 'dgf', prem) ? 100 * (v(s, 'dgf', der) / v(s, 'dgf', prem) - 1) : null);
      const signe = (x) => (x == null ? '' : `${x >= 0 ? '+' : '−'}${Math.abs(x).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} % depuis ${prem}`);
      const LIB = { forfaitaire: 'Dotation forfaitaire', dsr: 'Solidarité rurale (DSR)', dsu: 'Solidarité urbaine (DSU)', dnp: 'Péréquation (DNP)', interco: "Dotation d'intercommunalité", compensation: 'Dotation de compensation', dfm: 'Fonctionnement minimale (DFM)', dpu: 'Péréquation urbaine (DPU)' };
      const p = g.propre, tp = p ? v(p.series, 'dgf', der) : null;
      h += bloc(`Dotation globale de fonctionnement ${der}`, `<div class="indics">
          <div class="indic ${carto ? 'clic' : ''}" ${carto ? 'data-plus="dgf" title="Afficher sur la carte"' : ''}><b>${eur(tot)}</b><span>${S.level === 'com' ? 'versés à la commune' : 'versés aux communes'}</span><small>${signe(evol(c))}</small></div>
          <div class="indic"><b>${hab != null ? n0(hab) + ' €' : '—'}</b><span>par habitant</span><small>France ${n0(g.france_hab)} €</small></div>
          ${p && tp != null ? `<div class="indic"><b>${eur(tp)}</b><span>versés à ${p.qui}</span><small>${signe(evol(p.series))}</small></div>
          <div class="indic"><b>${v(p.series, 'pop', der) ? n0(tp / v(p.series, 'pop', der)) + ' €' : '—'}</b><span>par habitant, pour ${p.qui}</span></div>` : ''}</div>
        <div style="height:200px;margin-top:10px"><canvas id="g-dgf"></canvas></div>
        ${p ? `<table class="simple" style="margin-top:8px"><tr><th>DGF de ${p.qui === "l'intercommunalité" ? "l'intercommunalité" : 'du département'}</th><th class="num">${prem}</th><th class="num">${der}</th></tr>
          ${Object.keys(LIB).filter((k) => p.series[k] && v(p.series, k, der)).map((k) => `<tr><td>${LIB[k]}</td><td class="num">${eur(v(p.series, k, prem))}</td><td class="num">${eur(v(p.series, k, der))}</td></tr>`).join('')}
          <tr><td><b>Total</b></td><td class="num">${eur(v(p.series, 'dgf', prem))}</td><td class="num"><b>${eur(tp)}</b></td></tr></table>` : ''}
        <div class="source">Source : OFGL d'après la DGCL, montants notifiés ${esc(d.millesimes.dgf || '')}. Par habitant : rapporté à la population dite « DGF », qui ajoute les résidences secondaires. Le graphique détaille la dotation des communes ; les autres composantes (commune nouvelle, aménités rurales…) ne sont pas distinguées.</div>`,
        carto ? '<small class="muted">cliquez pour cartographier</small>' : '');
    }
    h += bloc("Dotations d'investissement de l'État", dot.n ? `<div class="indics">
        <div class="indic ${carto ? 'clic' : ''}" ${carto ? 'data-plus="dotations" title="Afficher sur la carte"' : ''}><b>${eur(dot.total)}</b><span>de subventions, 2020-2025</span>${d.population ? `<small>${n0(dot.total / d.population)} € par habitant</small>` : ''}</div>
        <div class="indic"><b>${n0(dot.n)}</b><span>projets soutenus</span><small>${eur(dot.cout)} d'investissements aidés</small></div></div>
      <div style="height:200px;margin-top:10px"><canvas id="g-dot"></canvas></div>${liste(dot.projets, 'dispositif')}
      <div class="source">Source : DGCL, projets financés par les dotations de soutien à l'investissement (DETR, DSIL, DSID, dotation politique de la ville), 2020 à 2025.${S.level === 'com' ? ' Projets portés par la commune ; ceux de l\'intercommunalité figurent sur sa fiche.' : ''}</div>`
      : '<div class="vide">Aucun projet recensé entre 2020 et 2025.</div>');
    h += bloc('Fonds vert', fv.n ? `<div class="indics">
        <div class="indic"><b>${eur(fv.total)}</b><span>engagés, 2023-2025</span>${d.population ? `<small>${n0(fv.total / d.population)} € par habitant</small>` : ''}</div>
        <div class="indic"><b>${n0(fv.n)}</b><span>projets soutenus</span></div></div>
      <table class="simple" style="margin-top:8px"><tr><th>Mesure</th><th class="num">Projets</th><th class="num">Montant</th></tr>
        ${fv.demarches.map((x) => `<tr><td>${esc(x.demarche || '—')}</td><td class="num">${n0(x.n)}</td><td class="num">${eur(x.montant)}</td></tr>`).join('')}</table>
      ${liste(fv.projets, 'demarche')}
      <div class="source">Source : ministère de la Transition écologique, projets subventionnés par le Fonds vert, 2023 à 2025. Projets localisés dans le territoire, quel que soit le porteur.</div>`
      : '<div class="vide">Aucun projet recensé entre 2023 et 2025.</div>');
    contenu.innerHTML = h;
    brancherCartes();
    if ($('#g-dgf')) {
      const c = d.dgf.communes, an = d.dgf.annees;
      const comp = [['forfaitaire', 'Forfaitaire', '#2b4acb'], ['dsr', 'Solidarité rurale', '#1d7a5f'], ['dsu', 'Solidarité urbaine', '#e0566f'], ['dnp', 'Péréquation', '#f0a81c']];
      const autres = an.map((a) => Math.max(0, ((c.dgf || {})[a] || 0) - comp.reduce((s, [k]) => s + ((c[k] || {})[a] || 0), 0)));
      graphique($('#g-dgf'), { type: 'bar', data: { labels: an, datasets: [...comp.filter(([k]) => c[k]).map(([k, lib, coul]) => ({ label: lib, backgroundColor: coul, data: an.map((a) => c[k][a] || 0) })),
        ...(autres.some((x) => x > 1) ? [{ label: 'Autres', backgroundColor: '#c9ced8', data: autres }] : [])] },
        options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
          plugins: { legend: { labels: { boxWidth: 8, boxHeight: 8, font: { size: 10.5 } } }, tooltip: { callbacks: { label: (x) => `${x.dataset.label} : ${eur(x.parsed.y)}` } } },
          scales: { x: { stacked: true }, y: { stacked: true, ticks: { callback: (v2) => eur(v2) } } } } });
    }
    if ($('#g-dot')) {
      const annees = [...new Set(dot.annees.map((x) => x.annee))].sort();
      const disp = [...new Set(dot.annees.map((x) => x.dispositif))];
      const coul = { DETR: '#1d7a5f', DSIL: '#2b4acb', 'DSIL Exceptionnelle': '#7f9cf5', 'DSIL RT': '#3b82c4', DPV: '#e0566f', DSID: '#f0a81c', 'DSID RT': '#f7c96b' };
      graphique($('#g-dot'), { type: 'bar', data: { labels: annees, datasets: disp.map((k) => ({ label: k, backgroundColor: coul[k] || '#8fa0e0', data: annees.map((a) => (dot.annees.find((x) => x.annee === a && x.dispositif === k) || {}).montant || 0) })) },
        options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
          plugins: { legend: { labels: { boxWidth: 8, boxHeight: 8, font: { size: 10.5 } } }, tooltip: { callbacks: { label: (x) => `${x.dataset.label} : ${eur(x.parsed.y)}` } } },
          scales: { x: { stacked: true }, y: { stacked: true, ticks: { callback: (v) => eur(v) } } } } });
    }
  }

  async function complementsEco(jeton) {
    const d = await api(`/api/plus/economie/${S.level}/${S.code}`).catch(() => null);
    const el = $('#eco-plus');
    if (!d || jeton !== S.jeton || !el) return;
    const carto = cartoPossible();
    let h = '';
    if (d.creations) {
      const s = d.creations.serie, der = s[s.length - 1], max = Math.max(...d.creations.secteurs.map((x) => x.n), 1);
      h += bloc("Créations d'entreprises", `<div class="indics">
          <div class="indic ${carto ? 'clic' : ''}" ${carto ? 'data-plus="creations" title="Afficher sur la carte"' : ''}><b>${n0(der.n)}</b><span>créations en ${der.annee}</span>${s.length > 5 ? `<small>${n0(s[s.length - 6].n)} en ${s[s.length - 6].annee}</small>` : ''}</div>
          <div class="indic"><b>${d.creations.formes.length ? pc(100 * (d.creations.formes.find((f) => f.nom === 'Entreprises individuelles') || { n: 0 }).n / der.n, 0) : '—'}</b><span>d'entreprises individuelles</span><small>micro-entrepreneurs compris</small></div></div>
        <div style="height:160px;margin-top:10px"><canvas id="g-crea"></canvas></div>
        ${d.creations.secteurs.map((x) => `<div class="rep"><div class="rep-l"><span>${esc(x.nom)}</span><b>${n0(x.n)}</b></div><div class="rep-b"><i style="width:${(100 * x.n / max).toFixed(1)}%"></i></div></div>`).join('')}
        <div class="source">Source : INSEE, créations d'entreprises ${d.creations.annee} (répertoire Sirene).</div>`);
    }
    if (d.salaires) {
      h += bloc('Salaires du secteur privé', `<table class="simple"><tr><th></th><th class="num">Ensemble</th><th class="num">Femmes</th><th class="num">Hommes</th><th class="num">France</th></tr>
        ${d.salaires.lignes.map((l, i) => `<tr ${i === 0 && carto ? 'class="clic" data-plus="salaire" title="Afficher sur la carte"' : ''}><td>${esc(l.nom)}</td><td class="num"><b>${l.ensemble ? n0(l.ensemble) + ' €' : '—'}</b></td><td class="num">${l.femmes ? n0(l.femmes) + ' €' : '—'}</td><td class="num">${l.hommes ? n0(l.hommes) + ' €' : '—'}</td><td class="num muted">${l.france ? n0(l.france) + ' €' : '—'}</td></tr>`).join('')}</table>
        <div class="source">Source : INSEE, base Tous salariés ${d.salaires.annee}. Salaire net mensuel moyen en équivalent temps plein, au lieu de résidence.</div>`);
    }
    if (d.tourisme && d.tourisme.lignes.length) {
      h += bloc('Hébergement touristique', `<table class="simple"><tr><th></th><th class="num">Établissements</th><th class="num">Capacité</th></tr>
        ${d.tourisme.lignes.map((l) => `<tr><td>${esc(l.nom)}</td><td class="num"><b>${n0(l.n)}</b></td><td class="num">${l.capacite ? `${n0(l.capacite)} ${l.unite}` : '—'}</td></tr>`).join('')}</table>
        <div class="source">Source : INSEE, capacités des hébergements touristiques au 1er janvier ${d.tourisme.annee}.</div>`);
    }
    el.innerHTML = h;
    el.querySelectorAll('[data-plus]').forEach((x) => x.addEventListener('click', () => cartographier('plus:' + x.dataset.plus)));
    if ($('#g-crea')) graphique($('#g-crea'), { type: 'bar', data: { labels: d.creations.serie.map((x) => x.annee), datasets: [{ label: 'Créations', data: d.creations.serie.map((x) => x.n), backgroundColor: '#2b4acb' }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { ticks: { callback: (v) => n0(v) } } } } });
  }

  // ------------------------------------------------------------ recherche par critères
  const UNITES_LIB = { com: 'communes', epci: 'intercommunalités', dep: 'départements' };
  const lireSel = () => { try { return JSON.parse(localStorage.getItem('atlas.selection') || 'null') || {}; } catch (e) { return {}; } };
  const ecrireSel = (s) => localStorage.setItem('atlas.selection', JSON.stringify(s));

  async function ongletSelection(jeton) {
    contenu.innerHTML = attente;
    if (!S.critDispo) S.critDispo = await api('/api/selection/criteres');
    if (jeton !== S.jeton) return;
    const dispo = S.critDispo.criteres, unites = S.critDispo.unites[S.level] || ['com'];
    const sel = lireSel();
    if (!unites.includes(sel.unite)) sel.unite = unites[0];
    if (!Array.isArray(sel.criteres) || !sel.criteres.length) sel.criteres = [{ cle: 'terr:population', op: '>=', valeur: '' }, { cle: 'plus:fin_taux_epargne', op: '>=', valeur: '' }];
    if (!S.elections.find((e) => e.id === sel.election)) sel.election = S.election;
    const info = (cle) => dispo.find((c) => c.cle === cle) || dispo[0];
    const groupes = [...new Set(dispo.map((c) => c.groupe))];
    let scores = null;  // candidats ou nuances du scrutin choisi, chargés à la demande

    const ligneCritere = (c, i) => {
      const k = info(c.cle), permis = sel.unite === 'com' || !k.cle.startsWith('prog:');
      return `<div class="crit" data-i="${i}">
        <select class="c-cle">${groupes.map((g) => `<optgroup label="${esc(g)}">${dispo.filter((x) => x.groupe === g && (sel.unite === 'com' || !x.cle.startsWith('prog:'))).map((x) => `<option value="${x.cle}" ${x.cle === c.cle ? 'selected' : ''}>${esc(x.nom)}</option>`).join('')}</optgroup>`).join('')}</select>
        ${c.cle === 'elec:score' ? `<select class="c-score">${(scores || []).map((s) => `<option value="${esc(s.cle)}" ${s.cle === c.score ? 'selected' : ''}>${esc(s.nom)}</option>`).join('') || '<option value="">Chargement…</option>'}</select>` : ''}
        ${k.booleen && permis ? '<span class="muted c-fixe">commune bénéficiaire</span>' : `<span class="c-seuil"><select class="c-op"><option value=">=" ${!['<=', 'entre'].includes(c.op) ? 'selected' : ''}>au moins</option><option value="<=" ${c.op === '<=' ? 'selected' : ''}>au plus</option><option value="entre" ${c.op === 'entre' ? 'selected' : ''}>entre</option></select>
          <input class="champ c-val" type="number" step="any" value="${esc(c.valeur ?? '')}" placeholder="${c.op === 'entre' ? 'min' : 'seuil'}">${c.op === 'entre' ? `<span class="muted">et</span><input class="champ c-val2" type="number" step="any" value="${esc(c.valeur2 ?? '')}" placeholder="max">` : ''}<small class="muted">${esc(k.unite)}</small></span>`}
        <button class="c-suppr" title="Retirer ce critère" ${sel.criteres.length < 2 ? 'disabled' : ''}>×</button></div>`;
    };
    const aElec = () => sel.criteres.some((c) => c.cle.startsWith('elec:'));
    const formulaire = () => `
      <div class="sel-ou"><span class="muted">Où chercher</span>
        <div class="sel-ou-l"><b>${esc(S.info.nom)}</b> <small class="muted">${esc(NIVEAUX[S.level].toLowerCase())}</small><button type="button" class="btn mini" id="sel-changer">Changer de zone</button></div>
        <div id="sel-zone-choix" hidden><div class="search" style="max-width:none"><input class="champ" id="sel-zone-q" style="width:100%" placeholder="Région, département, intercommunalité, ou « Ain 3 » pour une circonscription" autocomplete="off"><ul id="sel-zone-sugg" class="cmp-sugg" hidden></ul></div>
          <div class="liste-liens" style="margin-top:6px">${[{ level: 'fr', code: 'fr', nom: 'France entière' }, ...(S.info.parents || []).filter((p) => p.level !== 'fr')].filter((p) => !(p.level === S.level && p.code === S.code)).map((p) => `<a href="${lien(p.level, p.code, 'selection')}">${esc(p.nom)}</a>`).join('')}</div></div></div>
      <div class="sel-zone">Chercher les
        <select id="sel-unite">${unites.map((u) => `<option value="${u}" ${u === sel.unite ? 'selected' : ''}>${UNITES_LIB[u]}</option>`).join('')}</select> qui remplissent
        <select id="sel-mode"><option value="et" ${sel.mode !== 'ou' ? 'selected' : ''}>tous les critères</option><option value="ou" ${sel.mode === 'ou' ? 'selected' : ''}>au moins un des critères</option></select> :</div>
      <div id="sel-crits">${sel.criteres.map(ligneCritere).join('')}</div>
      ${aElec() ? `<label class="sel-scrutin">Scrutin <select id="sel-scrutin">${S.elections.map((e) => `<option value="${e.id}" ${e.id === sel.election ? 'selected' : ''}>${esc(e.nom)}</option>`).join('')}</select></label>` : ''}
      ${sel.unite === 'com' ? `<div class="liste-liens sel-prets"><span class="muted">Recherches prêtes :</span>
        <a href="#" data-pret="fragile" title="Taux d'épargne brute sous 7 % et capacité de désendettement au-delà de 12 ans">communes en difficulté financière</a>
        <a href="#" data-pret="solide" title="Taux d'épargne brute d'au moins 15 % et capacité de désendettement d'au plus 5 ans">communes aux finances solides</a></div>` : ''}
      <div class="sel-actions"><button class="btn" id="sel-ajout" ${sel.criteres.length >= 8 ? 'disabled' : ''}>+ Ajouter un critère</button>
        <button class="btn fort" id="sel-go">Rechercher</button></div>
      <div class="source">Ajoutez autant de critères que nécessaire (huit au plus) ; « entre » fixe une fourchette. Laissez un seuil vide pour afficher l'indicateur en colonne sans filtrer.</div>`;

    contenu.innerHTML = bloc('Recherche de territoires', '<div id="sel-form"></div>') + '<div id="sel-res"></div>';
    const form = $('#sel-form');
    const chargerScores = async () => {
      if (!sel.criteres.some((c) => c.cle === 'elec:score') || !sel.election) return;
      const r = await api(`/api/elections/resultats?election=${sel.election}&level=${S.level}&code=${encodeURIComponent(S.code)}`).catch(() => null);
      scores = r && !r.vide ? r.candidats.map((x) => ({ cle: x.cle, nom: x.nom })) : [];
      sel.criteres.forEach((c) => { if (c.cle === 'elec:score' && !scores.find((s) => s.cle === c.score)) { c.score = scores[0] ? scores[0].cle : ''; } });
      if (jeton === S.jeton) dessiner();
    };
    const lire = () => {
      form.querySelectorAll('.crit').forEach((el) => {
        const c = sel.criteres[+el.dataset.i]; if (!c) return;
        c.cle = el.querySelector('.c-cle').value;
        const op = el.querySelector('.c-op'), val = el.querySelector('.c-val'), sc = el.querySelector('.c-score');
        if (op) c.op = op.value;
        if (val) c.valeur = val.value;
        const val2 = el.querySelector('.c-val2'); c.valeur2 = val2 ? val2.value : (c.op === 'entre' ? c.valeur2 : '');
        if (sc) { c.score = sc.value; c.score_nom = sc.selectedOptions[0] ? sc.selectedOptions[0].textContent : ''; }
      });
      if ($('#sel-unite')) sel.unite = $('#sel-unite').value;
      if ($('#sel-mode')) sel.mode = $('#sel-mode').value;
      if ($('#sel-scrutin')) sel.election = $('#sel-scrutin').value;
      if (sel.unite !== 'com') sel.criteres = sel.criteres.filter((c) => !c.cle.startsWith('prog:'));
      if (!sel.criteres.length) sel.criteres = [{ cle: 'terr:population', op: '>=', valeur: '' }];
      ecrireSel(sel);
    };
    function dessiner() { form.innerHTML = formulaire(); }
    form.addEventListener('change', (e) => {
      const avantScrutin = sel.election, avaitScore = sel.criteres.some((c) => c.cle === 'elec:score');
      lire();
      if (e.target.id === 'sel-zone-q') return;
      if (e.target.matches('.c-cle, .c-op, #sel-unite, #sel-scrutin')) {
        dessiner();
        if (sel.election !== avantScrutin || (!avaitScore && sel.criteres.some((c) => c.cle === 'elec:score')) || (e.target.matches('.c-cle') && e.target.value === 'elec:score' && !scores)) { scores = sel.election !== avantScrutin ? null : scores; chargerScores(); }
      }
    });
    // Choix de la zone : une région, un département, une intercommunalité ou une circonscription
    let zProps = [], zTempo;
    form.addEventListener('input', (e) => {
      if (e.target.id !== 'sel-zone-q') return;
      const sugg = $('#sel-zone-sugg'), txt = e.target.value.trim();
      clearTimeout(zTempo);
      if (txt.length < 2) { sugg.hidden = true; return; }
      zTempo = setTimeout(async () => {
        zProps = (await api('/api/recherche?circos=1&q=' + encodeURIComponent(txt)).catch(() => [])).filter((r) => S.critDispo.unites[r.level]);
        sugg.innerHTML = zProps.map((r, i) => `<li data-i="${i}"><span>${esc(r.nom)}</span><small>${esc(r.detail)}</small></li>`).join('') || '<li class="muted">Aucune zone trouvée (les communes ne sont pas des zones de recherche)</li>';
        sugg.hidden = false;
      }, 140);
    });
    form.addEventListener('mousedown', (e) => {
      const li = e.target.closest('#sel-zone-sugg li[data-i]');
      if (li) { const r = zProps[+li.dataset.i]; lire(); location.hash = lien(r.level, r.code, 'selection'); }
    });
    form.addEventListener('click', (e) => {
      if (e.target.dataset.pret) {
        e.preventDefault(); lire();
        const pop = sel.criteres.find((c) => c.cle === 'terr:population') || { cle: 'terr:population', op: '>=', valeur: '' };
        sel.mode = 'et';
        sel.criteres = e.target.dataset.pret === 'fragile'
          ? [pop, { cle: 'plus:fin_taux_epargne', op: '<=', valeur: '7' }, { cle: 'plus:fin_desendettement', op: '>=', valeur: '12' }]
          : [pop, { cle: 'plus:fin_taux_epargne', op: '>=', valeur: '15' }, { cle: 'plus:fin_desendettement', op: '<=', valeur: '5' }];
        ecrireSel(sel); dessiner(); chercher(); return;
      }
      if (e.target.id === 'sel-changer') { const z = $('#sel-zone-choix'); z.hidden = !z.hidden; if (!z.hidden) $('#sel-zone-q').focus(); return; }
      if (e.target.id === 'sel-ajout') { lire(); sel.criteres.push({ cle: 'plus:fin_desendettement', op: '<=', valeur: '' }); ecrireSel(sel); dessiner(); }
      else if (e.target.classList.contains('c-suppr')) { lire(); sel.criteres.splice(+e.target.closest('.crit').dataset.i, 1); ecrireSel(sel); dessiner(); }
      else if (e.target.id === 'sel-go') { lire(); chercher(); }
    });
    form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.c-val, .c-val2')) { lire(); chercher(); } });
    dessiner();
    chargerScores();

    let tri = { col: -1, sens: -1 }, donnees = null, colCouleur = null;
    const COUL_SEL = '#c2410c';
    // Dégradé : plus le territoire dépasse le seuil du critère choisi, plus il est foncé
    function colorier() {
      const d = donnees; if (!d || !d.geo) return;
      const cols = d.colonnes.map((c, i) => ({ ...c, i })).filter((c) => c.format !== 'bool');
      if (colCouleur == null || !cols.find((c) => c.i === colCouleur)) colCouleur = (cols.find((c) => c.seuil && c.nom !== 'Population') || cols.find((c) => c.seuil) || cols[0] || { i: -1 }).i;
      const col = d.colonnes[colCouleur], inverse = col && col.op === '<=';
      const val = (l) => (colCouleur === -1 ? l.population : l.v[colCouleur]);
      const tries = d.lignes.map(val).filter((x) => x != null).sort((a, b) => a - b);
      const qt = (p) => tries[Math.min(tries.length - 1, Math.floor(p * (tries.length - 1)))];
      const min = qt(0.03), max = qt(0.97);
      const par = Object.fromEntries(d.lignes.map((l) => [l.code, val(l)]));
      d.geo.features.forEach((f) => {
        const x = par[f.properties.code];
        let t = x == null || max === min ? 0.7 : Math.max(0, Math.min(1, (x - min) / (max - min)));
        if (inverse) t = 1 - t;
        f.properties._c = melange(COUL_SEL, 0.3 + 0.7 * t);
      });
      map.getSource('sel').setData({ type: 'FeatureCollection', features: d.geo.features });
      S.selAffichee = true;
      const fm = (x) => (colCouleur === -1 ? n0(x) : fmtCol(x, col.format));
      const el = $('#legende');
      el.innerHTML = `<h4>${n0(d.total)} ${UNITES_LIB[d.unite]} trouvé${d.total > 1 ? (d.unite === 'com' ? 'es' : 's') : (d.unite === 'com' ? 'e' : '')}</h4>` +
        (tries.length > 1 && max !== min ? `<div>${esc(colCouleur === -1 ? 'Population' : col.nom)} ${col && col.unite ? `<span class="muted">(${esc(col.unite)})</span>` : ''}</div>
          <div class="degrade" style="background:linear-gradient(90deg, ${melange(COUL_SEL, inverse ? 1 : 0.3)}, ${melange(COUL_SEL, inverse ? 0.3 : 1)})"></div>
          <div class="bornes"><span>${fm(min)}</span><span>${fm(max)}</span></div>
          <div class="note">${inverse ? 'Plus foncé : valeur plus basse, donc critère plus largement rempli.' : 'Plus foncé : valeur plus élevée.'}</div>` : '') +
        (d.total > d.geo.features.length ? `<div class="note">${n0(d.geo.features.length)} territoires dessinés.</div>` : '');
      el.hidden = false;
    }
    const fmtCol = (v, f) => (v == null ? '—' : f === 'bool' ? 'oui' : fmtVal(v, f));
    const rendre = () => {
      const d = donnees, res = $('#sel-res');
      const lignes = [...d.lignes];
      if (tri.col === -2) lignes.sort((a, b) => tri.sens * a.nom.localeCompare(b.nom, 'fr'));
      else lignes.sort((a, b) => tri.sens * (((tri.col === -1 ? a.population : a.v[tri.col]) ?? -Infinity) - ((tri.col === -1 ? b.population : b.v[tri.col]) ?? -Infinity)));
      const fleche = (i) => (tri.col === i ? (tri.sens < 0 ? ' ▾' : ' ▴') : '');
      const max = 300;
      const colsCoul = d.colonnes.map((c, i) => ({ ...c, i })).filter((c) => c.format !== 'bool' && c.nom !== 'Population');
      res.innerHTML = bloc(`${n0(d.total)} ${UNITES_LIB[d.unite]} sur ${n0(d.examines)}`, d.total ? `
        <label class="sel-couleur">Colorer la carte selon <select id="sel-couleur"><option value="-1" ${colCouleur === -1 ? 'selected' : ''}>Population</option>${colsCoul.map((c) => `<option value="${c.i}" ${c.i === colCouleur ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select></label>
        <div class="table-large"><table class="simple tri"><tr><th data-c="-2">Nom${fleche(-2)}</th><th class="num" data-c="-1">Population${fleche(-1)}</th>
          ${d.colonnes.map((c, i) => (c.nom === 'Population' ? '' : `<th class="num" data-c="${i}" title="${esc(c.unite)}">${esc(c.nom)}${fleche(i)}</th>`)).join('')}</tr>
          ${lignes.slice(0, max).map((l) => `<tr class="clic" data-lien="${lien(l.level, l.code)}"><td>${esc(l.nom)}${l.level === 'com' ? ` <small class="muted">${esc(l.code.slice(0, l.code.startsWith('97') ? 3 : 2))}</small>` : ''}</td><td class="num">${n0(l.population)}</td>${l.v.map((x, i) => (d.colonnes[i].nom === 'Population' ? '' : `<td class="num">${fmtCol(x, d.colonnes[i].format)}</td>`)).join('')}</tr>`).join('')}</table></div>
        ${d.total > max ? `<div class="source">Les ${max} premiers résultats sont affichés ; l'export contient les ${n0(Math.min(d.total, 5000))} premiers par population.</div>` : ''}
        <div class="source">Les territoires trouvés sont coloriés sur la carte${d.total > 3000 ? ' (les 3 000 plus peuplés)' : ''}, du plus clair au plus foncé selon le critère choisi ci-dessus. Cliquez sur un en-tête pour trier, sur une ligne pour ouvrir le territoire.</div>`
        : '<div class="vide">Aucun territoire ne remplit tous ces critères. Essayez d\'assouplir un seuil.</div>',
        d.total ? '<button class="btn mini" id="sel-csv">Exporter (CSV)</button>' : '');
      res.querySelectorAll('th[data-c]').forEach((th) => th.addEventListener('click', () => { const c = +th.dataset.c; tri = { col: c, sens: tri.col === c ? -tri.sens : (c === -2 ? 1 : -1) }; rendre(); }));
      if ($('#sel-couleur')) $('#sel-couleur').addEventListener('change', (e) => { colCouleur = +e.target.value; colorier(); });
      res.querySelectorAll('tr[data-lien]').forEach((tr) => tr.addEventListener('click', () => { location.hash = tr.dataset.lien; }));
      if ($('#sel-csv')) $('#sel-csv').addEventListener('click', () => {
        const q2 = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
        const csv = [['Code', 'Nom', 'Population', ...d.colonnes.map((c) => `${c.nom}${c.unite ? ` (${c.unite})` : ''}`)].map(q2).join(';'),
          ...lignes.map((l) => [l.code, l.nom, l.population, ...l.v.map((x) => (x == null ? '' : String(x).replace('.', ',')))].map(q2).join(';'))].join('\r\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
        a.download = `atlas-${d.unite}-${S.info.nom.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.csv`;
        a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      });
    };
    S.selDonnees = () => donnees;
    async function chercher() {
      const res = $('#sel-res');
      res.innerHTML = attente;
      try {
        const r = await fetch('/api/selection', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ level: S.level, code: S.code, unite: sel.unite, mode: sel.mode || 'et', election: aElec() ? sel.election : null, criteres: sel.criteres }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.erreur || `Erreur ${r.status}`);
        if (jeton !== S.jeton || S.tab !== 'selection') return;
        donnees = d; tri = { col: -1, sens: -1 }; colCouleur = null;
        const cc = d.colonnes.map((c, i) => ({ ...c, i })).filter((c) => c.format !== 'bool');
        colCouleur = (cc.find((c) => c.seuil && c.nom !== 'Population') || cc.find((c) => c.seuil) || cc[0] || { i: -1 }).i;
        rendre();
        await quandCarte;
        map.getSource('points').setData(VIDE);
        // Contours des résultats (3 000 au plus), coloriés par colorier()
        const geo = d.total ? await fetch('/api/selection/geo', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ unite: d.unite, codes: d.lignes.slice(0, 3000).map((l) => l.code) }) }).then((x) => (x.ok ? x.json() : null)).catch(() => null) : { features: [] };
        if (jeton !== S.jeton || S.tab !== 'selection') return;
        if (geo) {
          const par = Object.fromEntries(d.lignes.map((l) => [l.code, l]));
          geo.features.forEach((f) => { const l = par[f.properties.code]; if (l) Object.assign(f.properties, { nom: l.nom, level: l.level }); });
          donnees.geo = geo;
          colorier();
          const b = etendue(geo.features);
          if (b) map.fitBounds(b, { padding: { top: 90, bottom: 70, left: 40, right: 40 }, duration: 600, maxZoom: 11 });
          return;
        }
        const pts = d.lignes.filter((l) => l.lon != null && l.lat != null).slice(0, 1500);  // secours : points si les contours manquent
        map.getSource('points').setData({ type: 'FeatureCollection', features: pts.map((l) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [l.lon, l.lat] },
          properties: { nom: l.nom, lien: lien(l.level, l.code), adresse: [`${n0(l.population)} habitants`, ...l.v.map((x, i) => (d.colonnes[i].nom === 'Population' ? null : `${d.colonnes[i].nom} : ${fmtCol(x, d.colonnes[i].format)}`)).filter(Boolean)].join(' · ') } })) });
      } catch (e) { res.innerHTML = `<div class="bloc erreur">Recherche impossible : ${esc(e.message)}</div>`; }
    }
    if (sel.criteres.some((c) => (c.valeur !== '' && c.valeur != null) || (c.valeur2 !== '' && c.valeur2 != null)) || sel.criteres.some((c) => info(c.cle).booleen)) chercher();
  }

  const RENDUS = { selection: ongletSelection, synthese: ongletSynthese, insee: ongletInsee, comparer: ongletComparer, elections: ongletElections, elus: ongletElus, economie: ongletEconomie, finances: ongletFinances, foncier: ongletFoncier, services: ongletServices, securite: ongletSecurite, aides: ongletAides };
  async function rendreOnglet() {
    nettoyerGraphiques();
    const jeton = S.jeton;
    if (carteProte && !['economie', 'selection'].includes(S.tab)) map.getSource('points').setData(VIDE);
    if (carteProte && S.tab !== 'selection' && S.selAffichee) { map.getSource('sel').setData(VIDE); S.selAffichee = false; if (!S.carte) $('#legende').hidden = true; }
    try { await RENDUS[S.tab](jeton); } catch (e) {
      if (jeton === S.jeton) contenu.innerHTML = `<div class="bloc erreur">Impossible de charger ces données : ${esc(e.message)}</div>`;
    }
  }

  // ---------------------------------------------------------------- navigation
  async function route() {
    const m = location.hash.match(/^#\/([a-z]+)\/([^/]+)(?:\/([a-z]+))?/);
    const level = m && NIVEAUX[m[1]] ? m[1] : 'fr';
    const code = m ? decodeURIComponent(m[2]) : 'fr';
    let tab = m && m[3] && ONGLETS[m[3]] ? m[3] : 'synthese';
    if (!ONGLETS_PAR_NIVEAU[level].includes(tab)) tab = ONGLETS_PAR_NIVEAU[level][0];
    const nouveau = level !== S.level || code !== S.code;
    S.tab = tab;
    majBoutonComparer();
    const metricAvant = S.metric;
    if (S.metricAuto) S.metric = tab === 'elections' ? 'gagnant' : 'aucun';
    if (!nouveau) {
      rendreOnglets(); majLienFiche();
      if (S.metric !== metricAvant) { rendreSelecteurs(); majCarte(); }
      return rendreOnglet();
    }
    S.level = level; S.code = code; S.cle = null; S.carte = null; ent.page = 1;
    if (S.metric === 'score') S.metric = 'gagnant';
    if (estInsee() && level === 'bv') { S.metric = 'aucun'; S.metricAuto = true; }
    const jeton = ++S.jeton;
    contenu.innerHTML = attente;
    $('#panel').scrollTop = 0;
    try {
      const [info, elections] = await Promise.all([
        api(`/api/territoire/${level}/${code}`),
        api(`/api/elections?level=${level}&code=${code}`),
      ]);
      if (jeton !== S.jeton) return;
      S.info = info; S.elections = elections;
      if (!elections.find((e) => e.id === S.election)) S.election = elections.length ? elections[0].id : null;
      rendreEntete(); rendreSelecteurs(); rendreOnglet();
      await Promise.all([majVilles(), chargerGeo(jeton)]);
      majProgrammes(); majLieux();
    } catch (e) {
      if (jeton === S.jeton) { contenu.innerHTML = `<div class="bloc erreur">Territoire introuvable ou source indisponible : ${esc(e.message)}</div>`; $('#chargement').hidden = true; }
    }
  }
  window.addEventListener('hashchange', route);
  api('/api/plus/indicateurs').then((l) => { S.indicPlus = l; if (S.info) rendreSelecteurs(); }).catch(() => {});
  api('/api/insee/indicateurs').then((l) => { S.indicateurs = l; if (S.info) rendreSelecteurs(); }).catch(() => {});
  Promise.all([api('/api/meta').catch(() => null), api('/api/plus/sources').catch(() => [])]).then(([m, src]) => {
    const meta = $('#meta');
    meta.innerHTML = `<button type="button" id="btn-sources" title="Sources et dates des données">Sources</button>`;
    const lignes = [['Résultats électoraux, élus, INSEE (recensement)', "Ministère de l'Intérieur, INSEE", m ? 'base du ' + dateFr(m.base) : ''], ...src.map((s) => [s.nom, s.producteur, s.millesime.replace(/(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1')])];
    const pop = document.createElement('div'); pop.id = 'sources-pop'; pop.hidden = true;
    pop.innerHTML = `<a id="lien-campagne" class="lien-campagne" href="/campagne">Mode campagne électorale →<small>Analyses par bureau de vote : priorités de terrain, objectif de voix, reports, simulateur</small></a><h4>Sources et millésimes</h4><table class="simple">${lignes.map(([n, p, d]) => `<tr><td>${esc(n)}<br><small class="muted">${esc(p)}</small></td><td class="num">${esc(d)}</td></tr>`).join('')}</table>`;
    document.body.appendChild(pop);
    if (S.info) majLienFiche();
    $('#btn-sources').addEventListener('click', (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; });
    document.addEventListener('click', (e) => { if (!e.target.closest('#sources-pop')) pop.hidden = true; });
  });
  route();
})();
