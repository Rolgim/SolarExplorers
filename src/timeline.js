/* Frise commune (page d'accueil, piste e) : une entrée par sonde, tirée du registre MISSIONS.
   Lu seulement par socle/data/timeline.js au moment de la construction (écrit data/timeline.json) ; pas chargé par la page. */
function TIMELINE(){
  var EV = { flyby:'Survol', arrival:'Arrivée', orbit:'Mise en orbite', landing:'Atterrissage de Huygens' };
  var TG = { 'Mercure':'mercury', 'Vénus':'venus', 'Terre':'earth', 'Lune':'moon', 'Mars':'mars', 'Jupiter':'jupiter', 'Saturne':'saturn', 'Titan':'titan' };
  var sep = OBS_LANG === 'en' ? ': ' : '\u00a0: ';
  return MISSIONS.map(function(m){
    var ev = m.events || [], L = ev.filter(function(e){ return e.type === 'launch'; })[0], E = ev.filter(function(e){ return e.type === 'end'; })[0];
    return { id:m.id, name:m.name, short:m.short, start:L.date, end:E ? E.date : null, src:m.refs[L.ref], endSrc:E ? m.refs[E.ref] : null,
      agency:m.agency, targets:m.targets.map(function(t){ return TG[t]; }),
      events:ev.filter(function(e){ return EV[e.type]; }).map(function(e){
        return { date:e.date, label:OBS_T(EV[e.type]) + (e.type === 'landing' ? '' : sep + OBS_T(e.body)), src:m.refs[e.ref] }; }) };
  });
}
