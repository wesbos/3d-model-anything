import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import scan from '../../data/demos/sov-1/room.json';
import { loadTextures, materials, mulberry32 } from '../../packages/room-runtime/materials';
import { box, boxUV, cushion, cylinder, lathe, mesh, place, sphere, tube, type V3 } from '../../packages/room-runtime/helpers';
import { buildWall, wallMatrix, wallPoint, type Opening, type WallDef } from '../../packages/room-runtime/walls';
import { batchStatic } from '../../packages/room-runtime/batch';
import type { BuiltRoom, PhotoPose, RoomLayout, RoomModule } from '../../packages/room-runtime/types';

/*
 * Sov 1 (Stuga 1), captured 2026-12-21 with 3D Model Anything (house-capture/5, room 0).
 *
 * Measured (RoomPlan + LiDAR, room-local meters): wall lines, wall height 2.34 m (LiDAR
 * ceiling histogram peaks at 2.33–2.34), window and door openings, the wardrobe recess and
 * its 0.27 m wall fin, footprints of bed, wardrobe, chair and nightstand, the ceiling lamp
 * position (LiDAR cluster at x −0.13, z 0.0).
 * Modeled from photos: board paneling, oak floor, window frame/sill/radiator/curtains, door,
 * wardrobe construction, spindle chair, quilted bedspread, rag rug, suitcase, drying rack.
 * Approximate: exterior wall thickness, fin thickness, rug position, rack/suitcase position,
 * lamp head aim and all colors (photos are warm-lit by the ceiling spots).
 * Left out on purpose: bags, clothes and other loose luggage on the bed and floor.
 */

const H = 2.34;
const PLAN = scan.polygon as [number, number][];

function inside(x: number, z: number, poly = PLAN) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

// ---------------------------------------------------------------- textures

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, repeat: [number, number]) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.repeat.set(...repeat);
  return t;
}

/** Whitewashed vertical pine boards, 8 × 135 mm per tile (photos 45–47, 65). */
const BOARD = 0.135;
function boardTexture() {
  const rnd = mulberry32(11);
  return canvasTex(1024, 1024, (c) => {
    const bw = 128;
    for (let b = 0; b < 8; b++) {
      const x0 = b * bw;
      const tint = 0.94 + rnd() * 0.08;
      c.fillStyle = `rgb(${230 * tint},${204 * tint},${176 * tint})`;
      c.fillRect(x0, 0, bw, 1024);
      // grain: long soft streaks
      for (let i = 0; i < 18; i++) {
        const gx = x0 + rnd() * bw;
        c.strokeStyle = `rgba(${170 + rnd() * 30},${130 + rnd() * 20},${90},${0.06 + rnd() * 0.08})`;
        c.lineWidth = 1 + rnd() * 3;
        c.beginPath();
        c.moveTo(gx, 0);
        for (let y = 0; y <= 1024; y += 64) c.lineTo(gx + Math.sin(y / 180 + b + i) * 4 * rnd(), y);
        c.stroke();
      }
      // knots (pale, whitewashed over)
      const knots = Math.floor(rnd() * 3);
      for (let k = 0; k < knots; k++) {
        const kx = x0 + 20 + rnd() * (bw - 40), ky = rnd() * 1024, r = 4 + rnd() * 7;
        const g = c.createRadialGradient(kx, ky, 0, kx, ky, r * 2.2);
        g.addColorStop(0, 'rgba(120,85,55,0.75)');
        g.addColorStop(0.45, 'rgba(150,110,70,0.35)');
        g.addColorStop(1, 'rgba(150,110,70,0)');
        c.fillStyle = g;
        c.beginPath(); c.ellipse(kx, ky, r * 2.2, r * 3, 0, 0, Math.PI * 2); c.fill();
      }
      // V-groove between boards
      c.fillStyle = 'rgba(110,80,55,0.55)';
      c.fillRect(x0, 0, 3, 1024);
      c.fillStyle = 'rgba(255,245,230,0.35)';
      c.fillRect(x0 + 3, 0, 2, 1024);
    }
  }, [1 / (BOARD * 8), 1 / (BOARD * 8)]);
}

/** Light oak plank floor, 190 mm planks, random lengths (photos 84–86). */
function floorTexture() {
  const rnd = mulberry32(5);
  // tile = 1.52 m × 1.52 m: 8 planks across
  return canvasTex(1024, 1024, (c) => {
    const pw = 128;
    for (let p = 0; p < 8; p++) {
      let y = -rnd() * 900;
      while (y < 1024) {
        const len = 500 + rnd() * 700;
        const t = 0.9 + rnd() * 0.14;
        c.fillStyle = `rgb(${200 * t},${166 * t},${132 * t})`;
        c.fillRect(p * pw, y, pw, len);
        for (let i = 0; i < 14; i++) {
          const gx = p * pw + rnd() * pw;
          c.strokeStyle = `rgba(${130 + rnd() * 40},${95 + rnd() * 30},${65},${0.08 + rnd() * 0.12})`;
          c.lineWidth = 0.6 + rnd() * 2;
          c.beginPath(); c.moveTo(gx, y);
          c.bezierCurveTo(gx + (rnd() - 0.5) * 10, y + len / 3, gx + (rnd() - 0.5) * 10, y + (2 * len) / 3, gx + (rnd() - 0.5) * 6, y + len);
          c.stroke();
        }
        if (rnd() < 0.5) { // small dark knots typical of rustic oak
          const kx = p * pw + 15 + rnd() * (pw - 30), ky = y + rnd() * len;
          c.fillStyle = 'rgba(90,65,45,0.55)';
          c.beginPath(); c.ellipse(kx, ky, 2 + rnd() * 3, 4 + rnd() * 6, 0, 0, Math.PI * 2); c.fill();
        }
        c.fillStyle = 'rgba(95,70,50,0.6)';
        c.fillRect(p * pw, y, pw, 2);
        y += len;
      }
      c.fillStyle = 'rgba(95,70,50,0.5)';
      c.fillRect(p * pw, 0, 2, 1024);
    }
  }, [1 / 1.52, 1 / 1.52]);
}

/** Quilted gray bedspread: wavy stitch channels (photos 74–77, 86). */
function quiltTexture() {
  return canvasTex(512, 512, (c) => {
    c.fillStyle = '#85858a';
    c.fillRect(0, 0, 512, 512);
    for (let row = 0; row < 16; row++) {
      const y0 = row * 32;
      c.strokeStyle = 'rgba(60,60,64,0.35)';
      c.lineWidth = 2;
      c.beginPath();
      for (let x = 0; x <= 512; x += 4) c.lineTo(x, y0 + Math.sin((x / 512) * Math.PI * 8 + row) * 6);
      c.stroke();
      c.strokeStyle = 'rgba(200,200,204,0.12)';
      c.lineWidth = 5;
      c.beginPath();
      for (let x = 0; x <= 512; x += 4) c.lineTo(x, y0 + 14 + Math.sin((x / 512) * Math.PI * 8 + row) * 6);
      c.stroke();
    }
  }, [1 / 0.45, 1 / 0.45]);
}

/** Space-dyed rag rug: fine slate / gray / off-white streaks running lengthwise (photo 70). */
function rugTexture() {
  const rnd = mulberry32(3);
  const cols = ['#353c43', '#4a535b', '#6b7279', '#9a9ea2', '#c9c9c4', '#e6e5df', '#eeede8'];
  return canvasTex(512, 2048, (c) => {
    c.fillStyle = '#a3a5a6';
    c.fillRect(0, 0, 512, 2048);
    // texture v runs along the rug's 2 m length: each warp column is a chain of short dyed dashes
    for (let x = 0; x < 512; x += 2) {
      // dark and light runs drift slowly across the width, as in the photo
      const bias = 0.5 + 0.35 * Math.sin(x / 23) * Math.sin(x / 71 + 1);
      for (let y = -rnd() * 40; y < 2048;) {
        const len = 8 + rnd() * 46;
        const k = Math.min(cols.length - 1, Math.max(0, Math.floor((rnd() * 0.75 + bias * 0.5) * cols.length - 1)));
        c.fillStyle = cols[k];
        c.fillRect(x, y, 2, len);
        y += len;
      }
    }
    // weft ticks: faint horizontal texture
    c.fillStyle = 'rgba(30,34,38,0.12)';
    for (let y = 0; y < 2048; y += 6) c.fillRect(0, y, 512, 1);
  }, [1, 1]);
}

/** Ceiling: white boards, 0.6 m wide with faint seams (photos 92–101). */
function ceilingTexture() {
  return canvasTex(512, 512, (c) => {
    c.fillStyle = '#f4f2ee';
    c.fillRect(0, 0, 512, 512);
    c.fillStyle = 'rgba(150,140,130,0.35)';
    c.fillRect(0, 0, 2, 512);
  }, [1 / 0.6, 1 / 0.6]);
}

// ---------------------------------------------------------------- walls

function wallDefs(paint: THREE.Material, trim: THREE.Material): WallDef[] {
  return scan.walls.map((w) => {
    const u = new THREE.Vector3(...(w.u as V3));
    const n = new THREE.Vector3(...(w.n as V3));
    const origin = new THREE.Vector3(...(w.origin as V3));
    const end = origin.clone().addScaledVector(u, w.length);
    // per-end slab extension: 0 where the corner is an outside corner or a free fin end
    const probe = (p: THREE.Vector3, d: THREE.Vector3) => {
      const q = p.clone().addScaledVector(d, 0.05).addScaledVector(n, 0.05);
      return inside(q.x, q.z) ? 0 : 0.3;
    };
    const openings: Opening[] = w.openings.map((o) =>
      o.kind === 'door'
        ? { kind: 'rect', u0: o.u0, u1: o.u1, v0: 0, v1: o.v1 }
        : { kind: 'rect', u0: o.u0, u1: o.u1, v0: o.v0, v1: o.v1 });
    // walls 0 and 2 are exterior (log/stud wall); interior partitions are thinner
    const thickness = w.index === 0 || w.index === 2 ? 0.22 : w.index === 6 ? 0.08 : 0.1;
    return {
      name: `w${w.index}`, origin, u, n, length: w.length, thickness, openings, panels: [],
      height: H, crown: false, ext: [probe(origin, u.clone().negate()), probe(end, u)] as [number, number],
      material: paint, trimMaterial: trim,
    } satisfies WallDef;
  });
}

/** Thin pine skirting (≈45 mm), replaces the runtime's tall colonial baseboard. */
function skirting(w: WallDef, mat: THREE.Material, gaps: [number, number][]) {
  const g = new THREE.Group();
  let s = 0;
  for (const [a, b] of [...gaps, [w.length, w.length] as [number, number]]) {
    if (a - s > 0.02) {
      const m = box([a - s, 0.045, 0.012], [0, 0, 0], mat);
      m.applyMatrix4(wallMatrix(w));
      m.position.copy(wallPoint(w, (s + a) / 2, 0.0225, 0.006));
      g.add(m);
    }
    s = b;
  }
  return g;
}

function onWall(obj: THREE.Object3D, w: WallDef, u: number, v: number, out = 0) {
  obj.quaternion.setFromRotationMatrix(wallMatrix(w));
  obj.position.copy(wallPoint(w, u, v, out));
  return obj;
}

// ---------------------------------------------------------------- fixtures

function windowUnit(w: WallDef, o: Extract<Opening, { kind: 'rect' }>, mats: Record<string, THREE.Material>) {
  const g = new THREE.Group(); g.name = 'window';
  const W = o.u1 - o.u0, Hh = o.v1 - o.v0, cu = (o.u0 + o.u1) / 2, cv = (o.v0 + o.v1) / 2;
  const depth = -w.thickness + 0.07; // frame plane, near the outside of the wall
  const part = (size: V3, u: number, v: number, out: number, mat = mats.frame) => g.add(onWall(box(size, [0, 0, 0], mat), w, u, v, out));
  // white reveal lining (jambs, head) and grey stone sill
  part([0.02, Hh, w.thickness - 0.07], o.u0 + 0.01, cv, depth / 2, mats.reveal);
  part([0.02, Hh, w.thickness - 0.07], o.u1 - 0.01, cv, depth / 2, mats.reveal);
  part([W, 0.02, w.thickness - 0.07], cu, o.v1 - 0.01, depth / 2, mats.reveal);
  part([W + 0.08, 0.03, w.thickness - 0.03], cu, o.v0 - 0.005, -(w.thickness - 0.03) / 2 + 0.04, mats.sill);
  // outer frame + two side-hung casements (photos 0, 38)
  const f = 0.055, s = 0.05;
  part([W, f, 0.07], cu, o.v0 + f / 2, depth);
  part([W, f, 0.07], cu, o.v1 - f / 2, depth);
  part([f, Hh, 0.07], o.u0 + f / 2, cv, depth);
  part([f, Hh, 0.07], o.u1 - f / 2, cv, depth);
  // dark grey exterior frame, seen as a band above the sashes (photos 0, 38)
  part([W - 0.02, 0.06, 0.02], cu, o.v1 - f - 0.03, depth - 0.045, mats.outer);
  part([0.09, Hh - 2 * f, 0.075], cu, cv, depth + 0.005); // meeting stiles
  for (const [a, b] of [[o.u0 + f, cu - 0.045], [cu + 0.045, o.u1 - f]]) {
    const sw = b - a, sc = (a + b) / 2;
    part([sw, s, 0.06], sc, o.v0 + f + s / 2, depth + 0.012);
    part([sw, s, 0.06], sc, o.v1 - f - s / 2, depth + 0.012);
    part([s, Hh - 2 * f, 0.06], a + s / 2, cv, depth + 0.012);
    part([s, Hh - 2 * f, 0.06], b - s / 2, cv, depth + 0.012);
  }
  // handles on the meeting stiles
  for (const du of [-0.03, 0.03]) part([0.015, 0.12, 0.03], cu + du, cv - 0.05, depth + 0.06, mats.chrome);
  // glass + the view outside (pine forest, photo 0)
  const glass = mesh(new THREE.PlaneGeometry(W - 2 * f, Hh - 2 * f), mats.glass);
  glass.castShadow = false;
  g.add(onWall(glass, w, cu, cv, depth - 0.01));
  // kept just behind the frame so it never shows above the wall in the dollhouse view
  const view = mesh(new THREE.PlaneGeometry(W * 1.5, Hh * 1.3), mats.view);
  view.castShadow = view.receiveShadow = false;
  g.add(onWall(view, w, cu, cv, -w.thickness - 0.25));
  return g;
}

function radiator(mat: THREE.Material, width: number) {
  const g = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const n = Math.round(width / 0.033);
  for (let i = 0; i < n; i++) {
    const b = new THREE.BoxGeometry(0.022, 0.5, 0.06);
    b.translate(-width / 2 + (i + 0.5) * (width / n), 0, 0);
    geos.push(b);
  }
  geos.push(new THREE.BoxGeometry(width, 0.035, 0.07).translate(0, 0.265, 0));
  geos.push(new THREE.BoxGeometry(width, 0.035, 0.07).translate(0, -0.265, 0));
  g.add(mesh(boxUV(mergeGeometries(geos)), mat, 'radiator'));
  return g;
}

function curtain(width: number, height: number, mat: THREE.Material, folds: number) {
  const geo = new THREE.PlaneGeometry(width, height, 48, 8);
  const p = geo.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    const t = (x / width + 0.5) * folds * Math.PI * 2;
    const flare = 1 + (0.5 - y / height) * 0.5; // folds open slightly toward the hem
    p.setZ(i, Math.sin(t) * 0.025 * flare);
  }
  geo.translate(0, -height / 2, 0);
  geo.computeVertexNormals();
  return mesh(geo, mat, 'curtain');
}

function door(w: WallDef, o: Extract<Opening, { kind: 'rect' }>, mats: Record<string, THREE.Material>) {
  const g = new THREE.Group(); g.name = 'door';
  const W = o.u1 - o.u0, cu = (o.u0 + o.u1) / 2;
  // flat white leaf set in a white lined frame (photos 13, 67, 94–98)
  g.add(onWall(box([W - 0.06, o.v1 - 0.03, 0.04], [0, 0, 0], mats.door), w, cu, (o.v1 - 0.03) / 2, -0.03));
  const lining = (size: V3, u: number, v: number) => g.add(onWall(box(size, [0, 0, 0], mats.door), w, u, v, -w.thickness / 2));
  lining([0.03, o.v1, w.thickness], o.u0 + 0.015, o.v1 / 2);
  lining([0.03, o.v1, w.thickness], o.u1 - 0.015, o.v1 / 2);
  lining([W, 0.03, w.thickness], cu, o.v1 - 0.015);
  // casing: flat 55 mm boards, just proud of the paneling
  const cas = (size: V3, u: number, v: number) => g.add(onWall(box(size, [0, 0, 0], mats.door), w, u, v, 0.008));
  cas([0.055, o.v1 + 0.055, 0.016], o.u0 - 0.0275, (o.v1 + 0.055) / 2);
  cas([0.055, o.v1 + 0.055, 0.016], o.u1 + 0.0275, (o.v1 + 0.055) / 2);
  cas([W + 0.11, 0.055, 0.016], cu, o.v1 + 0.0275);
  // lever handle + escutcheon on the left (hinges right), photo 67
  const hu = o.u0 + 0.085;
  g.add(onWall(box([0.035, 0.15, 0.008], [0, 0, 0], mats.chrome), w, hu, 1.02, -0.005));
  const lever = tube([[0, 0, 0], [0, 0, 0.05], [0.04, 0, 0.065], [0.12, 0, 0.065]], 0.009, mats.chrome, 12);
  g.add(onWall(lever, w, hu, 1.05, 0));
  // light switch right of the door
  g.add(onWall(box([0.08, 0.08, 0.012], [0, 0, 0], mats.switch), w, o.u1 + 0.17, 1.05, 0.006));
  return g;
}

function wardrobe(mats: Record<string, THREE.Material>) {
  // local frame: x along the front (1.15), +z = front, y up; RoomPlan box 1.15 × 1.93 × 0.58
  const g = new THREE.Group(); g.name = 'wardrobe';
  const W = 1.15, D = 0.58, Hh = 1.93, plinth = 0.09, top = Hh - 0.1;
  g.add(box([W - 0.04, Hh - 0.1, D - 0.03], [0, (Hh - 0.1) / 2, -0.015], mats.white));
  g.add(box([W - 0.1, plinth, 0.02], [0, plinth / 2, D / 2 - 0.05], mats.white));
  // cornice: stepped top (photos 24–28)
  g.add(box([W, 0.05, D], [0, top + 0.025, 0], mats.white));
  g.add(box([W + 0.04, 0.05, D + 0.02], [0, top + 0.075, 0.01], mats.white));
  // two doors with frame-and-panel fronts
  const dw = (W - 0.05) / 2, dh = top - plinth - 0.02;
  for (const s of [-1, 1]) {
    const cx = s * (dw / 2 + 0.005);
    const z = D / 2 - 0.01;
    g.add(box([dw, dh, 0.02], [cx, plinth + 0.01 + dh / 2, z], mats.white));
    const rail = 0.08;
    g.add(box([dw, rail, 0.012], [cx, plinth + 0.01 + rail / 2, z + 0.016], mats.white));
    g.add(box([dw, rail, 0.012], [cx, plinth + 0.01 + dh - rail / 2, z + 0.016], mats.white));
    g.add(box([rail, dh - 2 * rail, 0.012], [cx - dw / 2 + rail / 2, plinth + 0.01 + dh / 2, z + 0.016], mats.white));
    g.add(box([rail, dh - 2 * rail, 0.012], [cx + dw / 2 - rail / 2, plinth + 0.01 + dh / 2, z + 0.016], mats.white));
    g.add(sphere(0.014, [s * 0.05, 0.98, z + 0.03], mats.black));
  }
  return g;
}

function nightstand(mats: Record<string, THREE.Material>) {
  // RoomPlan 0.527 × 0.569 × 0.36; white, one door, black knob (photos 4, 84, 91)
  const g = new THREE.Group(); g.name = 'nightstand';
  const W = 0.5, D = 0.36, Hh = 0.57;
  g.add(box([W - 0.04, Hh - 0.1, D - 0.03], [0, 0.05 + (Hh - 0.1) / 2, -0.01], mats.white));
  g.add(box([W, 0.025, D + 0.01], [0, Hh - 0.0125, 0], mats.white));
  for (const s of [-1, 1]) g.add(box([0.025, 0.07, D - 0.04], [s * (W / 2 - 0.03), 0.035, 0], mats.white));
  g.add(box([W - 0.06, Hh - 0.12, 0.018], [0, 0.06 + (Hh - 0.12) / 2, D / 2 - 0.005], mats.white));
  g.add(sphere(0.012, [W / 2 - 0.08, 0.42, D / 2 + 0.012], mats.black));
  return g;
}

function spindleChair(mats: Record<string, THREE.Material>) {
  // white painted spindle-back chair (photos 0, 35–37, 80–82); +z = front
  const g = new THREE.Group(); g.name = 'chair';
  const seatY = 0.45;
  const seat = cushion([0.42, 0.035, 0.4], [0, seatY, 0], 0.012, mats.chair);
  g.add(seat);
  const leg = (x: number, z: number, top: number, splay: number) => {
    const l = lathe([[0.012, 0], [0.016, 0.05], [0.017, 0.2], [0.014, 0.28], [0.017, 0.33], [0.015, top]], mats.chair, 10);
    l.position.set(x, 0, z);
    l.rotation.set(-Math.sign(z) * splay, 0, Math.sign(x) * splay);
    return l;
  };
  for (const [x, z] of [[-0.17, 0.16], [0.17, 0.16], [-0.16, -0.16], [0.16, -0.16]]) g.add(leg(x, z, seatY, 0.06));
  // stretchers
  g.add(box([0.36, 0.018, 0.018], [0, 0.18, 0.165], mats.chair));
  g.add(box([0.018, 0.018, 0.33], [-0.175, 0.16, 0], mats.chair));
  g.add(box([0.018, 0.018, 0.33], [0.175, 0.16, 0], mats.chair));
  // back: two posts, curved top rail, five spindles
  const backTop = 0.82;
  for (const x of [-0.18, 0.18]) g.add(tube([[x, seatY, -0.18], [x * 1.04, 0.65, -0.22], [x * 1.08, backTop, -0.25]], 0.014, mats.chair, 8));
  g.add(tube([[-0.2, backTop - 0.03, -0.25], [0, backTop, -0.28], [0.2, backTop - 0.03, -0.25]], 0.022, mats.chair, 16));
  for (let i = 0; i < 5; i++) {
    const x = -0.12 + i * 0.06;
    g.add(tube([[x, seatY + 0.02, -0.18], [x, 0.64, -0.23], [x, backTop - 0.03, -0.265]], 0.008, mats.chair, 8));
  }
  return g;
}

function bed(mats: Record<string, THREE.Material>) {
  // local: x across (1.87), z along (2.05), +z = foot; RoomPlan bounds include luggage on top
  const g = new THREE.Group(); g.name = 'bed';
  const W = 1.82, L = 2.02, top = 0.56;
  for (const x of [-W / 2 + 0.12, W / 2 - 0.12]) for (const z of [-L / 2 + 0.12, L / 2 - 0.12])
    g.add(cylinder(0.022, 0.16, [x, 0.08, z], mats.chrome, 16));
  g.add(cushion([W - 0.04, top - 0.16, L - 0.04], [0, 0.16 + (top - 0.16) / 2, 0], 0.06, mats.mattress));
  // bedspread: thick quilted throw over the top, skirt hanging to ~0.14 m (photos 74–77)
  g.add(cushion([W + 0.03, 0.05, L + 0.02], [0, top + 0.01, 0.005], 0.022, mats.quilt));
  const skirtH = top - 0.14;
  g.add(box([W + 0.03, skirtH, 0.015], [0, 0.14 + skirtH / 2, L / 2 + 0.012], mats.quilt));
  for (const s of [-1, 1]) g.add(box([0.015, skirtH, L + 0.02], [s * (W / 2 + 0.012), 0.14 + skirtH / 2, 0.005], mats.quilt));
  // pillow lumps under the spread at the head
  for (const x of [-0.45, 0.45]) {
    const p = cushion([0.7, 0.1, 0.45], [x, top + 0.07, -L / 2 + 0.3], 0.05, mats.quilt);
    g.add(p);
  }
  return g;
}

function rug(mat: THREE.Material, fringe: THREE.Material, w: number, l: number) {
  const g = new THREE.Group(); g.name = 'rug';
  const r = mesh(new THREE.BoxGeometry(w, 0.008, l), mat);
  r.position.y = 0.004; r.castShadow = false;
  g.add(r);
  for (const s of [-1, 1]) {
    const f = mesh(new THREE.BoxGeometry(w, 0.003, 0.05), fringe);
    f.position.set(0, 0.002, s * (l / 2 + 0.025)); f.castShadow = false;
    g.add(f);
  }
  return g;
}

function suitcase(mats: Record<string, THREE.Material>) {
  const g = new THREE.Group(); g.name = 'suitcase';
  g.add(cushion([0.44, 0.66, 0.26], [0, 0.06 + 0.33, 0], 0.04, mats.shell));
  for (const x of [-0.17, 0.17]) for (const z of [-0.09, 0.09]) g.add(cylinder(0.025, 0.05, [x, 0.03, z], mats.black, 12));
  g.add(box([0.2, 0.03, 0.04], [0, 0.73, 0], mats.black));
  return g;
}

function dryingRack(mat: THREE.Material) {
  // folded wire drying rack leaning in the corner by the wardrobe (photos 32–36)
  const g = new THREE.Group(); g.name = 'drying-rack';
  const W = 0.55, L = 1.25;
  const geos: THREE.BufferGeometry[] = [];
  const rod = (len: number, x: number, y: number, horiz: boolean) => {
    const c = new THREE.CylinderGeometry(horiz ? 0.003 : 0.009, horiz ? 0.003 : 0.009, len, 6);
    if (horiz) c.rotateZ(Math.PI / 2);
    c.translate(x, y, 0);
    geos.push(c);
  };
  rod(L, -W / 2, L / 2, false); rod(L, W / 2, L / 2, false);
  for (let i = 1; i < 18; i++) rod(W, 0, (i * L) / 18, true);
  const m = mesh(mergeGeometries(geos), mat);
  m.rotation.x = -0.12;
  g.add(m);
  return g;
}

/** Where the two spot heads point (photos 13, 90–93): a pool on the door wall right of the door, one on the bed. */
const SPOTS: { aim: V3; intensity: number }[] = [
  { aim: [0.15, 1.05, 1.56], intensity: 42 },
  { aim: [-0.95, 0.55, -0.35], intensity: 22 },
];
const LAMP: V3 = [-0.13, H, 0.0];

function ceilingLamp(mats: Record<string, THREE.Material>) {
  // round ceiling plate with two cylindrical spot heads (photos 90–93)
  const g = new THREE.Group(); g.name = 'ceiling-lamp';
  g.add(cylinder(0.09, 0.025, [0, -0.0125, 0], mats.white, 24));
  for (const [i, x] of [-0.05, 0.05].entries()) {
    const head = new THREE.Group();
    head.add(cylinder(0.036, 0.1, [0, -0.05, 0], mats.white, 20));
    const lens = cylinder(0.03, 0.003, [0, -0.101, 0], mats.glow, 20);
    lens.castShadow = false;
    head.add(lens);
    head.position.set(x, -0.04, 0);
    const dir = new THREE.Vector3(...SPOTS[i].aim).sub(new THREE.Vector3(LAMP[0] + x, H - 0.04, LAMP[2])).normalize();
    head.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    g.add(head);
  }
  return g;
}

// ---------------------------------------------------------------- room

export const sov1: RoomModule = {
  id: 'sov-1', label: 'Sov 1 · Stuga 1',
  async build(): Promise<BuiltRoom> {
    await loadTextures();
    const m = materials();
    const boards = new THREE.MeshStandardMaterial({ map: boardTexture(), roughness: 0.78, color: '#ffffff' });
    const white = new THREE.MeshStandardMaterial({ color: '#f3f1ec', roughness: 0.45 });
    const mats: Record<string, THREE.Material> = {
      frame: new THREE.MeshStandardMaterial({ color: '#f6f5f1', roughness: 0.35 }),
      outer: new THREE.MeshStandardMaterial({ color: '#3d4144', roughness: 0.6 }),
      reveal: white,
      sill: new THREE.MeshStandardMaterial({ color: '#cfcac2', roughness: 0.5 }),
      glass: new THREE.MeshStandardMaterial({ color: '#d9e2e6', roughness: 0.03, metalness: 0.1, transparent: true, opacity: 0.12 }),
      view: new THREE.MeshBasicMaterial({ map: await (async () => {
        const t = await new THREE.TextureLoader().loadAsync('/sov-1/window-view.jpg').catch(() => null);
        if (t) t.colorSpace = THREE.SRGBColorSpace;
        return t;
      })(), color: '#e8eee8', toneMapped: false }),
      chrome: new THREE.MeshStandardMaterial({ color: '#c8c8c8', metalness: 1, roughness: 0.28 }),
      door: new THREE.MeshStandardMaterial({ color: '#f4f3ef', roughness: 0.4 }),
      switch: new THREE.MeshStandardMaterial({ color: '#f7f7f5', roughness: 0.3 }),
      white,
      black: new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.5 }),
      chair: new THREE.MeshStandardMaterial({ color: '#f1eee6', roughness: 0.5 }),
      mattress: new THREE.MeshStandardMaterial({ color: '#d7d8da', roughness: 0.95 }),
      quilt: new THREE.MeshStandardMaterial({ map: quiltTexture(), color: '#b8b8bc', normalMap: m.linenWhite.normalMap, roughness: 0.95 }),
      shell: new THREE.MeshStandardMaterial({ color: '#1b1c1f', roughness: 0.35, metalness: 0.1 }),
      rack: new THREE.MeshStandardMaterial({ color: '#f2f2f2', roughness: 0.4 }),
      glow: new THREE.MeshBasicMaterial({ color: '#fff3d8' }),
    };
    const curtainMat = new THREE.MeshStandardMaterial({ color: '#f1ead8', roughness: 0.9, side: THREE.DoubleSide, normalMap: m.linenWhite.normalMap });
    const rodWood = new THREE.MeshStandardMaterial({ color: '#e7d8c0', roughness: 0.6 });
    const skirt = new THREE.MeshStandardMaterial({ color: '#e3cfb4', roughness: 0.7 });

    const group = new THREE.Group();
    group.name = 'sov-1';
    const defs = wallDefs(boards, white);
    const walls = defs.map((def) => {
      const wg = buildWall(def, m);
      // the runtime baseboard is a 16 cm colonial profile; this room has slim pine skirting
      for (const c of [...wg.children]) if (c.name === 'baseboard') wg.remove(c);
      const gaps: [number, number][] = def.openings
        .filter((o): o is Extract<Opening, { kind: 'rect' }> => o.kind === 'rect' && o.v0 === 0)
        .map((o) => [o.u0 - 0.055, o.u1 + 0.055]);
      wg.add(skirting(def, skirt, gaps));
      return { def, group: wg as THREE.Object3D };
    });

    // window wall (0): window, radiator, curtains on a wooden rod, ventilation box
    const w0 = defs[0];
    const win = w0.openings[0] as Extract<Opening, { kind: 'rect' }>;
    const g0 = walls[0].group as THREE.Group;
    g0.add(windowUnit(w0, win, mats));
    const wc = (win.u0 + win.u1) / 2;
    g0.add(onWall(radiator(white, win.u1 - win.u0 - 0.05), w0, wc, 0.42, 0.055));
    const rodV = 2.2, rodA = win.u0 - 0.33, rodB = win.u1 + 0.33;
    const rodMesh = mesh(new THREE.CylinderGeometry(0.014, 0.014, rodB - rodA, 16).rotateZ(Math.PI / 2), rodWood);
    g0.add(onWall(rodMesh, w0, (rodA + rodB) / 2, rodV, 0.09));
    for (const u of [rodA, rodB]) {
      g0.add(onWall(sphere(0.03, [0, 0, 0], rodWood), w0, u + (u < wc ? -0.03 : 0.03), rodV, 0.09));
      g0.add(onWall(box([0.025, 0.06, 0.09], [0, 0, 0], rodWood), w0, u + (u < wc ? 0.06 : -0.06), rodV - 0.01, 0.045));
    }
    const cH = rodV - 0.84;
    g0.add(onWall(curtain(0.34, cH, curtainMat, 4), w0, win.u0 - 0.1, rodV - 0.01, 0.09));
    g0.add(onWall(curtain(0.34, cH, curtainMat, 4), w0, win.u1 + 0.1, rodV - 0.01, 0.09));
    g0.add(onWall(box([0.14, 0.1, 0.05], [0, 0, 0], mats.switch), w0, win.u0 - 0.42, 2.06, 0.025));

    // door wall (1)
    const w1 = defs[1];
    (walls[1].group as THREE.Group).add(door(w1, w1.openings[0] as Extract<Opening, { kind: 'rect' }>, mats));

    // floor + ceiling from the measured polygon
    const shape = new THREE.Shape(PLAN.map(([x, z]) => new THREE.Vector2(x, -z)));
    const floorGeo = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
    boxUV(floorGeo);
    const floorMat = new THREE.MeshStandardMaterial({ map: floorTexture(), normalMap: m.woodFloor.normalMap, normalScale: new THREE.Vector2(0.4, 0.4), roughness: 0.6, color: '#d2b597' });
    const floor = mesh(floorGeo, floorMat, 'floor');
    floor.castShadow = false;
    group.add(floor);
    // rotateX(+90°) maps shape y → world z, so the ceiling shape takes +z (the floor's takes −z)
    const ceilShape = new THREE.Shape(PLAN.map(([x, z]) => new THREE.Vector2(x, z)));
    const ceilGeo = new THREE.ShapeGeometry(ceilShape).rotateX(Math.PI / 2).translate(0, H, 0);
    boxUV(ceilGeo);
    const ceiling = new THREE.Group(); ceiling.name = 'ceiling';
    ceiling.add(mesh(ceilGeo, new THREE.MeshStandardMaterial({ map: ceilingTexture(), roughness: 0.85 }), 'ceiling'));
    const lamp = place(ceilingLamp(mats), LAMP);
    ceiling.add(lamp);
    group.add(ceiling, ...walls.map((w) => w.group));

    // furniture at RoomPlan positions; rotY turns local +z (front) as RoomPlan reports
    const obj = (cat: string, i = 0) => scan.objects.filter((o) => o.category === cat)[i];
    const b = obj('bed');
    group.add(place(bed(mats), [b.center[0] + 0.01, 0, b.center[2]], b.rotY));
    const wr = obj('storage', 0);
    group.add(place(wardrobe(mats), [wr.center[0], 0, wr.center[2]], wr.rotY));
    const ns = obj('storage', 1);
    group.add(place(nightstand(mats), [ns.center[0] + 0.02, 0, ns.center[2]], ns.rotY));
    const ch = obj('chair');
    group.add(place(spindleChair(mats), [ch.center[0], 0, ch.center[2]], ch.rotY));
    group.add(place(rug(new THREE.MeshStandardMaterial({ map: rugTexture(), roughness: 1, normalMap: m.carpet.normalMap }),
      new THREE.MeshStandardMaterial({ color: '#c8c8c4', roughness: 1 }), 0.7, 2.0), [0.72, 0, 0.25], 0));
    group.add(place(suitcase(mats), [1.56, 0, 0.14], Math.PI / 2));
    group.add(place(dryingRack(mats.rack), [1.5, 0, -1.42], Math.PI));

    // lights: warm ceiling spots, daylight through the window, soft fill
    RectAreaLightUniformsLib.init();
    const lights = new THREE.Group(); lights.name = 'sov-1-lights';
    lights.add(new THREE.HemisphereLight('#e9e4dc', '#c9b49a', 0.55));
    const day = new THREE.RectAreaLight('#dfe8f2', 4, win.u1 - win.u0, win.v1 - win.v0);
    day.position.copy(wallPoint(w0, wc, (win.v0 + win.v1) / 2, -0.02));
    day.lookAt(day.position.clone().add(new THREE.Vector3(0, -0.3, 1)));
    lights.add(day);
    // narrow warm cones with a soft edge: the photos show distinct pools, not a flat wash
    for (const [i, { aim, intensity }] of SPOTS.entries()) {
      const s = new THREE.SpotLight('#ffc282', intensity, 9, 0.42, 0.55, 2);
      s.position.set(LAMP[0] + (i ? 0.05 : -0.05), H - 0.1, LAMP[2]);
      s.target.position.set(...aim);
      s.castShadow = true;
      s.shadow.mapSize.set(1024, 1024);
      s.shadow.bias = -0.0005;
      lights.add(s, s.target);
    }
    const bounce = new THREE.PointLight('#ffe2bd', 0.8, 6, 2);
    bounce.position.set(-0.13, 1.9, 0);
    lights.add(bounce);

    const photos: PhotoPose[] = scan.photos.map((p, i) => ({
      url: `/sov-1/photos/${String(i).padStart(4, '0')}.jpg`,
      position: p.position, forward: p.forward, up: p.up, fovY: p.fovY, aspect: p.aspect,
    }));
    const layout: RoomLayout = {
      note: 'Sov 1 · RoomPlan measurements, 2026-12-21. The 0.27 m wall fin at the wardrobe recess is wall 6.',
      polygon: PLAN,
      walls: scan.walls.map((w) => ({ a: w.a, b: w.b, u: w.u, length: w.length, openings: w.openings.map((o) => ({ kind: o.kind, u0: o.u0, u1: o.u1 })) })),
      objects: scan.objects.map((o) => ({ category: o.category, center: o.center, size: o.size, rotY: o.rotY })),
    };

    const blocked = (x: number, z: number) =>
      (x < 0.35 && z > -1.05 && z < 0.9) || (x > 1.2 && z < 0.3);
    let optimized: ReturnType<typeof batchStatic> | undefined;
    return {
      layout,
      group,
      lights,
      walls,
      ceiling: [ceiling],
      wallTop: H,
      exposure: 0.92,
      render: { ao: { radius: 0.3, intensity: 0.9 }, envBounces: 2 },
      optimize(opts) {
        optimized ??= batchStatic(group, [...walls.map((w) => w.group), ceiling], { mergeDynamic: !!opts?.static });
        return optimized;
      },
      walkable: (x, z) => [[0, 0], [0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]].every(([dx, dz]) => inside(x + dx, z + dz)) && !blocked(x, z),
      camera: { orbit: [3.6, 4.4, 4.6], target: [0, 0.8, 0], walk: [0.75, 1.6, 1.15], walkLook: [-0.6, 1.2, -1.4] },
      environment: { center: [0.3, 1.3, 0.2], intensity: 0.8 },
      async loadReference(onProgress) {
        const gltf = await new GLTFLoader().loadAsync('/sov-1/lidar.glb', (e) => onProgress?.(e.total ? e.loaded / e.total : 0));
        gltf.scene.name = 'sov-1-lidar';
        return gltf.scene;
      },
      referenceAvailable: true,
      referenceKind: 'scan',
      photos,
    };
  },
};
