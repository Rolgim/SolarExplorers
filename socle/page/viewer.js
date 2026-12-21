/* =================================================================
   VUE 3D — maquette d'une sonde : rotation, zoom, pièces cliquables, vue éclatée.
   Version allégée de la vue d'Observatories v1.0 (src/app.js là-bas) : même lecture des maquettes quantifiées
   (positions converties en flottants pour le lancer de rayon), mêmes règles de surlignage.
   Viewer.open(stageEl, mission, { onPick(key|null), onState(text) }) ; Viewer.select(key) ; Viewer.explode(0..1) ; Viewer.parts([clés] | null) : pièces affichées.
   Fond spatial facultatif (ciel étoilé, Terre ou Lune sous l'engin) : mission.backdrop ou window.VIEWER_BACKDROP, voir « FOND » plus bas.
================================================================= */
var Viewer = (function(){
'use strict';
var REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
var renderer = null, scene, camera, key, fill, hemi, loader, M = null, host = null, opts = {}, raf = 0, sel = null, hov = null, spin = !REDUCED, ex = 0, vis = null;
var C = { az:0.5, el:0.25, dist:20 };
var models = {}, globe = null, globeFor = null, ring = null;
/* corps survolé et orbite (schéma de principe) : le corps est au centre de la scène, la sonde tourne autour de lui sur une orbite circulaire,
   côté instruments (nadir) toujours tourné vers le centre. Deux vues : « sonde » (caméra attachée à la sonde, le sol défile dessous) et
   « orbite » (caméra loin du corps, sonde agrandie). Ni les tailles, ni l'altitude, ni la vitesse, ni l'inclinaison ne sont à l'échelle. */
var O = { on:false, th:0.6, view:'probe', rb:1, inc:90, last:0, run:!REDUCED, k:1 }, carrier = null, sunDir = null;
var V2 = { az:0.4, el:0.35, dist:5 };   /* caméra de la vue d'orbite, en rayons du corps */
function setBody(t, R){
  if (globe){ scene.remove(globe); globe = null; } if (ring){ scene.remove(ring); ring = null; }
  var meta = t.body && (window.DATA_FILES || {})['tex-' + t.body.tex];
  O.on = !!meta;
  if (!meta) return false;
  O.rb = R * 30; O.inc = t.body.inc == null ? 90 : t.body.inc; O.k = O.rb * 0.14 / R;
  var tex = new THREE.TextureLoader().load('data/tex-' + t.body.tex + '.jpg'); tex.encoding = THREE.sRGBEncoding; tex.anisotropy = 4;
  globe = new THREE.Mesh(new THREE.SphereGeometry(O.rb, 128, 64), new THREE.MeshStandardMaterial({ map:tex, color:0x9a9a9a, roughness:1, metalness:0 }));
  scene.add(globe); globeFor = t.id;
  /* trace de l'orbite, visible en vue d'orbite seulement */
  var i = O.inc * Math.PI / 180, pts = [], ro = O.rb + R * O.k * 2.2;
  for (var a = 0; a <= 128; a++){ var th = a / 128 * 2 * Math.PI; pts.push(new THREE.Vector3(Math.cos(th) * ro, Math.sin(th) * Math.sin(i) * ro, Math.sin(th) * Math.cos(i) * ro)); }
  ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color:0x8fb8ff, transparent:true, opacity:0.55 }));
  scene.add(ring);   /* à part du globe : le globe tourne, pas l'orbite */
  return true;
}
/* repère de l'orbite au temps th : position p, direction du mouvement vel, verticale locale up */
function orbitFrame(){
  var i = O.inc * Math.PI / 180, u = new THREE.Vector3(1, 0, 0), v = new THREE.Vector3(0, Math.sin(i), Math.cos(i));
  var up = u.clone().multiplyScalar(Math.cos(O.th)).addScaledVector(v, Math.sin(O.th));
  var vel = u.clone().multiplyScalar(-Math.sin(O.th)).addScaledVector(v, Math.cos(O.th));
  var alt = O.view === 'orbit' ? M.radius * O.k * 2.2 : M.radius * 2.4;
  var q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(vel, up, vel.clone().cross(up)));
  return { p:up.clone().multiplyScalar(O.rb + alt), up:up, q:q };
}

/* FOND (option des sites sans corps survolé : vols habités, lanceurs) : ciel étoilé, et le corps au-dessus duquel se trouve l'engin
   (Terre en orbite basse ou pendant l'ascension, Lune en orbite lunaire, Terre au loin vue de la Lune). Activé par t.backdrop ou, pour tout le site,
   window.VIEWER_BACKDROP : 'pad' (pas de tir imaginaire, ciel de jour), 'leo' (orbite basse, 400 km), 'ascent' (ascension, 120 km), 'moon' (orbite lunaire, 110 km),
   ou { body:'earth'|'moon', alt:km, far:'earth', lon:rotation du globe en radians, dir:[x, y, z] direction du corps }. Texture du corps lue dans data/tex-<corps>.jpg (déclarée dans DATA_FILES), sinon étoiles seules.
   Il est dessiné dans une scène à part, autour d'une caméra qui ne fait que tourner avec celle de la vue : l'engin est un point devant le corps.
   Altitude et taille apparente du corps (et de la Terre vue de la Lune) à l'échelle ; étoiles décoratives, placées au hasard (pas un catalogue). */
var BG = { on:false, pad:null, day:null, scene:null, cam:null, body:null, atmo:null, far:null, light:null, sky:null, spinK:0 };
var BODY_R = { earth:6371, moon:1737.4 }, BACKDROPS = { pad:{ pad:true }, leo:{ body:'earth', alt:400 }, ascent:{ body:'earth', alt:120, lon:2.0 }, moon:{ body:'moon', alt:110, far:'earth' } };
function rnd(seed){ return function(){ seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function starField(){
  var g = new THREE.Group(), r = rnd(1961);
  [[2600, 1.3, 0.55], [420, 2.2, 0.85], [60, 3.2, 1]].forEach(function(L){
    var pos = new Float32Array(L[0] * 3), col = new Float32Array(L[0] * 3);
    for (var i = 0; i < L[0]; i++){ var z = 2 * r() - 1, a = 2 * Math.PI * r(), s = Math.sqrt(1 - z * z), b = L[2] * (0.45 + 0.55 * r()), tint = r();
      pos[i*3] = 4000 * s * Math.cos(a); pos[i*3+1] = 4000 * z; pos[i*3+2] = 4000 * s * Math.sin(a);
      col[i*3] = b * (tint > 0.85 ? 1 : tint < 0.15 ? 0.78 : 0.94); col[i*3+1] = b * 0.92; col[i*3+2] = b * (tint < 0.15 ? 1 : tint > 0.85 ? 0.72 : 0.9); }
    var geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.add(new THREE.Points(geo, new THREE.PointsMaterial({ size:L[1] * Math.min(2, window.devicePixelRatio || 1), sizeAttenuation:false, vertexColors:true, depthWrite:false })));
  });
  return g;
}
function texMat(name, tint){
  var tex = new THREE.TextureLoader().load('data/tex-' + name + '.jpg'); tex.encoding = THREE.sRGBEncoding; tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map:tex, color:tint, roughness:1, metalness:0 });
}
/* halo de l'atmosphère : pour chaque rayon de vue, éclat qui décroît avec l'altitude du point où le rayon frôle le plus la Terre (hauteur d'échelle H),
   côté jour seulement ; le disque de la Terre, dessiné avant, cache ce qui est derrière lui */
function atmoMat(c, R, H){
  return new THREE.ShaderMaterial({ side:THREE.BackSide, transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    uniforms:{ sun:{ value:new THREE.Vector3(0, 1, 0) }, ctr:{ value:c.clone() }, R:{ value:R }, H:{ value:H } },
    vertexShader:'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader:'uniform vec3 sun; uniform vec3 ctr; uniform float R; uniform float H; varying vec3 vW; void main(){ vec3 d = normalize(vW - cameraPosition); float t = max(dot(ctr - cameraPosition, d), 0.0); vec3 p = cameraPosition + d * t; ' +
      'float g = exp(-max(length(p - ctr) - R, 0.0) / H); float l = smoothstep(-0.25, 0.3, dot(normalize(p - ctr), sun)); gl_FragColor = vec4(vec3(0.33, 0.58, 1.0) * g * l * 1.2, 1.0); }' });
}
/* ciel de jour (fond 'pad') : dégradé du bleu au zénith au blanc bleuté à l'horizon, sol voilé sous l'horizon */
function dayMat(){
  return new THREE.ShaderMaterial({ side:THREE.BackSide, depthWrite:false, uniforms:{},
    vertexShader:'varying vec3 vW; void main(){ vW = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader:'varying vec3 vW; void main(){ float h = normalize(vW).y; vec3 zen = vec3(0.16, 0.36, 0.68), hor = vec3(0.78, 0.85, 0.9), gnd = vec3(0.55, 0.6, 0.6);' +
      'vec3 c = h > 0.0 ? mix(hor, zen, pow(h, 0.45)) : mix(hor, gnd, smoothstep(0.0, 0.08, -h)); gl_FragColor = vec4(c, 1.0); }' });
}
/* PAS DE TIR IMAGINAIRE (fond 'pad', site Lanceurs) : sol, aire de béton, table de lancement, carneau, tour de service en treillis avec deux bras,
   trois mâts paratonnerres. Ce n'est le pas de tir d'aucun lanceur réel ; tout est proportionné à la hauteur H du lanceur affiché. */
function buildPad(){
  var box = new THREE.Box3().setFromObject(M.root), size = box.getSize(new THREE.Vector3());
  var H = size.y, W = Math.max(size.x, size.z), y0 = box.min.y;
  /* couleurs données en sRGB, ramenées à l'éclairage de la vue comme les maquettes (× 0,35 en linéaire, prep.mjs) */
  var lc = function(c, k){ return new THREE.Color(c).convertSRGBToLinear().multiplyScalar(k || 0.35); };
  var g = new THREE.Group(), std = function(c, r){ return new THREE.MeshStandardMaterial({ color:lc(c), roughness:r == null ? 0.9 : r, metalness:0 }); };
  var add = function(geo, mat, x, y, z){ var m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  var hT = H * 0.05, top = y0, base = top - hT;
  /* sol : couleur de terrain près du pas de tir, qui se fond dans le voile de l'horizon au loin */
  var gr = new THREE.RingGeometry(0.001, H * 40, 96, 12), cols = [], p = gr.attributes.position, near = lc(0x66744a, 0.5), far = lc(0xc7d9e6, 0.42);
  for (var i = 0; i < p.count; i++){ var r = Math.hypot(p.getX(i), p.getY(i)), t = Math.min(1, Math.max(0, (r - H * 3) / (H * 30))); var c = near.clone().lerp(far, Math.pow(t, 0.7)); cols.push(c.r, c.g, c.b); }
  gr.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  var ground = add(gr, new THREE.MeshLambertMaterial({ vertexColors:true }), 0, base - H * 0.004, 0); ground.rotation.x = -Math.PI / 2;
  var pad = add(new THREE.CylinderGeometry(H * 0.75, H * 0.8, H * 0.008, 64), std(0x98968e), 0, base - H * 0.002, 0);
  add(new THREE.BoxGeometry(W * 1.5, hT, W * 1.5), std(0x45484d, 0.7), 0, base + hT / 2, 0);   /* table de lancement */
  add(new THREE.BoxGeometry(H * 0.6, H * 0.004, W * 0.7), std(0x202020), -W * 0.75 - H * 0.3, base + H * 0.001, 0);   /* carneau (sortie des jets) */
  /* tour de service : quatre montants, un cadre à chaque palier, des croisillons */
  var s = Math.max(W * 0.7, H * 0.12), tH = H * 1.08, tx = W / 2 + W * 0.35 + s / 2, steel = std(0x6a7078, 0.6), b = Math.max(s * 0.05, H * 0.004), n = Math.max(10, Math.round(tH / s * 1.6));
  [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(function(k){ add(new THREE.BoxGeometry(b, tH, b), steel, tx + k[0] * s / 2, base + tH / 2, k[1] * s / 2); });
  for (var j = 0; j <= n; j++){ var y = base + tH * j / n;
    add(new THREE.BoxGeometry(s, b * 0.8, b * 0.8), steel, tx, y, -s / 2); add(new THREE.BoxGeometry(s, b * 0.8, b * 0.8), steel, tx, y, s / 2);
    add(new THREE.BoxGeometry(b * 0.8, b * 0.8, s), steel, tx - s / 2, y, 0); add(new THREE.BoxGeometry(b * 0.8, b * 0.8, s), steel, tx + s / 2, y, 0);
    if (j < n){ var L = Math.hypot(s, tH / n), a = Math.atan2(tH / n, s), ym = y + tH / n / 2;
      [-1, 1].forEach(function(zz){ var d = add(new THREE.BoxGeometry(L, b * 0.7, b * 0.7), steel, tx, ym, zz * s / 2); d.rotation.z = (j % 2 ? a : -a); });
      [-1, 1].forEach(function(xx){ var d = add(new THREE.BoxGeometry(b * 0.7, b * 0.7, L), steel, tx + xx * s / 2, ym, 0); d.rotation.x = (j % 2 ? -a : a); }); } }
  add(new THREE.BoxGeometry(s * 1.1, b, s * 1.1), steel, tx, base + tH, 0);
  /* bras de service vers le lanceur (bras de l'équipage plus haut) */
  [0.62, 0.86].forEach(function(f){ var x1 = tx - s / 2, x0 = W * 0.18; add(new THREE.BoxGeometry(x1 - x0, H * 0.012, H * 0.02), std(0x8a8f96, 0.6), (x0 + x1) / 2, base + H * f, 0); });
  /* mâts paratonnerres */
  [0.4, 2.5, 4.6].forEach(function(a){ var R = H * 2.8; add(new THREE.CylinderGeometry(H * 0.006, H * 0.012, H * 1.25, 8), steel, Math.cos(a) * R, base + H * 0.625, Math.sin(a) * R); });
  return g;
}
function setBackdrop(t){
  var spec = t.backdrop || window.VIEWER_BACKDROP; if (typeof spec === 'string') spec = BACKDROPS[spec];
  if (BG.pad){ scene.remove(BG.pad); BG.pad = null; }
  BG.on = !!spec && !O.on; if (!BG.on) return;
  if (!BG.scene){ BG.scene = new THREE.Scene(); BG.cam = new THREE.PerspectiveCamera(35, 1, 0.2, 6000); BG.light = new THREE.DirectionalLight(0xffffff, 2.4);
    BG.scene.add(BG.light, new THREE.AmbientLight(0x1a2233, 0.6)); BG.sky = starField(); BG.scene.add(BG.sky);
    BG.day = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 16), dayMat()); BG.scene.add(BG.day); }
  BG.sky.visible = !spec.pad; BG.day.visible = !!spec.pad;
  if (spec.pad && M.meshes.length){ BG.pad = buildPad(); scene.add(BG.pad); }   /* engin sans maquette (simple point) : le ciel seul */
  [BG.body, BG.atmo, BG.far].forEach(function(o){ if (o) BG.scene.remove(o); }); BG.body = BG.atmo = BG.far = null;
  var files = window.DATA_FILES || {}, R = 100;   /* rayon du corps dans la scène du fond */
  if (spec.body && files['tex-' + spec.body]){
    var h = R * spec.alt / BODY_R[spec.body];
    var ball = new THREE.Mesh(new THREE.SphereGeometry(R, 160, 96), texMat(spec.body, spec.body === 'earth' ? 0xb4b4b4 : 0x9a9a9a));
    ball.rotation.set(0.35, spec.lon != null ? spec.lon : spec.body === 'earth' ? 4.2 : 0.8, 0.2); BG.body = new THREE.Group(); BG.body.add(ball);
    BG.body.position.fromArray(spec.dir || [0, -1, 0]).normalize().multiplyScalar(R + h);   /* dir : direction du centre du corps (défaut : sous l'engin) */ BG.scene.add(BG.body);
    if (spec.body === 'earth'){ BG.atmo = new THREE.Mesh(new THREE.SphereGeometry(R * 1.04, 96, 48), atmoMat(BG.body.position, R, R * 0.004)); BG.atmo.position.copy(BG.body.position); BG.scene.add(BG.atmo); }
    BG.spinK = 2 * Math.PI / 240;   /* le sol défile : un tour en 4 min (accéléré, comme le reste de la vue) */
  }
  if (spec.far === 'earth' && files['tex-earth']){
    /* Terre vue de la Lune : 384 400 km, rayon apparent à l'échelle (≈ 1°) */
    var d = 3000, r = d * BODY_R.earth / 384400;
    BG.far = new THREE.Mesh(new THREE.SphereGeometry(r, 64, 32), texMat('earth', 0xb4b4b4));
    BG.far.position.set(-0.5, 0.06, -0.86).normalize().multiplyScalar(d); BG.far.rotation.y = 1.2; BG.scene.add(BG.far);
  }
}
function drawBackdrop(dt){
  if (BG.body && O.run) BG.body.rotation.z += dt * BG.spinK;   /* autour de l'axe z du monde : le sol défile sous l'engin, le long de x */
  var s = key.position.clone().normalize(); BG.light.position.copy(s); if (BG.atmo) BG.atmo.material.uniforms.sun.value.copy(s);
  BG.cam.quaternion.copy(camera.quaternion); BG.cam.aspect = camera.aspect; BG.cam.updateProjectionMatrix();
  renderer.render(BG.scene, BG.cam); renderer.clearDepth();
}

function ok(){ return !!(window.THREE && THREE.GLTFLoader); }
function init(){
  if (renderer || !ok()) return !!renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias:true }); } catch(e){ renderer = null; return false; }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.outputEncoding = THREE.sRGBEncoding; renderer.autoClear = false;
  scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(35, 1, 0.05, 2000);
  key = new THREE.DirectionalLight(0xffffff, 2.6); fill = new THREE.DirectionalLight(0x8fb0e8, 0.45); hemi = new THREE.HemisphereLight(0xffffff, 0x223344, 0.5);
  scene.add(key, fill, hemi);
  loader = new THREE.GLTFLoader();
  var cv = renderer.domElement, drag = null;
  cv.setAttribute('aria-hidden', 'true');
  cv.addEventListener('pointerdown', function(e){ drag = { x:e.clientX, y:e.clientY, moved:false }; cv.setPointerCapture(e.pointerId); spin = false; });
  cv.addEventListener('pointermove', function(e){
    if (drag){ var dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      var c = cam(); c.az -= dx * 0.008; c.el = Math.max(globe && O.view === 'probe' ? -0.3 : BG.pad ? 0.02 : -1.4, Math.min(1.4, c.el + dy * 0.006)); drag.x = e.clientX; drag.y = e.clientY; cv.classList.add('dragging'); return; }
    var k = pick(e); if (k !== hov){ hov = k; highlight(); cv.classList.toggle('over-part', !!k); }
  });
  cv.addEventListener('pointerup', function(e){ cv.classList.remove('dragging'); if (drag && !drag.moved){ var k = pick(e); select(sel === k ? null : k); if (opts.onPick) opts.onPick(sel); } drag = null; });
  cv.addEventListener('pointerleave', function(){ if (hov){ hov = null; highlight(); } });
  cv.addEventListener('wheel', function(e){ e.preventDefault(); if (!M) return; var f = 1 + Math.sign(e.deltaY) * 0.1;
    if (cam() === V2) V2.dist = Math.max(1.6, Math.min(10, V2.dist * f)); else C.dist = Math.max(M.radius * 1.1, Math.min(M.radius * 8, C.dist * f)); }, { passive:false });
  return true;
}
function cam(){ return O.on && O.view === 'orbit' ? V2 : C; }
function pick(e){
  if (!M) return null;
  var r = renderer.domElement.getBoundingClientRect(), v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  var rc = new THREE.Raycaster(); rc.setFromCamera(v, camera);
  var hit = rc.intersectObjects(M.meshes.filter(function(o){ return o.visible; }), false)[0];
  return hit ? hit.object.userData.part || null : null;
}
function prepare(t, gltf){
  var inner = gltf.scene, root = new THREE.Group();
  /* three r128 ne dénormalise pas les attributs entiers côté CPU (lancer de rayon, boîtes) : positions converties en flottants */
  inner.traverse(function(o){
    if (!o.isMesh) return; var g = o.geometry, pa = g.attributes.position;
    if (!pa || !(pa.normalized || pa.isInterleavedBufferAttribute)) return;
    var arr = pa.array || pa.data.array, nm = pa.normalized, den = arr instanceof Int16Array ? 32767 : arr instanceof Uint16Array ? 65535 : arr instanceof Int8Array ? 127 : arr instanceof Uint8Array ? 255 : 1;
    var out = new Float32Array(pa.count * 3);
    for (var i = 0; i < pa.count; i++){ var x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i); if (nm){ x = Math.max(x/den, -1); y = Math.max(y/den, -1); z = Math.max(z/den, -1); } out[i*3] = x; out[i*3+1] = y; out[i*3+2] = z; }
    g.setAttribute('position', new THREE.BufferAttribute(out, 3)); g.boundingBox = null; g.boundingSphere = null; g.computeBoundingSphere();
  });
  inner.updateMatrixWorld(true);
  var box = new THREE.Box3().setFromObject(inner), size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  if (t.view && t.view.r){   /* longues antennes : on centre sur le module (pièce « bus ») plutôt que sur la boîte entière */
    var bb = new THREE.Box3(); inner.traverse(function(o){ if (!o.isMesh) return; for (var p = o; p && p !== inner; p = p.parent) if (/^bus(_\d+)?$/.test(p.name || '')){ bb.expandByObject(o); return; } });
    if (!bb.isEmpty()) bb.getCenter(ctr);
  }
  var s = t.unit || (t.axis ? t.size / size[t.axis] : 1);   /* unit : mètres par unité de la maquette ; sinon size le long de axis */
  inner.scale.setScalar(s); inner.position.copy(ctr).multiplyScalar(-s); root.add(inner); root.updateMatrixWorld(true);
  var R = { root:root, radius:(t.view && t.view.r) || size.length() * s / 2, meshes:[], parts:{} };   /* view.r : rayon de cadrage (antennes très longues exclues) */
  t.parts.forEach(function(p){ R.parts[p.key] = { meshes:[], box:new THREE.Box3() }; });
  inner.traverse(function(o){
    if (!o.isMesh) return;
    var k = null; for (var p = o; p && p !== root && !k; p = p.parent) if (R.parts[(p.name || '').replace(/_\d+$/, '')]) k = (p.name || '').replace(/_\d+$/, '');
    o.material = o.material.clone(); o.material.side = THREE.DoubleSide; o.userData.part = k; R.meshes.push(o);
    if (k){ R.parts[k].meshes.push(o); R.parts[k].box.expandByObject(o); }
  });
  /* vue éclatée : chaque pièce s'écarte du centre le long de la direction de son propre centre (schéma de principe) */
  for (var k in R.parts){ var P = R.parts[k]; if (P.box.isEmpty()) continue;
    var dir = P.box.getCenter(new THREE.Vector3()); if (dir.length() < R.radius * 0.15) dir.set(0, 0, 0); else dir.normalize().multiplyScalar(R.radius * 0.5);
    P.meshes.forEach(function(o){ o.userData.base = o.position.clone(); o.userData.ex = dir.clone().divideScalar(s); }); }   /* nœuds de la maquette sans rotation propre (seg_lib.js) */
  /* la maquette est tournée pour que le côté des instruments (nadir) regarde vers le bas : le corps survolé est toujours sous la sonde ;
     sans corps survolé, t.nadir (facultatif) oriente de même l'engin au-dessus du fond (soute de la navette tournée vers la Terre, par exemple) */
  R.q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3().fromArray(t.body ? t.body.nadir : t.nadir || [0, -1, 0]).normalize(), new THREE.Vector3(0, -1, 0));
  var top = new THREE.Group(); top.quaternion.copy(R.q); top.add(root); R.root = top;
  return R;
}
/* sonde sans maquette libre de droits : un point lumineux à la couleur de surlignage (schéma de principe) */
function placeholder(t){
  var g = new THREE.Mesh(new THREE.SphereGeometry(0.6, 24, 16), new THREE.MeshBasicMaterial({ color:0x3D7BFF }));
  var halo = new THREE.Mesh(new THREE.SphereGeometry(1.2, 24, 16), new THREE.MeshBasicMaterial({ color:0x8fb8ff, transparent:true, opacity:0.35, depthWrite:false }));
  var top = new THREE.Group(); top.add(g, halo);
  return { root:top, radius:(t.view && t.view.r) || 3, meshes:[], parts:{}, q:new THREE.Quaternion() };
}
function highlight(){
  if (!M) return;
  M.meshes.forEach(function(o){ var m = o.material, k = o.userData.part; if (!m.emissive) return;
    if (m.userData.c0 === undefined){ m.userData.c0 = m.color.clone(); m.userData.e0 = m.emissive.clone(); }
    m.emissive.copy(m.userData.e0); m.color.copy(m.userData.c0);
    if (k && k === sel){ m.emissive.setHex({{mark3d}}); m.emissiveIntensity = 0.35; }
    else if (k && k === hov){ m.emissive.setHex(0xffffff); m.emissiveIntensity = 0.1; }
    else if (sel) m.color.multiplyScalar(0.5); });
}
function resize(){ if (!host || !renderer) return; var w = host.clientWidth, h = host.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); }
function frame(now){
  raf = requestAnimationFrame(frame);
  if (!M || !host || !host.isConnected) return;
  var dt = O.last ? Math.min(0.1, (now - O.last) / 1000) : 0; O.last = now;
  M.meshes.forEach(function(o){ if (o.userData.base) o.position.copy(o.userData.base).addScaledVector(o.userData.ex, ex); });
  if (!O.on){
    if (spin) C.az += 0.0025;
    carrier.position.set(0, 0, 0); carrier.quaternion.identity(); carrier.scale.setScalar(1);
    var ce = Math.cos(C.el); camera.up.set(0, 1, 0); camera.position.set(Math.sin(C.az) * ce * C.dist, Math.sin(C.el) * C.dist, Math.cos(C.az) * ce * C.dist); camera.lookAt(0, 0, 0);
    renderer.clear(); if (BG.on) drawBackdrop(dt);
    return renderer.render(scene, camera);
  }
  if (O.run) O.th += dt * 2 * Math.PI / (O.view === 'orbit' ? 40 : 120);   /* un tour en 2 min (vue sonde) ou 40 s (vue d'orbite) : accéléré */
  if (O.run) globe.rotation.y += dt * 2 * Math.PI / 90;   /* le corps tourne aussi sur lui-même, vers l'est (un tour en 90 s : accéléré, schéma de principe) */
  var F = orbitFrame(), big = O.view === 'orbit';
  carrier.position.copy(F.p); carrier.quaternion.copy(F.q); carrier.scale.setScalar(big ? O.k : 1); ring.visible = big;
  if (big){
    var c2 = Math.cos(V2.el), d = V2.dist * O.rb; camera.up.set(0, 1, 0);
    camera.position.set(Math.sin(V2.az) * c2 * d, Math.sin(V2.el) * d, Math.cos(V2.az) * c2 * d); camera.lookAt(0, 0, 0);
  } else {
    var ce2 = Math.cos(C.el), off = new THREE.Vector3(Math.sin(C.az) * ce2, Math.sin(C.el), Math.cos(C.az) * ce2).multiplyScalar(C.dist).applyQuaternion(F.q);
    camera.up.copy(F.up); camera.position.copy(F.p).add(off); camera.lookAt(F.p);
  }
  renderer.clear(); renderer.render(scene, camera);
}
function open(el, t, o){
  opts = o || {}; host = el;
  if (!init()){ if (opts.onState) opts.onState('nogl'); return; }
  el.insertBefore(renderer.domElement, el.firstChild); resize();
  if (!raf) { window.addEventListener('resize', resize); frame(); }
  sel = null; hov = null; ex = 0; vis = null;
  if (M && carrier) carrier.remove(M.root);
  var show = function(R){ M = R; if (!carrier){ carrier = new THREE.Group(); scene.add(carrier); } carrier.add(M.root); C.az = t.view.az; C.el = t.view.el; C.dist = M.radius * 2 * t.view.dist;
    var hasBody = setBody(t, M.radius); setBackdrop(t); O.last = 0;
    /* Soleil : direction fixe dans l'espace, surtout hors du plan de l'orbite pour que la sonde reste éclairée (schéma de principe) */
    if (hasBody){ var i = O.inc * Math.PI / 180; sunDir = new THREE.Vector3(0.55, 0, 0).add(new THREE.Vector3(0, -Math.cos(i), Math.sin(i)).multiplyScalar(0.8)).add(new THREE.Vector3(0, 0.25, 0)).normalize(); key.position.copy(sunDir).multiplyScalar(O.rb * 4); fill.position.copy(sunDir).multiplyScalar(-O.rb * 4); }
    else { key.position.fromArray(t.sun); if (!t.nadir) key.position.applyQuaternion(M.q); key.position.multiplyScalar(M.radius * 4);   /* t.nadir : Soleil fixe dans le ciel du fond, pas tourné avec l'engin */
      fill.position.set(-0.6, -0.2, -0.5); }
    highlight(); applyVis();
    camera.near = M.radius * 0.02; camera.far = (hasBody ? O.rb * 20 : M.radius * 200); camera.updateProjectionMatrix();
    if (opts.onState) opts.onState('ready', hasBody); };
  if (models[t.id]) return show(models[t.id]);
  if (!t.file) return show(models[t.id] = placeholder(t));
  if (opts.onState) opts.onState('loading');
  var url = t.file;
  fetch(url).then(function(r){ if (!r.ok) throw new Error(r.status); return /\.txt$/.test(url) ? r.text().then(function(b){ var s = atob(b.trim()), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a.buffer; }) : r.arrayBuffer(); })
    .then(function(buf){ loader.parse(buf, '', function(g){ show(models[t.id] = prepare(t, g)); }, function(e){ if (opts.onState) opts.onState('error'); }); })
    .catch(function(){ if (opts.onState) opts.onState('error'); });
}
function select(k){ sel = k || null; highlight(); }
/* pièces affichées : liste de clés (les autres sont cachées, les maillages sans pièce restent), null pour tout montrer ;
   sert aux stations montrées module par module selon la date (site des vols habités) */
function applyVis(){ if (M) M.meshes.forEach(function(o){ o.visible = !vis || !o.userData.part || vis.indexOf(o.userData.part) >= 0; }); }
return { open:open, select:select, parts:function(keys){ vis = keys || null; applyVis(); }, explode:function(v){ ex = v; }, spin:function(v){ spin = v && !REDUCED; },
  reset:function(t){ if (M){ C.az = t.view.az; C.el = t.view.el; C.dist = M.radius * 2 * t.view.dist; V2.az = 0.4; V2.el = 0.35; V2.dist = 5; } },
  view:function(v){ if (v) O.view = v; return O.view; }, run:function(v){ if (v != null){ O.run = !!v; spin = !!v && !REDUCED; } return O.run; },
  hasOrbit:function(){ return O.on; }, available:ok };
})();
