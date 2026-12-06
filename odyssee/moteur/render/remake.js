// odyssee/moteur/render/remake.js — essai « remake » du rendu (d'office sur la branche remake-gen4, ?remake=0 pour le couper) :
//   1. une lumière de direction fixe (du nord-ouest, comme les tuiles de Pokémon) : chaque arbre, bâtiment, rebord
//      porte une ombre douce et teintée sur le sol ;
//   2. le vent : les arbres ondulent, des rafales passent sur les hautes herbes, des ombres de nuages glissent.
// Les matériaux du jeu restent des MeshBasicMaterial (couleurs du jeu intactes) : l'ombre est lue dans la carte
// d'ombre de three.js et multipliée à la fin. Rien n'est dessiné en plus : on ajoute seulement de la lumière.
import { peindreSol } from './sol-gen4.js';
import * as THREE from 'three';
import { GLTFLoader } from '../../../shared/vendor/three/GLTFLoader.js';

// branche remake-gen4 : le rendu remake est là d'office (?remake=0 pour revenir au rendu d'avant)
export const REMAKE_ACTIF = typeof location !== 'undefined' && new URLSearchParams(location.search).get('remake') !== '0';

/** réglages (le labo peut les changer à chaud) */
export const R = {
  gen4: typeof location === 'undefined' || new URLSearchParams(location.search).get('sol') !== 'hgss',   // sol du programme (sol-gen4.js) ; ?sol=hgss : les textures du jeu repeintes
  azimut: 138,         // d'où vient la lumière : 135° = nord-ouest (haut gauche de l'écran)
  elevation: 34,       // hauteur du soleil (degrés) : soleil bas, ombres longues
  ombre: 0.92,         // force de l'ombre portée
  teinte: [0.36, 0.5, 0.62],    // couleur de l'ombre (linéaire) : bleu-vert, jamais noire
  soleil: [1.16, 1.05, 0.84],   // couleur de ce qui est au soleil : chaude
  nuages: 0.1,         // force des ombres de nuages
  brume: 0.3,          // voile chaud qui vient du coin de la lumière
  sapin: 0.6,          // échelle du modèle de sapin (1 unité = 1 case) : Sapin_fin, 3,1 m de haut, 1,27 m de large
  volume: true,        // hautes herbes, conifères, rebords et fleurs en volume ; sol peint
  vent: 1,             // amplitude du vent (0 = immobile)
  rafales: 0.07,       // éclat des rafales sur les hautes herbes
  // ciel : « jour » (soleil fixe, réglé par azimut / elevation), « cycle » (le soleil tourne, puis la nuit vient : la
  // lune éclaire en bleu et porte les ombres, comme une nuit américaine), « nuit » (la nuit seule) ; ?ciel=… &heure=…
  ciel: (typeof location !== 'undefined' && new URLSearchParams(location.search).get('ciel')) || 'cycle',
  heure: +((typeof location !== 'undefined' && new URLSearchParams(location.search).get('heure')) || 9),   // heure au lancement
  jour: 12,            // durée d'une journée entière (minutes) en mode cycle
};

if (REMAKE_ACTIF && typeof window !== 'undefined') window.__remake = R;

const U = {
  uTemps: { value: 0 },
  uOmbre: { value: null },
  uOmbreMat: { value: null },
  uOmbreTexel: { value: 1 / 2048 },
  uOmbreForce: { value: R.ombre },
  uTeinte: { value: new THREE.Vector3(...R.teinte) },
  uSoleil: { value: new THREE.Vector3(...R.soleil) },
  uVersSoleil: { value: new THREE.Vector3(0, 1, 0) },
  uDetail: { value: null },
  uNuages: { value: null },
  uNuagesForce: { value: R.nuages },
  uVent: { value: R.vent },
  uRafales: { value: R.rafales },
  uDirVent: { value: new THREE.Vector2(0.8, 0.6) },
};

/** une texture de nuages qui boucle : des taches douces de tailles variées */
function texNuages() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  let s = 7; const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 26; i++) {
    const x = r() * S, y = r() * S, rr = S * (0.06 + 0.11 * r());
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rr);
      gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x + dx, y + dy, rr, 0, 6.2832); g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace;
  return t;
}

const ARBRE = /^tree|^bush|^etc_a$/, HERBE_HAUTE = /^egrass/;
const CONIFERE = /^tree01(gs|_re)$/, SOL = /^(grass0\d(gs)?$|grass02_r|road0|flower03|fieldkk|beach0|egrass$|ngrass|lgreen)/;
const CACHE = /^(allpeak|egrass_|grass0\d_a$|flower0[12]$)/;   // remplacés par du volume

/**
 * Prépare un mesh d'une carte de HGSS : il porte une ombre, il la reçoit (selon l'inclinaison de chaque face : le sol
 * oui, les façades et les arbres dressés non, sinon ils s'ombrent eux-mêmes en stries), et le vent le fait bouger
 * s'il est un arbre.
 */
export function preparer(mesh, nom = '', o = {}) {
  const mat = mesh.material, geo = mesh.geometry;
  const sol = !o.volume && R.volume && (SOL.test(nom) || !!o.gen), gen = sol && o.gen, mouille = gen && o.mouille !== undefined;
  mesh.userData.rem = nom;
  const bord = sol && !gen && /_r\d?$/.test(nom) && mat.map?.image?.data ? deuxCouleurs(mat.map.image.data) : null;
  if (sol && mat.map) { const t = mat.map; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; }
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  // ce qui est translucide (eau, verre) ne porte pas d'ombre ; l'ombre dessinée au pied des bâtiments non plus
  const arbre = !o.volume && ARBRE.test(nom), herbe = !o.volume && HERBE_HAUTE.test(nom), vent = arbre || o.vent;
  mesh.castShadow = o.porte ?? ((arbre || !(mat.transparent && !(mat.alphaTest > 0))) && nom !== 'h_kage' && nom !== 'f_kage');
  if (arbre) {
    // Les arbres de HGSS sont des panneaux penchés vers l'arrière (le haut est plus au nord que le pied) : leur ombre
    // tomberait sous eux. Pour la carte d'ombre, chaque panneau est redressé sur son pied (aRedr), comme un arbre debout.
    // aHaut : hauteur au-dessus du pied (pour le vent). Un panneau = deux triangles = six sommets.
    const p = geo.getAttribute('position'), n = p.count, h = new Float32Array(n), dz = new Float32Array(n), dx = new Float32Array(n);
    for (let q = 0; q + 6 <= n; q += 6) {
      let ymin = Infinity, ymax = -Infinity;
      for (let i = q; i < q + 6; i++) { ymin = Math.min(ymin, p.getY(i)); ymax = Math.max(ymax, p.getY(i)); }
      // pied : moyenne des sommets du bas ; sommet : moyenne des sommets du haut
      let zb = 0, xb = 0, nb = 0, zt = 0, xt = 0, nt = 0;
      for (let i = q; i < q + 6; i++) {
        if (p.getY(i) - ymin < 0.05) { zb += p.getZ(i); xb += p.getX(i); nb++; }
        else if (ymax - p.getY(i) < 0.05) { zt += p.getZ(i); xt += p.getX(i); nt++; }
      }
      const pz = nb && nt ? (zb / nb - zt / nt) / Math.max(0.01, ymax - ymin) : 0, px = nb && nt ? (xb / nb - xt / nt) / Math.max(0.01, ymax - ymin) : 0;
      for (let i = q; i < q + 6; i++) { h[i] = p.getY(i) - ymin; dz[i] = h[i] * pz; dx[i] = h[i] * px; }
    }
    geo.setAttribute('aHaut', new THREE.BufferAttribute(h, 1));
    geo.setAttribute('aRedr', new THREE.BufferAttribute(new Float32Array([...Array(n)].flatMap((_, i) => [dx[i], dz[i]])), 2));
    mesh.customDepthMaterial = profondeurVent(mat);
  }
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTemps; uniform float uVent; uniform vec2 uDirVent;
        ${vent ? 'attribute float aHaut;' : ''}
        varying vec3 vRWP; varying float vRecoit; varying vec3 vRN;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        ${vent ? `{ vec4 o0 = vec4(${o.vent ? '0.0, 0.0, 0.0' : 'transformed'}, 1.0);
          #ifdef USE_INSTANCING
            o0 = instanceMatrix * o0;
          #endif
          vec4 wp0 = modelMatrix * o0;
          float k = aHaut * aHaut * ${(o.souplesse ?? 0.012).toFixed(4)} * uVent;
          float s = sin(uTemps * 1.7 + wp0.x * 0.55 + wp0.z * 0.35) + 0.4 * sin(uTemps * 3.1 + wp0.x * 1.3);
          transformed.xz += uDirVent * s * k; }` : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 rwp = vec4(transformed, 1.0); vec3 rn = normal;
        #ifdef USE_INSTANCING
          rwp = instanceMatrix * rwp; rn = mat3(instanceMatrix) * rn;
        #endif
        vRWP = (modelMatrix * rwp).xyz; vRN = normalize(mat3(modelMatrix) * rn);
        vRecoit = ${o.recoit !== undefined ? Number(o.recoit).toFixed(2) : arbre ? '0.75' : 'smoothstep(0.7, 0.92, abs(vRN.y))'};`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        #include <packing>
        uniform float uTemps; uniform sampler2D uOmbre; uniform mat4 uOmbreMat; uniform float uOmbreTexel;
        uniform float uOmbreForce; uniform vec3 uTeinte; uniform sampler2D uNuages; uniform float uNuagesForce;
        uniform float uRafales; uniform vec2 uDirVent; uniform vec3 uSoleil; uniform vec3 uVersSoleil; uniform sampler2D uDetail;
        varying vec3 vRWP; varying float vRecoit; varying vec3 vRN;
        float rLumiere() {
          vec4 c = uOmbreMat * vec4(vRWP, 1.0); c.xyz /= c.w;
          if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
          float z = c.z - 0.0025, l = 0.0;
          // seize échantillons en disque, tournés selon le pixel : bord doux sans motif
          float a0 = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2832;
          for (int i = 0; i < 16; i++) {
            float fi = float(i), r = sqrt((fi + 0.5) / 16.0) * 3.2, a = a0 + fi * 2.39996;
            vec2 o = vec2(cos(a), sin(a)) * r * uOmbreTexel;
            l += step(z, unpackRGBAToDepth(texture2D(uOmbre, c.xy + o)));
          }
          return l / 16.0;
        }`)
      .replace('#include <opaque_fragment>', `{
          float lit = mix(1.0, rLumiere(), vRecoit);
          ${o.volume ? `float nl = dot(normalize(vRN) * (gl_FrontFacing ? 1.0 : -1.0), uVersSoleil);
          lit *= mix(1.0, smoothstep(-0.25, 0.55, nl), ${(o.relief ?? 0.8).toFixed(2)});` : ''}
          ${sol && !gen ? `{ vec3 d1 = texture2D(uDetail, vRWP.xz * 0.29).rgb, d2 = texture2D(uDetail, vRWP.xz * 0.047 + 0.37).rgb;
            float sable = smoothstep(-0.05, 0.1, outgoingLight.r - outgoingLight.g);
            outgoingLight *= (0.7 + 0.6 * mix(d1.r, d1.g, sable)) * (0.78 + 0.44 * d2.b);
            ${nom === 'egrass' ? 'outgoingLight *= vec3(0.5, 0.62, 0.52);' : ''} }` : ''}
          ${o.gain ? `outgoingLight *= ${Number(o.gain).toFixed(2)};` : ''}
          outgoingLight *= mix(mix(vec3(1.0), uTeinte, uOmbreForce), uSoleil, lit);
          float n = texture2D(uNuages, vRWP.xz * 0.011 + uTemps * vec2(0.0035, 0.0022)).r;
          outgoingLight *= 1.0 - uNuagesForce * smoothstep(0.25, 0.7, n);
          ${herbe ? `float g = sin(dot(vRWP.xz, uDirVent) * 0.45 - uTemps * 2.3) * 0.5 + 0.5;
          float g2 = sin(dot(vRWP.xz, vec2(-uDirVent.y, uDirVent.x)) * 0.9 + uTemps * 0.7) * 0.5 + 0.5;
          outgoingLight *= 1.0 + uRafales * pow(g, 6.0) * (0.6 + 0.4 * g2);` : ''}
        }
        #include <opaque_fragment>`);
    if (bord) { sh.uniforms.uA = { value: bord[0] }; sh.uniforms.uB = { value: bord[1] }; }
    // sol dessiné par le programme (sol-gen4.js) : une image par bloc, lue par la position dans le monde
    if (gen) { sh.uniforms.uGen = { value: gen.tex }; sh.uniforms.uGenOrg = { value: gen.org };
      if (mouille) sh.uniforms.uMouille = { value: o.mouille };
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `diffuseColor.rgb = texture2D(uGen, (vRWP.xz - uGenOrg.xy) / uGenOrg.z).rgb; diffuseColor.a = 1.0;
        ${mouille ? `{ // rivage : le sable fonce en descendant vers l'eau, une ligne d'écume ondule au bord
          float hb = vRWP.y - uMouille, vague = 0.025 * sin(vRWP.x * 1.7 + vRWP.z * 0.6 + uTemps * 1.3) + 0.015 * sin(vRWP.z * 2.3 - uTemps * 0.9);
          float wet = 1.0 - smoothstep(0.04, 0.42, hb + vague * 0.5);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.64, 0.74, 0.8), wet * 0.8);
          float e = hb + vague, ecume = smoothstep(0.03, 0.06, e) * (1.0 - smoothstep(0.085, 0.14, e));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.98, 1.0), ecume * 0.9); }` : ''}`)
        .replace('#include <alphatest_fragment>', '').replace('#include <color_fragment>', '').replace('#include <common>', '#include <common>\nuniform sampler2D uGen; uniform vec3 uGenOrg;' + (mouille ? ' uniform float uMouille;' : '')); }
    else if (sol) sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#ifdef USE_MAP
        vec4 sampledDiffuseColor = texture2D(map, vMapUv + (texture2D(uDetail, vRWP.xz * 0.21).bg - 0.5) * 0.035);
        ${bord ? `{ vec3 ab = uB - uA; float m = clamp(dot(sampledDiffuseColor.rgb - uA, ab) / dot(ab, ab), 0.0, 1.0);
          float e = m + (texture2D(uDetail, vRWP.xz * 0.83).b - 0.5) * 0.3 + (texture2D(uDetail, vRWP.xz * 0.37).r - 0.5) * 0.25;
          float rim = 1.0 - 0.2 * (1.0 - smoothstep(0.0, 0.2, abs(e - 0.4)));
          sampledDiffuseColor.rgb = mix(uA, uB, smoothstep(0.46, 0.54, e)) * rim; }` : ''}
        diffuseColor *= sampledDiffuseColor;
      #endif`).replace('#include <common>', '#include <common>\n' + (bord ? 'uniform vec3 uA; uniform vec3 uB;' : ''));
  };
  mat.customProgramCacheKey = () => 'remake' + (arbre ? 'A' : '') + (herbe ? 'H' : '') + (gen ? 'G' + (mouille ? 'M' : '') : sol ? 'S' + (nom === 'egrass' ? 'e' : '') + (bord ? 'B' : '') : '') + (o.volume ? 'V' + (o.vent ? 'v' : '') + (o.recoit ?? '') + (o.relief ?? '') + (o.souplesse ?? '') + (o.gain ?? '') : '');
  mat.needsUpdate = true;
}

/**
 * l'image d'arbre du jeu est-elle un sapin ? Les cartes de Johto et de la plupart de Kanto ont des sapins (le pied du
 * dessin touche le bas de l'image : un tronc) ; quelques routes de Kanto (route 22…) ont sous le même nom des feuillus
 * ronds, sans tronc en bas : on les laisse tels quels plutôt que d'y planter des sapins.
 */
const SAPINS = new WeakMap();
function estSapin(t) {
  const d = t?.image?.data;
  if (!d) return true;
  if (SAPINS.has(t)) return SAPINS.get(t);
  const { width: w, height: h } = t.image, y = Math.floor(0.9 * h);
  let n = 0; for (let x = 0; x < w; x++) if (d[4 * (y * w + x) + 3] > 128) n++;
  const r = n / w > 0.04; SAPINS.set(t, r); return r;
}

/** les deux couleurs dominantes d'une tuile de raccord (deux moyennes), en linéaire : la plus sombre d'abord */
function deuxCouleurs(d) {
  const n = d.length / 4, lum = (i) => 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2];
  let a = [0, 0, 0], b = [255, 255, 255], imin = 0, imax = 0;
  for (let i = 0; i < n; i++) { if (lum(i) < lum(imin)) imin = i; if (lum(i) > lum(imax)) imax = i; }
  a = [d[imin * 4], d[imin * 4 + 1], d[imin * 4 + 2]]; b = [d[imax * 4], d[imax * 4 + 1], d[imax * 4 + 2]];
  for (let tour = 0; tour < 8; tour++) {
    const sa = [0, 0, 0, 0], sb = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      const p = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]], da = (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2 + (p[2] - a[2]) ** 2, db = (p[0] - b[0]) ** 2 + (p[1] - b[1]) ** 2 + (p[2] - b[2]) ** 2;
      const s = da < db ? sa : sb; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
    }
    if (sa[3]) a = sa.slice(0, 3).map((v) => v / sa[3]); if (sb[3]) b = sb.slice(0, 3).map((v) => v / sb[3]);
  }
  // dans chaque groupe, la couleur la plus fréquente (l'aplat) : c'est elle qui se raccorde aux tuiles voisines
  const freq = [new Map(), new Map()];
  for (let i = 0; i < n; i++) {
    const p = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]], da = (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2 + (p[2] - a[2]) ** 2, db = (p[0] - b[0]) ** 2 + (p[1] - b[1]) ** 2 + (p[2] - b[2]) ** 2;
    const f = freq[da < db ? 0 : 1], k = p.join(','); f.set(k, (f.get(k) || 0) + 1);
  }
  const mode = (f, c) => (f.size ? [...f].sort((x, y) => y[1] - x[1])[0][0].split(',').map(Number) : c);
  a = mode(freq[0], a); b = mode(freq[1], b);
  const lin = (c) => { const k = new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace); return new THREE.Vector3(k.r, k.g, k.b); };
  return [lin(a), lin(b)];
}

/** l'ombre d'un arbre suit son feuillage qui bouge */
function profondeurVent(mat) {
  const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: mat.map, alphaTest: mat.alphaTest || 0.5, side: THREE.DoubleSide });
  d.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTemps; uniform float uVent; uniform vec2 uDirVent; attribute float aHaut;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec4 wp0 = modelMatrix * vec4(transformed, 1.0);
          float k = aHaut * aHaut * 0.012 * uVent;
          float s = sin(uTemps * 1.7 + wp0.x * 0.55 + wp0.z * 0.35) + 0.4 * sin(uTemps * 3.1 + wp0.x * 1.3);
          transformed.xz += uDirVent * s * k; }`);
  };
  d.customProgramCacheKey = () => 'remakeProfVent';
  return d;
}

/** la lumière qui porte les ombres ; suit le joueur, calée sur les texels de sa carte (pas de scintillement) */
export class Remake {
  constructor(renderer, scene) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.BasicShadowMap;   // le filtrage est fait dans nos shaders
    this.lum = new THREE.DirectionalLight(0xffffff, 0);
    this.lum.castShadow = true;
    const s = this.lum.shadow; s.mapSize.set(2048, 2048);
    Object.assign(s.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 120 });
    s.camera.updateProjectionMatrix();
    scene.add(this.lum, this.lum.target);
    U.uNuages.value = texNuages(); U.uDetail.value = texDetail();
    this.voile = voile(); scene.add(this.voile);
    U.uOmbreTexel.value = 1 / 2048;
    // la matrice et la carte d'ombre sont refaites par three.js juste avant chaque image : on les lit telles quelles
    const lum = this.lum;
    U.uOmbreMat.value = lum.shadow.matrix;
    Object.defineProperty(U.uOmbre, 'value', { get: () => lum.shadow.map?.texture ?? null, set: () => {} });
  }
  /**
   * la lumière du moment : direction (azimut, élévation en degrés), couleur au soleil, couleur à l'ombre, force de
   * l'ombre, voile chaud. En mode cycle l'heure avance ; le soleil va du nord-est au nord-ouest en passant par le nord
   * (toujours dans le haut de l'écran, comme les tuiles de Pokémon), la lune prend le relais la nuit.
   */
  ciel(temps) {
    if (R.ciel !== 'cycle' && R.ciel !== 'nuit') return { az: R.azimut, el: R.elevation, soleil: R.soleil, teinte: R.teinte, ombre: R.ombre, brume: R.brume, heure: null };
    const h = R.ciel === 'nuit' ? 23 : ((R.heure + temps / 1000 / (R.jour * 60) * 24) % 24 + 24) % 24;
    this.heure = h;
    const lisse = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const jour = lisse(5, 7, h) * (1 - lisse(18.5, 20.5, h));            // 1 le jour, 0 la nuit
    const mel3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    let az, el, lum, k;
    if (jour > 0.5) {   // soleil : levé à 6 h au nord-est, couché à 19 h au nord-ouest
      const u = Math.min(1, Math.max(0, (h - 6) / 13)), haut = Math.sin(Math.PI * u);
      az = 30 + 120 * u; el = 10 + 48 * haut;
      lum = mel3([1.3, 0.8, 0.52], R.soleil, Math.min(1, haut * 1.6));   // rasant : orangé
      k = (jour - 0.5) * 2;
    } else {            // lune : de 20 h à 5 h
      const u = (((h - 19.5) % 24 + 24) % 24) / 9.5, haut = Math.sin(Math.PI * Math.min(1, u));
      az = 45 + 90 * Math.min(1, u); el = 22 + 26 * haut;
      lum = [0.5, 0.62, 0.95];
      k = (0.5 - jour) * 2;
    }
    // au crépuscule, la lumière faiblit avant que la lune ne prenne le relais (pas de saut d'ombre visible)
    const nuit = 1 - jour;
    const teinte = mel3(R.teinte, [0.13, 0.18, 0.36], nuit);
    const soleil = mel3(mel3(teinte, [1, 1, 1], 0.15), lum, 0.35 + 0.65 * k);
    return { az, el, soleil, teinte, ombre: R.ombre * (0.35 + 0.65 * k), brume: R.brume * jour * (0.4 + 0.6 * k), heure: h };
  }
  maj(cx, cy, cz, temps, dedans = false) {
    U.uTemps.value = temps / 1000;
    const L = this.ciel(temps);
    // dedans : la lumière du dehors ne compte plus (sauf la nuit, un peu)
    const nuitDedans = dedans && L.heure !== null ? L.teinte.map((v) => 0.55 + 0.45 * Math.min(1, v * 2.2)) : null;
    U.uOmbreForce.value = L.ombre * (dedans ? 0.45 : 1); U.uTeinte.value.set(...(nuitDedans || L.teinte)); U.uNuagesForce.value = dedans ? 0 : R.nuages;
    U.uVent.value = R.vent; U.uRafales.value = R.rafales; U.uSoleil.value.set(...(dedans && L.heure !== null ? R.soleil : L.soleil));
    this.voile.visible = !dedans && L.brume > 0.01; this.voile.material.uniforms.uForce.value = L.brume;
    // la couleur que prennent les personnages (dessins plats) : celle de la lumière du moment, adoucie
    this.teintePerso = dedans || L.heure === null ? null : L.soleil.map((v, i) => Math.min(1, 0.5 * v + 0.5 * L.teinte[i] * 1.6 + 0.05));
    const az = THREE.MathUtils.degToRad(L.az), el = THREE.MathUtils.degToRad(L.el);
    // vers la lumière : azimut compté depuis l'est, dans le sens inverse des aiguilles ; z vers le sud
    const v = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), -Math.sin(az) * Math.cos(el));
    U.uVersSoleil.value.copy(v);
    // calage sur les texels : la cible ne bouge que d'un texel entier dans le repère de la lumière
    const cam = this.lum.shadow.camera, t = 48 / 2048;
    const haut = new THREE.Vector3(0, 1, 0), avant = v.clone().negate();
    const droite = new THREE.Vector3().crossVectors(avant, haut).normalize(), dessus = new THREE.Vector3().crossVectors(droite, avant);
    const p = new THREE.Vector3(cx, cy, cz);
    const a = Math.round(p.dot(droite) / t) * t - p.dot(droite), b = Math.round(p.dot(dessus) / t) * t - p.dot(dessus);
    p.addScaledVector(droite, a).addScaledVector(dessus, b);
    this.lum.target.position.copy(p);
    this.lum.position.copy(p).addScaledVector(v, 60);
    this.lum.target.updateMatrixWorld(); this.lum.updateMatrixWorld();
    void cam;
  }
}

// ————————————————————————————————————————————————————————————————————————————————————————————————————————————
// Route d'essai en volume : hautes herbes, conifères, rebords de roche et fleurs sont des objets 3D posés par le
// programme d'après la carte du jeu (cases de hautes herbes, cases de rebord, panneaux d'arbres, dessins de fleurs).
// ————————————————————————————————————————————————————————————————————————————————————————————————————————————
const hash = (x, y, k = 0) => { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(k | 0, 2246822519); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const C = (r, g, b) => { const c = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace); return [c.r, c.g, c.b]; };
const mel = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** détail du sol peint, qui boucle : R = herbe (marbrures et brins), V = sable (grain et galets), B = grandes plages */
function texDetail() {
  const S = 512, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'); g.fillStyle = 'rgb(128,128,128)'; g.fillRect(0, 0, S, S);
  let s = 11; const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const partout = (x, y, m, f) => { for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) if (x + dx > -m && x + dx < S + m && y + dy > -m && y + dy < S + m) f(x + dx, y + dy); };
  const tache = (canal, x, y, rr, v, a) => partout(x, y, rr, (X, Y) => {
    const gr = g.createRadialGradient(X, Y, 0, X, Y, rr), col = canal === 0 ? `${v},0,0` : canal === 1 ? `0,${v},0` : `0,0,${v}`;
    gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`); g.fillStyle = gr; g.beginPath(); g.arc(X, Y, rr, 0, 6.2832); g.fill();
  });
  // chaque canal est peint seul (les autres gardent leur valeur) grâce au mélange « lighter » / « multiply » simulé par deux passes
  const peindre = (canal, n, rmin, rmax, a) => {
    for (let i = 0; i < n; i++) {
      const clair = r() < 0.5, x = r() * S, y = r() * S, rr = rmin + (rmax - rmin) * r();
      g.globalCompositeOperation = clair ? 'lighter' : 'difference';
      tache(canal, x, y, rr, clair ? 255 : 255, a * (clair ? 1 : 0.8));
    }
    g.globalCompositeOperation = 'source-over';
  };
  peindre(2, 34, 60, 150, 0.2);        // grandes plages
  peindre(0, 420, 8, 30, 0.13);        // marbrures de l'herbe
  peindre(1, 900, 2, 7, 0.1);          // grain du sable
  // brins couchés dans l'herbe (clairs) et galets du sable (anneaux sombres)
  g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
  for (let i = 0; i < 1500; i++) {
    const x = r() * S, y = r() * S, l = 5 + 9 * r(), a = -1.57 + (r() - 0.5) * 1.3;
    g.strokeStyle = `rgba(255,0,0,${0.1 + 0.16 * r()})`; g.lineWidth = 1 + r() * 1.2;
    partout(x, y, 16, (X, Y) => { g.beginPath(); g.moveTo(X, Y); g.quadraticCurveTo(X + Math.cos(a) * l * 0.5 + 2, Y + Math.sin(a) * l * 0.5, X + Math.cos(a) * l, Y + Math.sin(a) * l); g.stroke(); });
  }
  g.globalCompositeOperation = 'difference';
  for (let i = 0; i < 110; i++) {
    const x = r() * S, y = r() * S, rr = 2 + 3.5 * r();
    g.strokeStyle = `rgba(0,255,0,${0.2 + 0.2 * r()})`; g.lineWidth = 1.3;
    partout(x, y, 8, (X, Y) => { g.beginPath(); g.ellipse(X, Y, rr, rr * 0.7, r(), 0, 6.2832); g.stroke(); });
  }
  g.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4;
  return t;
}

function geo(P, K, I, H) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(K, 3));
  if (H) g.setAttribute('aHaut', new THREE.Float32BufferAttribute(H, 1));
  g.setIndex(I); g.computeVertexNormals();
  return g;
}
const matVolume = (o) => { const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }); return (mesh) => { mesh.material = m; preparer(mesh, o.nom, { volume: true, ...o }); }; };

/** une touffe : des brins effilés qui partent en gerbe d'un même pied ; `n` brins, hauteur `h`, couleurs pied → pointe */
function geoTouffe(n, h, larg, pied, pointe, graine = 1) {
  const P = [], K = [], I = [], H = [];
  for (let b = 0; b < n; b++) {
    const a = (b / n) * 6.2832 + hash(b, graine) * 0.9, ecart = 0.05 + 0.3 * hash(b, graine, 1), hb = h * (0.62 + 0.38 * hash(b, graine, 2));
    const dx = Math.cos(a), dz = Math.sin(a), tx = -dz, tz = dx, bx = dx * 0.07 * hash(b, graine, 3), bz = dz * 0.07 * hash(b, graine, 3);
    const SEG = 3, v0 = P.length / 3;
    for (let k = 0; k <= SEG; k++) {
      const t = k / SEG, w = larg * (1 - t) ** 0.8 * 0.5, out = ecart * t * t, y = hb * t * (1 - 0.12 * t);
      const cx = bx + dx * out, cz = bz + dz * out, col = mel(pied, pointe, t ** 0.8);
      P.push(cx - tx * w, y, cz - tz * w, cx + tx * w, y, cz + tz * w); K.push(...col, ...col); H.push(y, y);
      if (k < SEG) { const q = v0 + 2 * k; I.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    }
  }
  return geo(P, K, I, H);
}

/** un conifère : tronc et cinq jupes de feuillage au bord festonné, du sombre en bas au vert-jaune en haut */
function geoConifere() {
  const P = [], K = [], I = [], H = [], S = 10;
  const anneau = (y, ray, col, feston = 0, tombe = 0) => { const v0 = P.length / 3; for (let j = 0; j < S; j++) { const a = (j / S) * 6.2832, f = j % 2 ? 1 : 1 - feston; P.push(Math.cos(a) * ray * f, y + (j % 2 ? -tombe : 0), Math.sin(a) * ray * f); K.push(...col); H.push(y); } return v0; };
  const relier = (a, b) => { for (let j = 0; j < S; j++) { const k = (j + 1) % S; I.push(a + j, b + j, a + k, a + k, b + j, b + k); } };
  const brun = C(0.42, 0.27, 0.16), brun2 = C(0.3, 0.19, 0.12);
  relier(anneau(0, 0.2, brun2), anneau(1.15, 0.15, brun));
  const N = 5;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1), y0 = 0.7 + i * 0.52, rb = 1.16 - i * 0.2, haut = 0.98;
    const bas = mel(C(0.1, 0.33, 0.2), C(0.2, 0.47, 0.2), t), mil = mel(C(0.2, 0.5, 0.22), C(0.38, 0.66, 0.24), t), cime = mel(C(0.34, 0.63, 0.24), C(0.62, 0.8, 0.3), t);
    const dessous = anneau(y0 + 0.16, rb * 0.5, mel(bas, [0, 0, 0], 0.45)), bord = anneau(y0, rb, bas, 0.24, 0.16), ventre = anneau(y0 + haut * 0.4, rb * 0.76, mil), col = anneau(y0 + haut * 0.84, rb * 0.36, cime);
    relier(dessous, bord); relier(bord, ventre); relier(ventre, col);
    const v = P.length / 3; P.push(0, y0 + haut, 0); K.push(...cime); H.push(y0 + haut);
    for (let j = 0; j < S; j++) I.push(col + j, v, col + (j + 1) % S);
  }
  return geo(P, K, I, H);
}

/** une fleur à cinq pétales relevés, cœur jaune, trois feuilles au pied */
function geoFleur(petale) {
  const P = [], K = [], I = [], H = [], coeur = C(0.98, 0.82, 0.25), ombre = mel(petale, C(0.75, 0.55, 0.45), 0.35), vert = C(0.25, 0.6, 0.38), y0 = 0.16;
  const tri = (a, b, c, ka, kb, kc) => { const v = P.length / 3; P.push(...a, ...b, ...c); K.push(...ka, ...kb, ...kc); H.push(a[1], b[1], c[1]); I.push(v, v + 1, v + 2); };
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * 6.2832, a1 = a - 0.5, a2 = a + 0.5, r1 = 0.1, r2 = 0.17;
    const c0 = [0, y0, 0], g1 = [Math.cos(a1) * r1, y0 + 0.03, Math.sin(a1) * r1], g2 = [Math.cos(a2) * r1, y0 + 0.03, Math.sin(a2) * r1], bout = [Math.cos(a) * r2, y0 + 0.055, Math.sin(a) * r2];
    tri(c0, g1, g2, ombre, petale, petale); tri(g1, bout, g2, petale, petale, petale);
  }
  for (let k = 0; k < 6; k++) { const a = (k / 6) * 6.2832, b = ((k + 1) / 6) * 6.2832, r = 0.045; tri([0, y0 + 0.035, 0], [Math.cos(a) * r, y0 + 0.02, Math.sin(a) * r], [Math.cos(b) * r, y0 + 0.02, Math.sin(b) * r], coeur, coeur, coeur); }
  for (let k = 0; k < 3; k++) { const a = k * 2.1 + 0.4, t = [-Math.sin(a) * 0.045, 0, Math.cos(a) * 0.045]; tri([t[0], 0.01, t[2]], [-t[0], 0.01, -t[2]], [Math.cos(a) * 0.2, 0.09, Math.sin(a) * 0.2], vert, vert, mel(vert, C(0.5, 0.8, 0.5), 0.5)); }
  { const v = P.length / 3, w = 0.012; P.push(-w, 0, 0, w, 0, 0, w, y0, 0, -w, y0, 0); K.push(...vert, ...vert, ...vert, ...vert); H.push(0, 0, y0, y0); I.push(v, v + 1, v + 2, v, v + 2, v + 3); }
  return geo(P, K, I, H);
}

let KIT = null;
/**
 * Le kit fait dans Blender (`modeles/essai/*.glb`, 1 unité = 1 case, origine au pied, lumière déjà peinte dans la
 * texture) : il remplace les objets écrits par le programme. Un fichier absent : l'objet du programme reste.
 */
const FICHIERS = { sapin: [0.5, 0.0035, true, 1.0], Herbe_haute_ronde: [0.6, 0.12, false, 1.5], Herbe_haute_double: [0.6, 0.12, false, 1.5], Herbe_touffe: [0.9, 0.5, false, 1.9],
  Fleurs_blanches: [1, 0.8, false], Fleurs_orange: [1, 0.8, false], Fleurs_melange: [1, 0.8, false], Paquerettes: [1, 0.8, false], Boutons_or: [1, 0.8, false],
  Trefle_fleuri: [1, 0.3, false], Trefle: [1, 0, false], Pissenlit: [1, 0.3, false],
  Baton_court: [1, 0, false], Baton_droit: [1, 0, false], Baton_fourche: [1, 0, false], Baton_rameau: [1, 0, false],
  Souche_coupee: [0.8, 0, true], Souche_cassee: [0.8, 0, true], Demi_tronc: [0.8, 0, true], Ecorce: [0.8, 0, true], Tronc_branchu: [0.8, 0, true], Tronc_creux: [0.8, 0, true],
  Lierre_cascade: [0.6, 0, false], Lierre_rideau: [0.6, 0, false] };
/** le sapin du remake : le Sapin_v2 élancé (62 % de la largeur), comme ceux de l'essai de la Route 29 */
const FICHIER_DE = { sapin: 'Sapin_fin' };
/** le mobilier fait dans Blender (modeles/batiments/) que le remake pose à la place de dessins du jeu : clôtures, tulipes */
const MOBILIER = { Cloture_section: [0.85, 0, true], Cloture_poteau: [0.85, 0, true],
  Tulipes_roses: [1, 0.6, false], Tulipes_rouges: [1, 0.6, false], Tulipes_jaunes: [1, 0.6, false], Tulipes_orange: [1, 0.6, false],
  Tulipes_violettes: [1, 0.6, false], Tulipes_melange: [1, 0.6, false], Grand_arbre: [0.6, 0.0025, true, 1.0, 'hgss'],
  Rocher_mer: [0.8, 0, true, 1.0, 'hgss'], Rocher_mer_petit: [0.8, 0, true, 1.0, 'hgss'], Rocher_terre: [0.8, 0, true, 1.0, 'hgss'],
  Rocher_grotte: [0.8, 0, true, 1.0, 'hgss'], Stalagmites: [0.8, 0, true, 1.0, 'hgss'] };
/** rochers dessinés du jeu (panneaux penchés) → rochers en volume : modèle et largeur du panneau qu'il remplace (cases) */
const ROCHES = { sea_rock: ['Rocher_mer', 2], sea_rock_m: ['Rocher_mer_petit', 1], rock01: ['Rocher_terre', 2], d_rock01: ['Rocher_grotte', 2], d_rock01s: ['Stalagmites', 1] };
export function chargerKit(pret) {
  const k = kit(), noms = [...Object.keys(FICHIERS), ...Object.keys(MOBILIER)]; let reste = noms.length; k.glb = {};
  const fin = () => { if (--reste === 0) pret?.(); };
  for (const nom of noms) new GLTFLoader().load(new URL(MOBILIER[nom] ? `../modeles/${MOBILIER[nom][4] || 'batiments'}/${nom}.glb` : `../modeles/essai/${FICHIER_DE[nom] || nom}.glb`, import.meta.url).href, (gl) => {
    let src = null; gl.scene.updateMatrixWorld(true); gl.scene.traverse((o) => { if (o.isMesh && !src) src = o; });
    if (src) {
      const g = src.geometry.clone().applyMatrix4(src.matrixWorld), p = g.getAttribute('position'), H = new Float32Array(p.count);
      for (let i = 0; i < p.count; i++) H[i] = Math.max(0, p.getY(i));
      g.setAttribute('aHaut', new THREE.BufferAttribute(H, 1)); g.deleteAttribute('color');
      const [recoit, souplesse, porte, gain] = FICHIERS[nom] || MOBILIER[nom], m = new THREE.MeshBasicMaterial({ map: src.material.map, side: THREE.DoubleSide });
      // la lumière est déjà dans la texture : le moteur n'ajoute que l'ombre portée (pas de modelé en plus)
      k.glb[nom] = { g, poser: (mesh) => { mesh.material = m; preparer(mesh, 'k_' + nom, { volume: true, vent: souplesse > 0, souplesse, recoit, relief: 0.12, porte, gain }); } };
    }
    fin();
  }, undefined, fin);
}

function kit() {
  if (KIT) return KIT;
  const haute = geoTouffe(7, 1.0, 0.32, C(0.04, 0.27, 0.17), C(0.34, 0.7, 0.36), 3), petite = geoTouffe(6, 0.3, 0.1, C(0.16, 0.55, 0.36), C(0.42, 0.8, 0.5), 7);
  KIT = {
    haute, petite, conifere: geoConifere(), blanche: geoFleur(C(1, 0.99, 0.94)), orange: geoFleur(C(0.98, 0.56, 0.24)),
    mHaute: matVolume({ nom: 'v_herbe', vent: true, souplesse: 0.16, recoit: 0.7, relief: 0.25, porte: true }),
    mPetite: matVolume({ nom: 'v_touffe', vent: true, souplesse: 0.5, recoit: 0.9, relief: 0.15, porte: false }),
    mArbre: matVolume({ nom: 'v_arbre', vent: true, souplesse: 0.0035, recoit: 0.55, relief: 0.85, porte: true }),
    mFleur: matVolume({ nom: 'v_fleur', vent: true, souplesse: 1.2, recoit: 1, relief: 0.2, porte: false }),
    mRoche: matVolume({ nom: 'v_roche', recoit: 0.8, relief: 0.75, porte: true }),
  };
  return KIT;
}

/** des copies d'une géométrie : `liste` de [x, y, z, rotation, échelle, hauteur, longueur] */
function semis(g, poser, liste) {
  const m = new THREE.InstancedMesh(g, null, liste.length), M4 = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0);
  liste.forEach(([x, y, z, rot, e, eh, el], i) => { M4.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(Y, rot), new THREE.Vector3(el ?? e, eh ?? e, e)); m.setMatrixAt(i, M4); });
  poser(m); m.userData.partage = true; m.frustumCulled = false;
  return m;
}

/** un bourrelet de roche le long des cases de rebord : talus d'herbe côté haut, face de roche côté bas, lèvre d'herbe */
function geoRebords(cases, haut) {
  const P = [], K = [], I = [], DIR = { 8: [0, 1], 9: [0, -1], 10: [-1, 0], 11: [1, 0] };
  const herbe = C(0.44, 0.84, 0.64), herbe2 = C(0.3, 0.68, 0.46), roche = C(0.72, 0.5, 0.37), roche2 = C(0.45, 0.28, 0.21), SEG = 5;
  const cle = new Set(cases.map((c) => c.x + ',' + c.y + ',' + c.mb));
  // profil : [avancée vers le bas du rebord, hauteur, couleur, part de roche (bosses)]
  const PROFIL = [[-0.36, 0, herbe, 0], [-0.16, 0.8, herbe, 0], [-0.02, 1, herbe, 0], [0.1, 0.94, herbe2, 0.3], [0.1, 0.78, roche, 1], [0.24, 0.42, mel(roche, roche2, 0.4), 1], [0.42, 0, roche2, 1]];
  for (const c of cases) {
    const [dx, dz] = DIR[c.mb], tx = -dz, tz = dx;   // tangente
    const fin = (s) => (cle.has((c.x + tx * s) + ',' + (c.y + tz * s) + ',' + c.mb) ? 1 : 0);
    const v0 = P.length / 3;
    for (let k = 0; k <= SEG; k++) {
      const u = k / SEG - 0.5, bout = k === 0 ? fin(-1) : k === SEG ? fin(1) : 1;
      PROFIL.forEach(([av, h, col, r], j) => {
        let x = c.x + 0.5 + tx * u + dx * av, z = c.y + 0.5 + tz * u + dz * av;
        const n1 = hash(Math.round(x * 8 + tx * 0), Math.round(z * 8), j) - 0.5, n2 = hash(Math.round((c.x + 0.5 + tx * u) * 8), Math.round((c.y + 0.5 + tz * u) * 8), 40 + j);
        x += dx * n1 * 0.12 * r; z += dz * n1 * 0.12 * r;
        P.push(x, c.h + h * haut * bout * (1 + (n2 - 0.5) * 0.14), z);
        K.push(...mel(col, r ? roche2 : herbe2, r ? n2 * 0.5 : n2 * 0.25));
      });
    }
    const N = PROFIL.length;
    for (let k = 0; k < SEG; k++) for (let j = 0; j < N - 1; j++) { const a = v0 + k * N + j, b = a + N; I.push(a, b, a + 1, a + 1, b, b + 1); }
  }
  return geo(P, K, I);
}

/**
 * Les lignes d'une clôture du jeu (repère de la carte) : [x0, z0, x1, z1, hauteur du sol]. Le jeu dessine une clôture
 * est-ouest comme un panneau penché vers le nord (le pied au bord sud) et une clôture nord-sud comme une bande à plat
 * vue de dessus, relevée de 0,36 et décalée de 0,35 vers le nord.
 */
function lignesCloture(mesh) {
  const p = mesh.geometry.getAttribute('position'), out = [];
  for (let q = 0; q + 6 <= p.count; q += 6) {
    let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity, z1 = Infinity, z2 = -Infinity, zPied = 0;
    for (let i = q; i < q + 6; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      x1 = Math.min(x1, x); x2 = Math.max(x2, x); z1 = Math.min(z1, z); z2 = Math.max(z2, z);
      if (y < y1) { y1 = y; zPied = z; } y2 = Math.max(y2, y);
    }
    if (y2 - y1 < 0.05) out.push([(x1 + x2) / 2, z1 + 0.35, (x1 + x2) / 2, z2 + 0.35, y1 - 0.36]);   // à plat : ligne nord-sud
    else if (x2 - x1 >= z2 - z1) out.push([x1, zPied, x2, zPied, y1]);                                 // penché : ligne est-ouest
    else out.push([(x1 + x2) / 2, z1, (x1 + x2) / 2, z2, y1]);                                         // debout nord-sud
  }
  return out;
}

/** largeur du sapin du kit (Sapin_fin) à l'échelle 1 : deux sapins voisins ne se touchent pas si e × RAYON_SAPIN < distance */
const RAYON_SAPIN = 2.11;
/**
 * Les arbres du jeu sont des panneaux serrés qui se chevauchent : en volume, ils se traverseraient. On les range en
 * quinconce (une rangée par case, un arbre toutes les deux cases, décalé d'une case d'une rangée à l'autre) : chaque
 * arbre a ses voisins à 1,41 case au moins. Un arbre retient la distance de son plus proche voisin (4e valeur).
 */
function quinconce(liste) {
  const pris = new Map();
  for (const [x, y, z] of liste) {
    const r = Math.round(z), dec = ((r % 2) + 2) % 2, xs = Math.round((x - dec) / 2) * 2 + dec, cle = xs + ',' + r;
    if (!pris.has(cle)) pris.set(cle, [xs, y, r]);
  }
  // les trous au milieu de la forêt (le jeu pose ses rangées toutes les deux cases) : une place entourée d'au moins
  // trois arbres sur ses quatre voisins en diagonale reçoit un arbre aussi
  const DIAG = [[1, 1], [-1, 1], [1, -1], [-1, -1]], ajouts = new Map();
  for (const [x, , z] of pris.values()) for (const [a, b] of DIAG) {
    const px = x + a, pz = z + b, cle = px + ',' + pz;
    if (pris.has(cle) || ajouts.has(cle)) continue;
    const v = DIAG.map(([c, d]) => pris.get((px + c) + ',' + (pz + d))).filter(Boolean);
    if (v.length >= 3) ajouts.set(cle, [px, v.reduce((m, q) => m + q[1], 0) / v.length, pz]);
  }
  for (const [k, v] of ajouts) pris.set(k, v);
  return [...pris.values()].map(([x, y, z]) => {
    let d = 4;
    for (const [a, b] of [[1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) if (pris.has((x + a) + ',' + (z + b))) d = Math.min(d, Math.hypot(a, b));
    return [x, y, z, d];
  });
}

/** cases couvertes par les triangles d'un mesh de la carte (coordonnées de la carte : −16 … 16) */
function casesDe(mesh, sur) {
  const p = mesh.geometry.getAttribute('position');
  for (let i = 0; i + 3 <= p.count; i += 3) {
    const xs = [p.getX(i), p.getX(i + 1), p.getX(i + 2)], zs = [p.getZ(i), p.getZ(i + 1), p.getZ(i + 2)];
    for (let x = Math.floor(Math.min(...xs) + 0.01); x < Math.max(...xs) - 0.01; x++) for (let z = Math.floor(Math.min(...zs) + 0.01); z < Math.max(...zs) - 0.01; z++) sur(x, z);
  }
}

/**
 * Habille le bloc d'une carte : cache ce que le volume remplace (dessins des rebords, franges et panneaux), pose les
 * objets. `carte` : le groupe de la carte (centré), `M` : le monde (comportements, hauteurs), `x0, y0` : coin du bloc.
 */
export function habiller(carte, M, MB, x0, y0, niv, BLOC = 32) {
  const g = new THREE.Group(), k = kit();
  if (!R.volume) return g;
  const arbres = [], fleurs = { flower01: [], flower02: [] }, chemin = new Set(), herbeSol = new Set(), sableC = new Map(), solMeshes = [];
  const clotures = [], rivages = [], tulipes = [], grandsArbres = [], roches = [];
  for (const sol of carte.children) if (sol.userData.sol) sol.traverse((o) => {
    if (!o.isMesh) return;
    const nom = o.userData.rem || o.userData.tex || '';
    // clôtures blanches du jeu : les clôtures de bois faites dans Blender les remplacent (si le kit les a)
    if (/^fence/.test(nom) && kit().glb?.Cloture_section) { clotures.push(...lignesCloture(o)); o.visible = false; return; }
    // arbres uniques des villes (le grand arbre de l'île de Mauville…) : un panneau du jeu → le grand feuillu en volume
    if (/^tree_[a-z]{2}\d/.test(nom) && kit().glb?.Grand_arbre) {
      const p = o.geometry.getAttribute('position');
      for (let q = 0; q + 6 <= p.count; q += 6) {
        let x1 = Infinity, x2 = -Infinity, y1 = Infinity, zp = 0;
        for (let i = q; i < q + 6; i++) { x1 = Math.min(x1, p.getX(i)); x2 = Math.max(x2, p.getX(i)); if (p.getY(i) < y1) { y1 = p.getY(i); zp = p.getZ(i); } }
        grandsArbres.push([(x1 + x2) / 2, y1 - 0.5, zp - 0.45, (x2 - x1) / 3.9]);
      }
      o.visible = false; return;
    }
    // rochers du jeu (dans la mer, sur la terre, dans les grottes) : un panneau penché par rocher → un rocher en volume de
    // la même taille, posé sur le bord bas du panneau (là où le dessin touche le sol ou l'eau)
    if (ROCHES[nom] && kit().glb?.[ROCHES[nom][0]]) {
      const [modele, larg] = ROCHES[nom], p = o.geometry.getAttribute('position');
      for (let q = 0; q + 6 <= p.count; q += 6) {
        let x1 = Infinity, x2 = -Infinity, y1 = Infinity, zp = 0;
        for (let i = q; i < q + 6; i++) { x1 = Math.min(x1, p.getX(i)); x2 = Math.max(x2, p.getX(i)); if (p.getY(i) < y1) { y1 = p.getY(i); zp = p.getZ(i); } }
        const w = x2 - x1; roches.push([modele, (x1 + x2) / 2, y1 - 0.04, zp - 0.42 * w, w / larg]);
      }
      o.visible = false; return;
    }
    // parterres de tulipes du jeu (un panneau par case, le pied au bord sud) : des touffes de tulipes en volume
    if (nom === 'yo_sp1' && kit().glb?.Tulipes_roses) {
      const p = o.geometry.getAttribute('position');
      for (let q = 0; q + 6 <= p.count; q += 6) {
        let x1 = Infinity, x2 = -Infinity, y1 = Infinity, zp = 0;
        for (let i = q; i < q + 6; i++) { x1 = Math.min(x1, p.getX(i)); x2 = Math.max(x2, p.getX(i)); if (p.getY(i) < y1) { y1 = p.getY(i); zp = p.getZ(i); } }
        for (let x = x1; x < x2 - 0.5; x++) tulipes.push([x, y1 - 0.15, zp - 1.1]);
      }
      o.visible = false; return;
    }
    if (R.gen4 && /^(sea_line|swave_p)/.test(nom)) { o.visible = false; return; }   // liserés de vagues en pixels
    if (R.gen4 && /^swave_un/.test(nom)) {   // rampe du sable vers l'eau : sable du programme, mouillé vers le bas
      const p = o.geometry.getAttribute('position'); let bas = Infinity; for (let i = 0; i < p.count; i++) bas = Math.min(bas, p.getY(i));
      rivages.push([o, bas]); casesDe(o, (x, z) => sableC.set(x + ',' + z, 1)); return;
    }
    if (CONIFERE.test(nom) && estSapin(o.material?.map)) {
      // un panneau = deux triangles ; sa largeur dit combien d'arbres il montre (un arbre = deux cases)
      const p = o.geometry.getAttribute('position');
      for (let q = 0; q + 6 <= p.count; q += 6) {
        let x1 = Infinity, x2 = -Infinity, ymin = Infinity, zpied = 0;
        for (let i = q; i < q + 6; i++) { x1 = Math.min(x1, p.getX(i)); x2 = Math.max(x2, p.getX(i)); if (p.getY(i) < ymin) { ymin = p.getY(i); zpied = p.getZ(i); } }
        const n = Math.max(1, Math.round((x2 - x1) / 2));
        for (let a = 0; a < n; a++) arbres.push([x1 + (x2 - x1) * (a + 0.5) / n, ymin, zpied - 0.1]);
      }
      o.visible = false;
    } else if (nom === 'flower01' || nom === 'flower02') {
      const p = o.geometry.getAttribute('position');
      for (let q = 0; q + 6 <= p.count; q += 6) {
        let x1 = Infinity, x2 = -Infinity, z1 = Infinity, z2 = -Infinity;
        for (let i = q; i < q + 6; i++) { x1 = Math.min(x1, p.getX(i)); x2 = Math.max(x2, p.getX(i)); z1 = Math.min(z1, p.getZ(i)); z2 = Math.max(z2, p.getZ(i)); }
        // le dessin : une fleur en haut à gauche, une en bas à droite de chaque case
        for (let x = Math.round(x1); x < x2 - 0.01; x++) for (let z = Math.round(z1); z < z2 - 0.01; z++) fleurs[nom].push([x + 0.28, p.getY(q), z + 0.3], [x + 0.72, p.getY(q), z + 0.72]);
      }
      o.visible = false;
    } else if (CACHE.test(nom)) o.visible = false;
    if (o.visible && SOL.test(nom)) solMeshes.push(o);
    if (/^(road0|beach0)/.test(nom)) { const v = 1; casesDe(o, (x, z) => sableC.set(x + ',' + z, Math.max(v, sableC.get(x + ',' + z) || 0))); }
    // sous la mer, le sol du programme est du sable : le bord de plage reste du sable jusqu'à l'eau (pas de liseré d'herbe)
    if (R.gen4 && /^sea_(un|on)/.test(nom)) casesDe(o, (x, z) => sableC.set(x + ',' + z, 1));
    if (CONIFERE.test(nom) || nom === 'flower01' || nom === 'flower02' || CACHE.test(nom)) return;
    if (/^road0|^beach|^pond|^sea|^river|^slope|^wall|^cliff|^bridge|^swave/.test(nom)) casesDe(o, (x, z) => chemin.add(x + ',' + z));
    else if (/^grass0\d(gs)?$/.test(nom)) casesDe(o, (x, z) => herbeSol.add(x + ',' + z));
  });
  const cx = x0 + BLOC / 2, cy = y0 + BLOC / 2, hautes = [], touffes = [], rebords = [];
  if (R.gen4) {
    const borne = (v) => Math.max(-BLOC / 2, Math.min(BLOC / 2 - 1, v));   // hors du bloc : la case du bord, prolongée
    // le sol du programme : chemin là où la carte pose du sable (une case de raccord compte pour moitié), sol sombre
    // sous les hautes herbes
    const { data, cote } = peindreSol((x, y) => ({ chemin: sableC.get(borne(x - cx) + ',' + borne(y - cy)) || 0, haute: M.mb(x, y) === MB.HERBE }), x0, y0, BLOC, 12);
    const tex = new THREE.DataTexture(data, cote, cote, THREE.RGBAFormat); tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.anisotropy = 4; tex.needsUpdate = true;
    const gen = { tex, org: new THREE.Vector3(x0, y0, BLOC) };
    for (const o of solMeshes) { o.material = o.material.clone(); o.material.transparent = false; o.material.alphaTest = 0; o.material.depthWrite = true; preparer(o, o.userData.rem, { gen }); }
    for (const [o, bas] of rivages) { o.material = o.material.clone(); o.material.transparent = false; o.material.alphaTest = 0; o.material.depthWrite = true; preparer(o, 'rivage', { gen, mouille: bas }); }
    g.userData.liberer = () => tex.dispose();
  }
  for (let y = y0; y < y0 + BLOC; y++) for (let x = x0; x < x0 + BLOC; x++) {
    const mb = M.mb(x, y), h = M.hauteurCase(x, y) * niv, lx = x - cx, lz = y - cy;
    if (mb === MB.HERBE) {
      // sept touffes par case, serrées ; les bords du carré restent nets (les herbes ne débordent pas de leur case)
      for (let i = 0; i < 6; i++) if (i !== 4) hautes.push([x + 0.17 + (i % 3) * 0.33 + (hash(x, y, i) - 0.5) * 0.2, h, y + 0.25 + ((i / 3) | 0) * 0.5 + (hash(x, y, 20 + i) - 0.5) * 0.24, hash(x, y, 40 + i) * 6.28, 0.62 + 0.2 * hash(x, y, 60 + i), 0.62 + 0.3 * hash(x, y, 80 + i)]);
    } else if (mb >= MB.REBORD_BAS && mb <= MB.REBORD_DROITE) rebords.push({ x, y, mb, h });
    else if (herbeSol.has(lx + ',' + lz) && !chemin.has(lx + ',' + lz)) {
      // petites touffes : partout un peu, davantage contre un chemin
      const pres = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => chemin.has((lx + a) + ',' + (lz + b)));
      const n = pres ? (hash(x, y, 5) < 0.55 ? 1 : 0) + (hash(x, y, 8) < 0.25 ? 1 : 0) : hash(x, y, 6) < 0.14 ? 1 : 0;   // clairsemées
      for (let i = 0; i < n; i++) touffes.push([x + hash(x, y, 100 + i), h, y + hash(x, y, 120 + i), hash(x, y, 140 + i) * 6.28, 0.7 + 0.8 * hash(x, y, 160 + i)]);
    }
  }
  const local = (l) => l.map(([x, y, z, ...r]) => [x + cx, y, z + cy, ...r]);
  const K = k.glb || {}, tas = {}, pose = (nom, e) => (tas[nom] ||= []).push(e), TAU = 6.2832;
  // hautes herbes : trois touffes du kit par case (deux modèles alternés), sinon les touffes du programme
  if (K.Herbe_haute_ronde && K.Herbe_haute_double) {
    const vues = new Set();
    for (const [x, y, z] of hautes) { const cle = Math.floor(x) + ',' + Math.floor(z); if (vues.has(cle)) continue; vues.add(cle);
      const X = Math.floor(x), Z = Math.floor(z), r = hash(X, Z, 1);
      // trois touffes par case en triangle (la pointe alterne d'une case à l'autre) : un tapis dense, sans trou
      const P3 = (X + Z) & 1 ? [[0.25, 0.28], [0.75, 0.3], [0.5, 0.78]] : [[0.5, 0.22], [0.24, 0.72], [0.76, 0.74]];
      P3.forEach(([a, b], i) => pose((r < 0.5) === (i % 2 === 0) ? 'Herbe_haute_ronde' : 'Herbe_haute_double', [X + a + (hash(X, Z, 2 + i) - 0.5) * 0.1, y, Z + b + (hash(X, Z, 12 + i) - 0.5) * 0.1, hash(X, Z, 4 + i) * TAU, 0.64 + 0.08 * hash(X, Z, 6 + i), 1.1 + 0.25 * hash(X, Z, 8 + i)])); }
  } else if (hautes.length) g.add(semis(k.haute, k.mHaute, hautes));
  if (K.Herbe_touffe) for (const [x, y, z, rot, e] of touffes) pose('Herbe_touffe', [x, y, z, rot, 0.5 + 0.35 * e]);
  else if (touffes.length) g.add(semis(k.petite, k.mPetite, touffes));
  const arb = quinconce(local(arbres)), ea = K.sapin ? R.sapin : 1;
  if (arb.length) {
    // chaque sapin est réduit s'il le faut pour que sa jupe ne rentre pas dans celle du plus proche voisin
    const l = arb.map(([x, y, z, dv]) => { const e = Math.min(ea * (0.93 + 0.12 * hash(x * 3, z * 5)), dv * 0.97 / RAYON_SAPIN); return [x + (hash(x, z, 91) - 0.5) * 0.12, y, z + (hash(x, z, 92) - 0.5) * 0.1, hash(x * 7, z * 7) * TAU, e, e * (1.0 + 0.18 * hash(x * 5, z * 3))]; });
    if (K.sapin) tas.sapin = l; else g.add(semis(k.conifere, k.mArbre, l));
  }
  for (const [nom, gf, kn] of [['flower01', k.orange, 'Fleurs_orange'], ['flower02', k.blanche, 'Fleurs_blanches']]) if (fleurs[nom].length) {
    const l = local(fleurs[nom]).map(([x, y, z]) => [x + (hash(x * 9, z * 9) - 0.5) * 0.12, y - 0.1, z + (hash(x * 9, z * 9, 1) - 0.5) * 0.12, hash(x * 9, z * 9, 2) * TAU, 0.95 + 0.4 * hash(x * 9, z * 9, 3)]);
    if (K[kn]) (tas[kn] ||= []).push(...l); else g.add(semis(gf, k.mFleur, l));
  }
  // habillage semé sur l'herbe : fleurs des champs par petits groupes, trèfle, brindilles près des arbres et des chemins,
  // souches et troncs seulement au pied des arbres (jamais au milieu d'un passage)
  const presArbre = new Set(); for (const [x, , z] of arb) for (let a = -1; a <= 1; a++) for (let b = -2; b <= 1; b++) presArbre.add((Math.floor(x) + a) + ',' + (Math.floor(z) + b));
  const FL = ['Paquerettes', 'Boutons_or', 'Fleurs_melange', 'Trefle_fleuri', 'Pissenlit'], BT = ['Baton_court', 'Baton_droit', 'Baton_fourche', 'Baton_rameau'], GROS = ['Souche_coupee', 'Souche_cassee', 'Demi_tronc', 'Ecorce', 'Tronc_branchu', 'Tronc_creux'];
  for (let y = y0; y < y0 + BLOC; y++) for (let x = x0; x < x0 + BLOC; x++) {
    const lx = x - cx, lz = y - cy; if (!herbeSol.has(lx + ',' + lz) || chemin.has(lx + ',' + lz)) continue;
    const mb = M.mb(x, y); if (mb === MB.HERBE || (mb >= MB.REBORD_BAS && mb <= MB.REBORD_DROITE)) continue;
    const h = M.hauteurCase(x, y) * niv, r = hash(x, y, 200), arbre = presArbre.has(x + ',' + y);
    // les fleurs viennent par taches : un bruit à grande échelle dit où
    const tache = hash(Math.floor(x / 3), Math.floor(y / 3), 201) < 0.22;
    if (tache && r < 0.6) { const nom = FL[(hash(Math.floor(x / 3), Math.floor(y / 3), 202) * FL.length) | 0]; for (let i = 0; i < 1 + (r * 5 | 0); i++) pose(nom, [x + hash(x, y, 210 + i), h, y + hash(x, y, 220 + i), hash(x, y, 230 + i) * TAU, 0.8 + 0.5 * hash(x, y, 240 + i)]); }
    else if (r > 0.9) pose('Trefle', [x + hash(x, y, 250), h, y + hash(x, y, 251), r * 40, 1 + hash(x, y, 252)]);
    if (hash(x, y, 260) < (arbre ? 0.3 : 0.03)) pose(BT[(hash(x, y, 261) * 4) | 0], [x + hash(x, y, 262), h + 0.01, y + hash(x, y, 263), hash(x, y, 264) * TAU, 0.6 + 0.5 * hash(x, y, 265)]);
    if (arbre && M.bloquee(x, y) && hash(x, y, 270) < 0.12) pose(GROS[(hash(x, y, 271) * GROS.length) | 0], [x + 0.5, h, y + 0.5, hash(x, y, 272) * TAU, 0.75 + 0.3 * hash(x, y, 273)]);
  }
  // lierre : par endroits sur les rebords, accroché à l'arête du haut et tourné vers le bas du rebord
  const ROT = { [MB.REBORD_BAS]: 0, [MB.REBORD_HAUT]: Math.PI, [MB.REBORD_DROITE]: Math.PI / 2, [MB.REBORD_GAUCHE]: -Math.PI / 2 };
  for (const c of rebords) if (hash(c.x, c.y, 280) < 0.3 && ROT[c.mb] !== undefined) {
    const a = ROT[c.mb]; pose(hash(c.x, c.y, 281) < 0.5 ? 'Lierre_cascade' : 'Lierre_rideau', [c.x + 0.5 + Math.sin(a) * 0.12, c.h + 0.46, c.y + 0.5 + Math.cos(a) * 0.2, a, 0.7, 0.4]);
  }
  // clôtures : une section de bois par case le long de chaque ligne du jeu, un poteau à chaque bout de section
  if (clotures.length) {
    const vus = new Set(), poteau = (x, y, z) => { const c = Math.round(x * 4) + ',' + Math.round(z * 4); if (vus.has(c)) return; vus.add(c); pose('Cloture_poteau', [x, y, z, hash(x * 5, z * 5) * 0.3, 0.92, 0.85]); };
    for (const [ax, az, bx, bz, y] of clotures) {
      const L = Math.hypot(bx - ax, bz - az); if (L < 0.2) continue;
      const n = Math.max(1, Math.round(L)), rot = Math.abs(bx - ax) >= Math.abs(bz - az) ? 0 : Math.PI / 2;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n; pose('Cloture_section', [cx + ax + (bx - ax) * t, y, cy + az + (bz - az) * t, rot, 1, 0.85, (L / n) / 1.25]);
      }
      for (let i = 0; i <= n; i++) { const t = i / n; poteau(cx + ax + (bx - ax) * t, y, cy + az + (bz - az) * t); }
    }
  }
  for (const [x, y, z, e] of grandsArbres) pose('Grand_arbre', [cx + x, y, cy + z, hash(x, z, 5) * TAU, e]);
  for (const [m, x, y, z, e] of roches) pose(m, [cx + x, y, cy + z, (hash(x * 3, z * 3, 7) - 0.5) * 1.2, e * (0.95 + 0.1 * hash(x, z, 8))]);
  // tulipes : quatre grosses touffes par case, couleurs par taches (rose et orange surtout, comme le jeu)
  const TU = ['Tulipes_roses', 'Tulipes_orange', 'Tulipes_roses', 'Tulipes_melange', 'Tulipes_orange', 'Tulipes_rouges', 'Tulipes_violettes', 'Tulipes_jaunes'];
  for (const [x, y, z] of tulipes) {
    const X = cx + x, Z = cy + z, t = hash(Math.floor(X / 2), Math.floor(Z / 2), 300);
    [[0.27, 0.28], [0.75, 0.3], [0.3, 0.76], [0.76, 0.78]].forEach(([a, b], i) => {
      const nom = hash(X, Z, 310 + i) < 0.75 ? TU[(t * 3 | 0) + (i % 2)] : TU[(hash(X, Z, 320 + i) * TU.length) | 0];
      pose(nom, [X + a + (hash(X, Z, 330 + i) - 0.5) * 0.12, y, Z + b + (hash(X, Z, 340 + i) - 0.5) * 0.12, hash(X, Z, 350 + i) * TAU, 1.75 + 0.3 * hash(X, Z, 360 + i)]);
    });
  }
  // rien ne traverse un bâtiment : arbres, fleurs, brindilles, souches… posés dans l'emprise d'un bâtiment sont retirés
  const emprises = [];
  carte.updateWorldMatrix(true, true);
  for (const b of carte.children) if (!b.userData.sol) { const bx = new THREE.Box3().setFromObject(b); if (!bx.isEmpty() && bx.max.y - bx.min.y > 1.4) emprises.push(bx); }
  const dehors = (l, m) => l.filter(([x, , z]) => !emprises.some((b) => x > b.min.x - m && x < b.max.x + m && z > b.min.z - m && z < b.max.z + m));
  if (emprises.length) for (const nom of Object.keys(tas)) if (!/^Cloture/.test(nom) && nom !== 'sapin') tas[nom] = dehors(tas[nom], 0.02);
  // un sapin près d'un bâtiment : sa jupe (RAYON_SAPIN × échelle) s'arrête au mur ; trop petit, il est retiré
  if (emprises.length && tas.sapin) tas.sapin = tas.sapin.map((t) => {
    const [x, , z] = t; let d = Infinity;
    for (const b of emprises) { const dx = Math.max(b.min.x - x, 0, x - b.max.x), dz = Math.max(b.min.z - z, 0, z - b.max.z); d = Math.min(d, Math.hypot(dx, dz)); }
    const emax = (d - 0.08) / RAYON_SAPIN;
    if (t[4] <= emax) return t;
    if (emax < 0.22) return null;
    const k = emax / t[4]; return [t[0], t[1], t[2], t[3], t[4] * k, t[5] * k];
  }).filter(Boolean);
  for (const [nom, l] of Object.entries(tas)) if (K[nom] && l.length) g.add(semis(K[nom].g, K[nom].poser, l));
  if (rebords.length) { const m = new THREE.Mesh(geoRebords(rebords, 0.5)); k.mRoche(m); m.frustumCulled = false; g.add(m); }
  return g;
}

/** le voile de lumière : un halo chaud qui vient du coin du soleil, un léger assombrissement à l'opposé */
function voile() {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { uForce: { value: R.brume } }, depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: 'varying vec2 vU; void main() { vU = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `varying vec2 vU; uniform float uForce;
      void main() {
        float d = distance(vU * vec2(1.25, 1.0), vec2(-0.05, 1.08));
        float halo = pow(smoothstep(1.25, 0.0, d), 2.2) * uForce;
        float coin = smoothstep(0.55, 1.5, distance(vU * vec2(1.25, 1.0), vec2(0.1, 1.0))) * 0.2 * uForce;
        gl_FragColor = vec4(vec3(1.0, 0.86, 0.52) * halo, coin);
      }`,
  }));
  m.frustumCulled = false; m.renderOrder = 99999;
  return m;
}
