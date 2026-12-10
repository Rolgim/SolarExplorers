/* Frise commune (piste e) : écrit data/timeline.json, la liste datée des engins du site, en français et en anglais.
   Appelé par socle/build.js quand site.json a une clé « timeline » ; à la main : node socle/data/timeline.js.
   La page d'accueil (Rolgim/rolgim.github.io, tools/timeline.js) réunit les fichiers des cinq sites en une seule frise.

   site.json : "timeline": { "kind": ["sondes", "probes"], "js": [fichiers dans l'ordre, comme la clé js ; finir par "timeline.js"] }
   Les fichiers sont exécutés deux fois hors navigateur (OBS_LANG = 'fr' puis 'en'), avec un document vide : ils ne doivent
   rien faire d'autre à leur chargement que définir des données. Le dernier, src/timeline.js, propre au site, définit
     function TIMELINE(){ return [ entrée, … ]; }     (dans la langue courante, OBS_LANG)
   entrée : { id, name, short, start:'AAAA-MM-JJ', end:'AAAA[-MM[-JJ]]' | null, status:'active'|'ended'|'dev',
              targets:[clés de TARGETS ci-dessous], agency:texte, agencies:[clés d'AGENCIES] (sinon tirées du texte agency),
              src:{ t, p, u } (source de la date de début), endSrc:{ t, p, u }, events:[{ date:'AAAA[-MM[-JJ]]', label, src }], route:'id' }
   route : ancre de la fiche sur le site (#fr-<route>, #en-<route>) ; par défaut id.
   Le fichier ne contient pas de date de génération : il ne change que si le registre change. */
const fs = require('fs'), path = require('path'), vm = require('vm');

/* cibles communes aux cinq sites (filtre « cible » de la frise) */
const TARGETS = {
  sun:['Soleil', 'Sun'], mercury:['Mercure', 'Mercury'], venus:['Vénus', 'Venus'], earth:['Terre', 'Earth'], moon:['Lune', 'Moon'],
  mars:['Mars', 'Mars'], jupiter:['Jupiter', 'Jupiter'], saturn:['Saturne', 'Saturn'], titan:['Titan', 'Titan'],
  universe:['Univers (astronomie)', 'Universe (astronomy)'], orbit:['Orbite terrestre (vols habités)', 'Earth orbit (crewed flights)'],
  space:['Accès à l\'espace (lanceurs)', 'Access to space (launchers)']
};
/* agences, pays et industriels reconnus dans le texte « agency » : [motif, clé] ; noms affichés : AGENCY_NAMES */
const AGENCIES = [['NASA'], ['ESA'], ['CNES'], ['ASI'], ['DLR'], ['JAXA'], ['ISAS', 'JAXA'], ['ISRO'], ['KARI'], ['CSA'], ['ASC', 'CSA'], ['NOAA'], ['USGS'],
  ['EUMETSAT'], ['UKSA'], ['CNSA', 'china'], ['CMSA', 'china'], ['CASC', 'china'], ['Roscosmos', 'russia'], ['URSS', 'russia'], ['USSR', 'russia'],
  ['US Air Force', 'usaf'], ['SpaceX'], ['Boeing'], ['United Launch Alliance', 'ULA'], ['ULA'], ['Arianespace']];
const AGENCY_NAMES = { CSA:['ASC (Canada)', 'CSA (Canada)'], china:['Chine (CNSA, CMSA, CASC)', 'China (CNSA, CMSA, CASC)'],
  russia:['URSS et Russie (Roscosmos)', 'USSR and Russia (Roscosmos)'], usaf:['US Air Force', 'US Air Force'] };
function agenciesOf(text){
  const out = [];
  for (const [k, v] of AGENCIES) if (new RegExp('\\b' + k + '\\b').test(text || '') && out.indexOf(v || k) < 0) out.push(v || k);
  return out;
}

function run(ROOT, S, lang){
  const store = {};
  const el = () => ({ setAttribute(){}, getAttribute(){ return null; }, appendChild(){}, classList:{ add(){}, remove(){}, toggle(){} }, style:{} });
  const document = { documentElement:el(), body:el(), getElementById(){ return null; }, querySelector(){ return null; }, querySelectorAll(){ return []; },
    createElement:el, addEventListener(){} };
  const ctx = { console, Math, JSON, Date, document, navigator:{ userAgent:'node' }, location:{ hash:'#' + lang + '-', search:'' },
    localStorage:{ getItem:k => store[k] || null, setItem:(k, v) => { store[k] = v; } }, addEventListener(){}, matchMedia:() => ({ matches:false, addEventListener(){} }),
    requestAnimationFrame(){}, setTimeout(){}, history:{ replaceState(){} } };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  const tok = s => s.replace(/\{\{(\w+)\}\}/g, (m, k) => S[k]);
  const file = f => f.startsWith('socle:') ? tok(fs.readFileSync(path.join(__dirname, '..', 'page', f.slice(6)), 'utf8'))
    : f === '@registry' ? fs.readFileSync(path.join(ROOT, 'src', S.registry.file), 'utf8') : fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
  for (const f of S.timeline.js) vm.runInContext(file(f), ctx, { filename:f });
  if (ctx.OBS_LANG !== lang) throw new Error('langue non appliquée (' + ctx.OBS_LANG + ' au lieu de ' + lang + ')');
  if (typeof ctx.TIMELINE !== 'function') throw new Error('src/timeline.js doit définir function TIMELINE()');
  return JSON.parse(JSON.stringify(ctx.TIMELINE()));
}

const DAY = /^\d{4}-\d{2}-\d{2}$/, PART = /^\d{4}(-\d{2}(-\d{2})?)?$/;   /* début au jour près ; fin et étapes : année ou mois acceptés */
const src = s => s && s.u ? { t:s.t || '', p:s.p || '', u:s.u } : null;
const both = (a, b) => JSON.stringify(a) === JSON.stringify(b) ? a : { fr:a, en:b };   /* texte commun aux deux langues, ou { fr, en } */

function timeline(ROOT){
  const S = JSON.parse(fs.readFileSync(path.join(ROOT, 'site.json'), 'utf8'));
  if (!S.timeline) return null;
  const fr = run(ROOT, S, 'fr'), en = run(ROOT, S, 'en'), E = Object.fromEntries(en.map(x => [x.id, x]));
  const items = fr.map(a => {
    const b = E[a.id];
    if (!b) throw new Error('timeline : ' + a.id + ' absent en anglais');
    if (!DAY.test(a.start)) throw new Error('timeline : date de début invalide pour ' + a.id + ' : ' + a.start);
    if (a.end && !PART.test(a.end)) throw new Error('timeline : date de fin invalide pour ' + a.id + ' : ' + a.end);
    if (!src(a.src)) throw new Error('timeline : pas de source pour la date de début de ' + a.id);
    for (const t of a.targets || []) if (!TARGETS[t]) throw new Error('timeline : cible inconnue « ' + t + ' » (' + a.id + ')');
    const st = a.status || (a.end ? 'ended' : 'active');
    if (['active', 'ended', 'dev'].indexOf(st) < 0) throw new Error('timeline : état inconnu ' + st);
    const o = { id:a.id, route:a.route || a.id, name:both(a.name, b.name), short:both(a.short || a.name, b.short || b.name), start:a.start, end:a.end || null, status:st,
      targets:a.targets || [], agencies:a.agencies || agenciesOf(a.agency), agency:both(a.agency, b.agency), src:both(src(a.src), src(b.src)) };
    if (a.end) o.endSrc = both(src(a.endSrc), src(b.endSrc));
    o.events = (a.events || []).map((e, i) => {
      if (!PART.test(e.date)) throw new Error('timeline : date invalide (' + a.id + ', étape ' + i + ')');
      const f = b.events && b.events[i] || e;
      return { date:e.date, label:both(e.label, f.label), src:both(src(e.src), src(f.src)) };
    });
    return o;
  }).sort((x, y) => x.start < y.start ? -1 : x.start > y.start ? 1 : x.id < y.id ? -1 : 1);
  const out = { version:1, site:S.name, title:{ fr:S.artifactTitle, en:S.title }, kind:{ fr:S.timeline.kind[0], en:S.timeline.kind[1] },
    url:'https://rolgim.github.io/' + S.name + '/', mark:S.mark,
    targets:Object.fromEntries(Object.entries(TARGETS).map(([k, v]) => [k, { fr:v[0], en:v[1] }])),
    agencies:Object.fromEntries([...new Set(items.flatMap(i => i.agencies))].sort().map(k => [k, AGENCY_NAMES[k] ? { fr:AGENCY_NAMES[k][0], en:AGENCY_NAMES[k][1] } : k])), items };
  fs.mkdirSync(path.join(ROOT, 'data'), { recursive:true });
  fs.writeFileSync(path.join(ROOT, 'data', 'timeline.json'), JSON.stringify(out, null, 1) + '\n');
  return out;
}
module.exports = timeline;
module.exports.TARGETS = TARGETS;
module.exports.agenciesOf = agenciesOf;
if (require.main === module){
  const out = timeline(process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', '..'));
  console.log(out ? 'data/timeline.json : ' + out.items.length + ' entrées' : 'site.json sans clé « timeline »');
}
