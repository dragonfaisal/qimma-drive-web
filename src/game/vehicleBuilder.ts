import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PlateKind, VehicleCatalogEntry } from './vehicleCatalog';

export interface WheelMount {
  x: number;
  y: number;
  z: number;
  isFront: boolean;
  isLeft: boolean;
  radius: number;
}

export interface ProceduralVehicleData {
  bodyGeo: THREE.BufferGeometry;
  chromeGeo: THREE.BufferGeometry;
  glassGeo: THREE.BufferGeometry;
  interiorGeo: THREE.BufferGeometry;
  headlightGeo: THREE.BufferGeometry;
  brakeGeo: THREE.BufferGeometry;
  plateGeo: THREE.BufferGeometry;
  wheelGeo: THREE.BufferGeometry;
  wheelMounts: WheelMount[];
  totalVertices: number;
  partCount: number;
}

// ============================================================================
// SHARED YEMENI LICENSE PLATE ATLAS (إب — خصوصي / أجرة / نقل)
// ============================================================================
let sharedPlateAtlas: THREE.CanvasTexture | null = null;

export function getYemeniPlateAtlasTexture(): THREE.CanvasTexture {
  if (sharedPlateAtlas) return sharedPlateAtlas;
  const w = 512;
  const h = 384;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const rows: { bandColor: string; textColor: string; label: string; number: string }[] = [
    { bandColor: '#1e4f8a', textColor: '#ffffff', label: 'اليمن  إب • خصوصي', number: '41289' },
    { bandColor: '#e2a316', textColor: '#181a1f', label: 'اليمن  إب • أجرة', number: '78312' },
    { bandColor: '#b82a24', textColor: '#ffffff', label: 'اليمن  إب • نقل', number: '20541' },
  ];

  rows.forEach((row, idx) => {
    const y0 = idx * 128;
    ctx.fillStyle = '#f4f3ec';
    ctx.fillRect(0, y0, w, 128);
    ctx.fillStyle = row.bandColor;
    ctx.fillRect(8, y0 + 8, w - 16, 40);
    ctx.strokeStyle = '#1d242e';
    ctx.lineWidth = 6;
    ctx.strokeRect(5, y0 + 5, w - 10, 118);
    ctx.fillStyle = row.textColor;
    ctx.font = '800 24px Cairo, Tahoma, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(row.label, w / 2, y0 + 29);
    ctx.fillStyle = '#141921';
    ctx.font = '800 54px Cairo, Tahoma, Arial, sans-serif';
    ctx.fillText(row.number, w / 2, y0 + 86);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  sharedPlateAtlas = tex;
  return tex;
}

// ============================================================================
// GEOMETRY COLLECTOR HELPERS
// ============================================================================
const _tmpColor = new THREE.Color();
const _tmpMat4 = new THREE.Matrix4();
const _tmpQuat = new THREE.Quaternion();
const _tmpPos = new THREE.Vector3();
const _tmpScale = new THREE.Vector3();
const _tmpEuler = new THREE.Euler();

function bakeColored(
  src: THREE.BufferGeometry,
  hexColor: number,
  px = 0,
  py = 0,
  pz = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1
): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  _tmpPos.set(px, py, pz);
  _tmpEuler.set(rx, ry, rz, 'YXZ');
  _tmpQuat.setFromEuler(_tmpEuler);
  _tmpScale.set(sx, sy, sz);
  _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
  g.applyMatrix4(_tmpMat4);

  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position' && attr !== 'normal') g.deleteAttribute(attr);
  }
  if (!g.attributes.normal) g.computeVertexNormals();

  const safeHex = hexColor === 0x000000 ? 0x1e2228 : hexColor;
  _tmpColor.setHex(safeHex);
  const count = g.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = _tmpColor.r;
    arr[i * 3 + 1] = _tmpColor.g;
    arr[i * 3 + 2] = _tmpColor.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  src.dispose();
  return g;
}

function safeMerge(geos: THREE.BufferGeometry[], fallbackHex = 0x888888): THREE.BufferGeometry {
  if (geos.length === 0) {
    return bakeColored(new THREE.BoxGeometry(0.004, 0.004, 0.004), fallbackHex, 0, 0.6, 0);
  }
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) {
    return bakeColored(new THREE.BoxGeometry(0.004, 0.004, 0.004), fallbackHex, 0, 0.6, 0);
  }
  merged.computeBoundingBox();
  return merged;
}

/**
 * Extrudes a 2D vehicle side profile along X with smooth beveled edges, AND normalizes Z/Y bounds
 * strictly to the exact polygon min/max so bevel overhang NEVER hides grilles, lights, or windows!
 */
function createProfileExtrude(
  ptsZY: [number, number][],
  totalWidth: number,
  bevel: number,
  bevelSegments = 2
): THREE.BufferGeometry {
  let targetMinZ = Infinity;
  let targetMaxZ = -Infinity;
  let targetMinY = Infinity;
  let targetMaxY = -Infinity;
  for (const [z, y] of ptsZY) {
    if (z < targetMinZ) targetMinZ = z;
    if (z > targetMaxZ) targetMaxZ = z;
    if (y < targetMinY) targetMinY = y;
    if (y > targetMaxY) targetMaxY = y;
  }

  const b = Math.min(bevel, totalWidth * 0.18, (targetMaxY - targetMinY) * 0.22);
  const shape = new THREE.Shape();
  shape.moveTo(ptsZY[0][0], ptsZY[0][1]);
  for (let i = 1; i < ptsZY.length; i++) {
    shape.lineTo(ptsZY[i][0], ptsZY[i][1]);
  }
  shape.closePath();

  const innerDepth = Math.max(0.08, totalWidth - b * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerDepth,
    bevelEnabled: b > 0.005,
    bevelThickness: b,
    bevelSize: b * 0.65,
    bevelSegments,
    curveSegments: 5,
  });
  geo.translate(0, 0, -innerDepth / 2);
  geo.rotateY(-Math.PI / 2);

  // Normalize exact Z & Y bounds back to target polygon dimensions (eliminates bevel bloat!)
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const curLenZ = Math.max(0.01, bb.max.z - bb.min.z);
  const curLenY = Math.max(0.01, bb.max.y - bb.min.y);
  const targetLenZ = Math.max(0.01, targetMaxZ - targetMinZ);
  const targetLenY = Math.max(0.01, targetMaxY - targetMinY);
  const sz = targetLenZ / curLenZ;
  const sy = targetLenY / curLenY;
  const czOld = (bb.min.z + bb.max.z) * 0.5;
  const cyOld = (bb.min.y + bb.max.y) * 0.5;
  const czNew = (targetMinZ + targetMaxZ) * 0.5;
  const cyNew = (targetMinY + targetMaxY) * 0.5;
  geo.translate(0, -cyOld, -czOld);
  geo.scale(1, sy, sz);
  geo.translate(0, cyNew, czNew);
  geo.computeVertexNormals();
  return geo;
}

/** Rounded box helper (smooth beveled edges, never sharp raw cubes!) */
function rbox(w: number, h: number, l: number, r = 0.055, seg = 2): THREE.BufferGeometry {
  const safeR = Math.min(r, w * 0.42, h * 0.42, l * 0.42);
  return new RoundedBoxGeometry(w, h, l, seg, safeR);
}

/** Creates an angled structural cabin pillar connecting bottom (x1,y1,z1) to top (x2,y2,z2) */
function makePillarBetween(
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number,
  thickX: number,
  thickZ: number
): THREE.BufferGeometry {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dz = z2 - z1;
  const len = Math.max(0.05, Math.hypot(dx, dy, dz));
  const geo = rbox(thickX, len + 0.04, thickZ, Math.min(thickX, thickZ) * 0.28, 1);
  const dir = new THREE.Vector3(dx, dy, dz).normalize();
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const mat = new THREE.Matrix4().compose(
    new THREE.Vector3((x1 + x2) * 0.5, (y1 + y2) * 0.5, (z1 + z2) * 0.5),
    quat,
    new THREE.Vector3(1, 1, 1)
  );
  geo.applyMatrix4(mat);
  return geo;
}

// ============================================================================
// HIGH-DETAIL 3D 5-SPOKE WHEEL WITH GROOVED TIRE (CACHED BY SIZE & STYLE)
// ============================================================================
const wheelGeoCache = new Map<string, THREE.BufferGeometry>();

function buildDetailedWheelGeometry(radius: number, width: number, style: 'classic' | 'alloy' | 'heavy'): THREE.BufferGeometry {
  const key = `${radius.toFixed(3)}_${width.toFixed(3)}_${style}`;
  const cached = wheelGeoCache.get(key);
  if (cached) return cached;

  const parts: THREE.BufferGeometry[] = [];
  const hw = width * 0.5;
  const rimR = radius * (style === 'heavy' ? 0.58 : style === 'alloy' ? 0.64 : 0.59);

  const lathePts: THREE.Vector2[] = [
    new THREE.Vector2(rimR * 0.96, -hw * 0.88),
    new THREE.Vector2(radius * 0.92, -hw),
    new THREE.Vector2(radius * 0.99, -hw * 0.82),
    new THREE.Vector2(radius, -hw * 0.45),
    new THREE.Vector2(radius * 0.985, -hw * 0.34),
    new THREE.Vector2(radius, -hw * 0.22),
    new THREE.Vector2(radius, hw * 0.22),
    new THREE.Vector2(radius * 0.985, hw * 0.34),
    new THREE.Vector2(radius, hw * 0.45),
    new THREE.Vector2(radius * 0.99, hw * 0.82),
    new THREE.Vector2(radius * 0.92, hw),
    new THREE.Vector2(rimR * 0.96, hw * 0.88),
    new THREE.Vector2(rimR * 0.96, -hw * 0.88),
  ];
  const tireGeo = new THREE.LatheGeometry(lathePts, 14);
  tireGeo.rotateZ(Math.PI / 2);
  parts.push(bakeColored(tireGeo, 0x262a32));

  const rimColor = style === 'heavy' ? 0xc2c9d2 : style === 'alloy' ? 0xe0e7f0 : 0xcbd2db;
  const barrel = new THREE.CylinderGeometry(rimR, rimR, width * 0.82, 14, 1, true);
  barrel.rotateZ(Math.PI / 2);
  parts.push(bakeColored(barrel, rimColor));

  const disc = new THREE.CylinderGeometry(rimR * 0.72, rimR * 0.72, width * 0.16, 12);
  disc.rotateZ(Math.PI / 2);
  parts.push(bakeColored(disc, 0x6c737d));

  const hub = new THREE.CylinderGeometry(rimR * 0.28, rimR * 0.32, width * 0.84, 8);
  hub.rotateZ(Math.PI / 2);
  parts.push(bakeColored(hub, style === 'alloy' ? 0x454d58 : 0x9aa3ae));

  const spokeCount = style === 'heavy' ? 6 : 5;
  for (let i = 0; i < spokeCount; i++) {
    const ang = (i / spokeCount) * Math.PI * 2;
    const spLen = rimR * 0.84;
    const spW = rimR * (style === 'heavy' ? 0.22 : 0.17);
    const spoke = new THREE.BoxGeometry(width * 0.74, spLen, spW);
    const cy = Math.cos(ang) * (rimR * 0.48);
    const cz = Math.sin(ang) * (rimR * 0.48);
    parts.push(bakeColored(spoke, rimColor, 0, cy, cz, ang, 0, 0));
  }

  for (const side of [-1, 1]) {
    const lip = new THREE.TorusGeometry(rimR * 0.94, rimR * 0.075, 5, 14);
    lip.rotateY(Math.PI / 2);
    parts.push(bakeColored(lip, 0xe6ecf4, side * hw * 0.78, 0, 0));
  }

  const merged = safeMerge(parts, 0x262a32);
  wheelGeoCache.set(key, merged);
  return merged;
}

// ============================================================================
// PLATE QUAD BUILDER (UV-MAPPED TO YEMENI PLATE ATLAS)
// ============================================================================
function buildPlateMeshGeo(
  plateKind: PlateKind,
  frontZ: number,
  frontY: number,
  rearZ: number,
  rearY: number,
  plateW = 0.50,
  plateH = 0.145
): THREE.BufferGeometry {
  const rowIdx = plateKind === 'private' ? 0 : plateKind === 'taxi' ? 1 : 2;
  const vMax = 1 - rowIdx / 3;
  const vMin = 1 - (rowIdx + 1) / 3;

  const makeQuad = (z: number, y: number, faceForward: boolean): THREE.BufferGeometry => {
    const g = new THREE.PlaneGeometry(plateW, plateH);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      const origV = uv.getY(i);
      uv.setY(i, vMin + origV * (vMax - vMin));
    }
    if (faceForward) g.rotateY(Math.PI);
    g.translate(0, y, z);
    return g.index ? g.toNonIndexed() : g;
  };

  const frontQ = makeQuad(frontZ, frontY, true);
  const rearQ = makeQuad(rearZ, rearY, false);
  const merged = mergeGeometries([frontQ, rearQ], false)!;
  frontQ.dispose();
  rearQ.dispose();
  merged.computeBoundingBox();
  return merged;
}

// ============================================================================
// MAIN SCULPTED PROCEDURAL VEHICLE BUILDER (HOLLOW CABINS + EXACT FASCIA!)
// ============================================================================
const proceduralCache = new Map<string, ProceduralVehicleData>();

export function buildProceduralVehicleData(spec: VehicleCatalogEntry, paintOverride?: number | null): ProceduralVehicleData {
  const paint = paintOverride ?? spec.defaultPaint;
  const cacheKey = `${spec.id}_${paint}`;
  const cached = proceduralCache.get(cacheKey);
  if (cached) return cached;

  const bodyGeos: THREE.BufferGeometry[] = [];
  const chromeGeos: THREE.BufferGeometry[] = [];
  const glassGeos: THREE.BufferGeometry[] = [];
  const interiorGeos: THREE.BufferGeometry[] = [];
  const headGeos: THREE.BufferGeometry[] = [];
  const brakeGeos: THREE.BufferGeometry[] = [];
  let partCount = 0;

  const addBody = (geo: THREE.BufferGeometry, col = paint, px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0) => {
    bodyGeos.push(bakeColored(geo, col, px, py, pz, rx, ry, rz));
    partCount++;
  };
  const addChrome = (geo: THREE.BufferGeometry, col = 0xd6dde6, px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0) => {
    chromeGeos.push(bakeColored(geo, col, px, py, pz, rx, ry, rz));
    partCount++;
  };
  const addGlass = (geo: THREE.BufferGeometry, px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0) => {
    glassGeos.push(bakeColored(geo, 0x182a3c, px, py, pz, rx, ry, rz));
    partCount++;
  };
  const addInterior = (geo: THREE.BufferGeometry, col = 0x3a3e46, px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0) => {
    interiorGeos.push(bakeColored(geo, col, px, py, pz, rx, ry, rz));
    partCount++;
  };
  const addHead = (geo: THREE.BufferGeometry, col = 0xfff7df, px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0) => {
    headGeos.push(bakeColored(geo, col, px, py, pz, rx, ry, rz));
    partCount++;
  };
  const addBrake = (geo: THREE.BufferGeometry, col = 0xd82018, px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0) => {
    brakeGeos.push(bakeColored(geo, col, px, py, pz, rx, ry, rz));
    partCount++;
  };

  /**
   * Builds a REAL HOLLOW AUTOMOTIVE GREENHOUSE CABIN (roof cap + sloped A/B/C/D pillars +
   * correctly tilted front windshield & rear window + multi-pane side glass) so you ACTUALLY
   * see the 3D seats, dashboard & steering wheel through the tinted physical glass!
   */
  const buildHollowGreenhouse = (opts: {
    baseFrontZ: number;
    baseRearZ: number;
    roofFrontZ: number;
    roofRearZ: number;
    baseY: number;
    topY: number;
    baseW: number;
    roofW: number;
    roofColor: number;
    pillarColor: number;
    sidePanes: number;
    isSplitRearDoors?: boolean;
    solidRearSideWall?: boolean;
  }) => {
    const {
      baseFrontZ,
      baseRearZ,
      roofFrontZ,
      roofRearZ,
      baseY,
      topY,
      baseW,
      roofW,
      roofColor,
      pillarColor,
      sidePanes,
      isSplitRearDoors,
      solidRearSideWall,
    } = opts;
    const h = topY - baseY;
    const roofThick = 0.085;
    const roofLen = Math.max(0.45, roofRearZ - roofFrontZ);
    const roofCenterZ = (roofFrontZ + roofRearZ) * 0.5;

    // 1. Sleek Beveled Roof Cap
    addBody(rbox(roofW, roofThick, roofLen + 0.06, 0.035), roofColor, 0, topY - roofThick * 0.5, roofCenterZ);
    // Dark cabin headliner underside
    addInterior(new THREE.BoxGeometry(roofW - 0.08, 0.025, roofLen - 0.06), 0x2a2f38, 0, topY - roofThick - 0.005, roofCenterZ);

    // 2. Sculpted A-Pillars (Front) & Rear Pillars (C/D-Pillars)
    const halfBaseW = baseW * 0.5;
    const halfRoofW = roofW * 0.5;
    const pThick = 0.075;
    for (const side of [-1, 1]) {
      // Front A-pillar
      addBody(
        makePillarBetween(
          side * (halfBaseW - pThick * 0.5),
          baseY - 0.02,
          baseFrontZ + 0.03,
          side * (halfRoofW - pThick * 0.5),
          topY - roofThick * 0.4,
          roofFrontZ + 0.03,
          pThick,
          0.085
        ),
        pillarColor
      );
      // Rear corner pillar
      addBody(
        makePillarBetween(
          side * (halfBaseW - pThick * 0.5),
          baseY - 0.02,
          baseRearZ - 0.03,
          side * (halfRoofW - pThick * 0.5),
          topY - roofThick * 0.4,
          roofRearZ - 0.03,
          pThick,
          0.11
        ),
        pillarColor
      );

      // Intermediate B/C/D window pillars between side panes
      if (sidePanes > 1) {
        for (let i = 1; i < sidePanes; i++) {
          const t = i / sidePanes;
          const bz = THREE.MathUtils.lerp(baseFrontZ + 0.14, baseRearZ - 0.12, t);
          const rz = THREE.MathUtils.lerp(roofFrontZ + 0.08, roofRearZ - 0.08, t);
          addBody(
            makePillarBetween(
              side * (halfBaseW - pThick * 0.5),
              baseY - 0.02,
              bz,
              side * (halfRoofW - pThick * 0.5),
              topY - roofThick * 0.4,
              rz,
              pThick * 0.9,
              0.085
            ),
            pillarColor
          );
        }
      }

      // Ambulance optional solid medical flank panel on rear half
      if (solidRearSideWall) {
        const solidStartZ = THREE.MathUtils.lerp(roofFrontZ, roofRearZ, 0.34);
        const solidLen = Math.max(0.5, roofRearZ - solidStartZ - 0.08);
        addBody(
          rbox(0.08, h * 0.54, solidLen, 0.02),
          pillarColor,
          side * (halfBaseW - 0.045),
          baseY + h * 0.27,
          (solidStartZ + roofRearZ) * 0.5
        );
      }
    }

    // 3. CORRECTLY TILTED FRONT WINDSHIELD (+wsAngle tilts top BACKWARD toward +Z!)
    const dzFront = roofFrontZ - baseFrontZ;
    const dyFront = (topY - roofThick * 0.5) - baseY;
    const wsAngle = Math.atan2(dzFront, dyFront); // positive -> leans backward cleanly onto A-pillars!
    const wsLen = Math.hypot(dzFront, dyFront) * 0.94;
    const wsW = (baseW + roofW) * 0.5 - pThick * 1.9;
    addGlass(
      new THREE.BoxGeometry(wsW, wsLen, 0.025),
      0,
      baseY + dyFront * 0.5,
      (baseFrontZ + roofFrontZ) * 0.5 + 0.015,
      wsAngle,
      0,
      0
    );

    // 4. CORRECTLY TILTED REAR WINDOW (-rwAngle tilts top FORWARD toward -Z!)
    const dzRear = baseRearZ - roofRearZ;
    const dyRear = (topY - roofThick * 0.5) - baseY;
    const rwAngle = Math.atan2(dzRear, dyRear);
    const rwLen = Math.hypot(dzRear, dyRear) * 0.90;
    const rwW = (baseW + roofW) * 0.5 - pThick * 2.1;
    if (isSplitRearDoors) {
      for (const sx of [-1, 1]) {
        addGlass(
          new THREE.BoxGeometry(rwW * 0.44, rwLen * 0.85, 0.025),
          sx * (rwW * 0.26),
          baseY + dyRear * 0.52,
          (baseRearZ + roofRearZ) * 0.5 - 0.015,
          -rwAngle,
          0,
          0
        );
      }
      addBody(new THREE.BoxGeometry(0.08, dyRear, 0.07), pillarColor, 0, baseY + dyRear * 0.5, (baseRearZ + roofRearZ) * 0.5);
    } else {
      addGlass(
        new THREE.BoxGeometry(rwW, rwLen, 0.025),
        0,
        baseY + dyRear * 0.5,
        (baseRearZ + roofRearZ) * 0.5 - 0.015,
        -rwAngle,
        0,
        0
      );
    }

    // 5. SIDE WINDOWS (slightly angled inward to follow cabin tumblehome from baseW -> roofW!)
    const tumbleAngle = Math.atan2((baseW - roofW) * 0.5, dyFront);
    const sideGlassH = Math.hypot((baseW - roofW) * 0.5, dyFront) * 0.88;
    const sideMidX = (halfBaseW + halfRoofW) * 0.5 - 0.025;
    const sideMidY = baseY + dyFront * 0.5;
    const sideStartZ = (baseFrontZ + roofFrontZ) * 0.5 + 0.08;
    const sideEndZ = (baseRearZ + roofRearZ) * 0.5 - 0.08;
    const sideSpan = Math.max(0.42, sideEndZ - sideStartZ);

    for (const side of [-1, 1]) {
      const gh = solidRearSideWall ? sideGlassH * 0.46 : sideGlassH;
      const gy = solidRearSideWall ? sideMidY + sideGlassH * 0.22 : sideMidY;
      addGlass(
        new THREE.BoxGeometry(0.025, gh, sideSpan),
        side * sideMidX,
        gy,
        (sideStartZ + sideEndZ) * 0.5,
        0,
        0,
        side * tumbleAngle
      );
    }
  };

  const L = spec.length;
  const W = spec.width;
  const H = spec.height;
  const halfL = L * 0.5;
  const halfW = W * 0.5;
  const gc = spec.groundClearance;
  const beltY = gc + (H - gc) * (1 - spec.cabHeightRatio);
  const roofY = H;
  const bevel = Math.max(0.032, spec.noseRoundness * 0.72);
  const secondaryCol = spec.secondaryPaint ?? paint;
  const darkTrim = 0x2d323a;
  const seatCol = spec.era === 'قديم' ? 0x6e5844 : 0x3b424d;
  const dashCol = 0x2a2f38;

  // =========================================================================
  // 1. WHEEL MOUNTS + RECESSED DARK WHEEL-WELL CAVITIES & FENDER FLARES
  // =========================================================================
  const wheelMounts: WheelMount[] = [];
  const wheelTrackX = halfW - spec.wheelWidth * 0.34;
  if (spec.wheelCount === 6) {
    const rearAxle1 = spec.rearAxleZ - spec.wheelRadius * 1.15;
    const rearAxle2 = spec.rearAxleZ + spec.wheelRadius * 1.15;
    for (const side of [-1, 1]) {
      wheelMounts.push({ x: side * wheelTrackX, y: spec.wheelRadius, z: spec.frontAxleZ, isFront: true, isLeft: side < 0, radius: spec.wheelRadius });
      wheelMounts.push({ x: side * wheelTrackX, y: spec.wheelRadius, z: rearAxle1, isFront: false, isLeft: side < 0, radius: spec.wheelRadius });
      wheelMounts.push({ x: side * wheelTrackX, y: spec.wheelRadius, z: rearAxle2, isFront: false, isLeft: side < 0, radius: spec.wheelRadius });
    }
  } else {
    for (const side of [-1, 1]) {
      wheelMounts.push({ x: side * wheelTrackX, y: spec.wheelRadius, z: spec.frontAxleZ, isFront: true, isLeft: side < 0, radius: spec.wheelRadius });
      wheelMounts.push({ x: side * wheelTrackX, y: spec.wheelRadius, z: spec.rearAxleZ, isFront: false, isLeft: side < 0, radius: spec.wheelRadius });
    }
  }

  for (const wm of wheelMounts) {
    const archR = wm.radius + 0.068;
    const sideSign = wm.isLeft ? -1 : 1;
    // Crisp dark recessed semicircular wheel-well backing flush on body flank (eliminates body clipping on steered wheels!)
    const wellDisc = new THREE.CylinderGeometry(archR * 0.96, archR * 0.96, 0.05, 14, 1, false, 0, Math.PI);
    wellDisc.rotateZ(Math.PI / 2);
    wellDisc.rotateX(Math.PI / 2);
    addInterior(wellDisc, 0x1e2228, sideSign * (halfW - 0.015), wm.y + 0.03, wm.z);

    // Sculpted Fender Arch Flare around wheel well
    const flareR = archR + (spec.hasFenderFlares ? 0.028 : 0.010);
    const flareTube = spec.hasFenderFlares ? 0.048 : 0.024;
    const flare = new THREE.TorusGeometry(flareR, flareTube, 5, 12, Math.PI);
    flare.rotateY(Math.PI / 2);
    const flareCol = spec.hasFenderFlares ? (spec.id === 'shas_new' ? paint : darkTrim) : paint;
    addBody(flare, flareCol, sideSign * (halfW + (spec.hasFenderFlares ? 0.020 : 0.004)), wm.y + 0.03, wm.z);
  }

  // =========================================================================
  // 2. ARCHETYPE-SPECIFIC SCULPTED LOWER HULL + HOLLOW CABIN + EXTRAS
  // =========================================================================
  let plateFrontY = gc + 0.16;
  let plateRearY = gc + 0.24;
  let headlightY = beltY - 0.16;
  let tailY = beltY - 0.16;
  let cabFrontZ = -halfL + L * spec.hoodLenRatio;
  let cabRearZ = halfL - 0.20;
  let cabinRoofY = roofY;
  let cabinBeltY = beltY;

  const isPickup = spec.archetype === 'pickup_single' || spec.archetype === 'pickup_double';
  const isTruck = spec.archetype === 'truck_cargo' || spec.archetype === 'truck_tanker' || spec.archetype === 'truck_dump';
  const isVanOrBus =
    spec.archetype === 'dabab' ||
    spec.archetype === 'van_flat' ||
    spec.archetype === 'van_nose' ||
    spec.archetype === 'bus_coaster' ||
    spec.archetype === 'ambulance';
  const isSedanOrPolice = spec.archetype === 'sedan' || spec.archetype === 'police_sedan';

  if (isPickup) {
    const hoodEndZ = -halfL + L * spec.hoodLenRatio;
    const isDouble = spec.archetype === 'pickup_double';
    const cabLen = isDouble ? L * 0.36 : L * 0.22;
    cabFrontZ = hoodEndZ;
    cabRearZ = hoodEndZ + cabLen;
    const wsTopZ = hoodEndZ + (roofY - beltY) * spec.windshieldSlope * 1.4;
    const hoodFrontY = beltY - spec.noseRoundness * 0.95;

    // Lower Sculpted Front Hull (Hood + Cab Lower Doors up to beltY!)
    const lowerProfile: [number, number][] = [
      [-halfL + 0.08, gc],
      [cabRearZ, gc],
      [cabRearZ, beltY],
      [hoodEndZ, beltY],
      [-halfL + 0.14, hoodFrontY],
      [-halfL, hoodFrontY - 0.10],
      [-halfL, gc + 0.12],
    ];
    addBody(createProfileExtrude(lowerProfile, W * 0.98, bevel, 2), paint);

    // Sculpted Pickup Hood: signature center power bulge, twin side creases & Shas hood scoop / chrome ornament!
    const hoodLen = hoodEndZ - (-halfL + 0.14);
    const hoodMidY = (beltY + hoodFrontY) * 0.5;
    const hoodMidZ = -halfL + 0.14 + hoodLen * 0.5;
    addBody(
      rbox(W * 0.52, 0.068, Math.max(0.4, hoodLen * 0.84), 0.03),
      paint,
      0,
      hoodMidY + 0.015,
      hoodMidZ
    );
    // Subtle raised side fender crease ribs visible from hood camera!
    for (const sx of [-1, 1]) {
      addBody(
        rbox(0.08, 0.032, Math.max(0.35, hoodLen * 0.78), 0.015),
        paint,
        sx * (W * 0.38),
        hoodMidY + 0.01,
        hoodMidZ
      );
    }
    // Modern Shas / Hilux turbo hood intake scoop
    if (spec.id === 'shas_new' || spec.id === 'shas_double' || spec.id === 'hilux_new') {
      addBody(rbox(0.48, 0.065, 0.42, 0.025), paint, 0, hoodMidY + 0.055, hoodMidZ - 0.10);
      addInterior(new THREE.BoxGeometry(0.40, 0.042, 0.06), 0x1a1e24, 0, hoodMidY + 0.052, hoodMidZ - 0.30);
    }
    // Classic Toyota chrome standing hood ornament on old Shas / Abu Shanab
    if (spec.id === 'shas_old' || spec.id === 'shas_2000') {
      addChrome(new THREE.CylinderGeometry(0.014, 0.024, 0.065, 8), 0xe6edf6, 0, hoodFrontY + 0.03, -halfL + 0.16);
      addChrome(new THREE.TorusGeometry(0.032, 0.008, 6, 12), 0xe6edf6, 0, hoodFrontY + 0.075, -halfL + 0.16);
    } else {
      addChrome(rbox(0.24, 0.022, 0.07, 0.008), 0xdce4ee, 0, hoodFrontY + 0.012, -halfL + 0.15);
    }

    // REAL HOLLOW GREENHOUSE CABIN (clear view of seats, steering wheel & rear window!)
    buildHollowGreenhouse({
      baseFrontZ: hoodEndZ,
      baseRearZ: cabRearZ,
      roofFrontZ: wsTopZ,
      roofRearZ: cabRearZ - 0.06,
      baseY: beltY,
      topY: roofY,
      baseW: W * 0.94,
      roofW: W * 0.82,
      roofColor: paint,
      pillarColor: paint,
      sidePanes: isDouble ? 2 : 1,
    });

    // REAL HOLLOW RECESSED PICKUP BED!
    const bedStartZ = cabRearZ + 0.04;
    const bedLen = halfL - bedStartZ;
    const bedWallH = beltY - gc;
    const bedFloorY = gc + 0.24;
    const wallT = 0.13;

    addBody(rbox(W * 0.98, 0.24, bedLen, 0.04), paint, 0, gc + 0.12, bedStartZ + bedLen * 0.5);
    addInterior(new THREE.BoxGeometry(W * 0.84, 0.06, bedLen - 0.16), 0x262a30, 0, bedFloorY + 0.02, bedStartZ + bedLen * 0.5);
    for (const side of [-1, 1]) {
      addBody(
        rbox(wallT, bedWallH - 0.12, bedLen, 0.04),
        paint,
        side * (halfW - wallT * 0.52),
        gc + 0.12 + (bedWallH - 0.12) * 0.5,
        bedStartZ + bedLen * 0.5
      );
      addInterior(
        new THREE.BoxGeometry(wallT * 0.88, 0.035, bedLen - 0.06),
        darkTrim,
        side * (halfW - wallT * 0.52),
        beltY + 0.01,
        bedStartZ + bedLen * 0.5
      );
    }
    addBody(rbox(W * 0.94, bedWallH - 0.14, 0.10, 0.03), paint, 0, gc + 0.12 + (bedWallH - 0.14) * 0.5, bedStartZ + 0.05);
    addBody(rbox(W * 0.96, bedWallH - 0.12, 0.11, 0.035), paint, 0, gc + 0.12 + (bedWallH - 0.12) * 0.5, halfL - 0.055);
    addChrome(new THREE.BoxGeometry(0.26, 0.055, 0.04), 0x353b44, 0, beltY - 0.14, halfL + 0.015);
    addBody(new THREE.BoxGeometry(W * 0.72, 0.04, 0.02), secondaryCol, 0, beltY - 0.25, halfL + 0.01);

    if (spec.hasRollbar) {
      const rbCol = spec.id === 'shas_old' ? 0x323842 : 0xd4dce6;
      const rbH = roofY - beltY + 0.04;
      const rbZ = bedStartZ + 0.14;
      for (const side of [-1, 1]) {
        addChrome(new THREE.CylinderGeometry(0.036, 0.036, rbH, 8), rbCol, side * (halfW - 0.14), beltY + rbH * 0.5, rbZ);
        const brace = new THREE.CylinderGeometry(0.03, 0.03, rbH * 1.15, 8);
        addChrome(brace, rbCol, side * (halfW - 0.14), beltY + rbH * 0.44, rbZ + 0.36, 0.62, 0, 0);
      }
      const topBar = new THREE.CylinderGeometry(0.038, 0.038, W - 0.28, 8);
      topBar.rotateZ(Math.PI / 2);
      addChrome(topBar, rbCol, 0, roofY + 0.02, rbZ);
      for (const dy of [-0.14, -0.28]) {
        const bar = new THREE.CylinderGeometry(0.018, 0.018, W - 0.34, 6);
        bar.rotateZ(Math.PI / 2);
        addChrome(bar, rbCol, 0, roofY + dy, rbZ);
      }
    }

    if (spec.hasBedSpareWheel) {
      const spR = spec.wheelRadius * 0.92;
      const spTire = new THREE.TorusGeometry(spR * 0.74, spR * 0.28, 7, 14);
      spTire.rotateX(Math.PI * 0.38);
      addInterior(spTire, 0x262a32, 0, bedFloorY + spR * 0.55, bedStartZ + spR * 0.95);
      const spRim = new THREE.CylinderGeometry(spR * 0.48, spR * 0.48, 0.14, 12);
      spRim.rotateX(Math.PI * 0.88);
      addChrome(spRim, 0xc8d0da, 0, bedFloorY + spR * 0.55, bedStartZ + spR * 0.95);
    }

    if (spec.hasBedRailings) {
      for (const side of [-1, 1]) {
        const rail = new THREE.CylinderGeometry(0.022, 0.022, bedLen - 0.22, 8);
        rail.rotateX(Math.PI / 2);
        addChrome(rail, 0xcfd6e0, side * (halfW - 0.08), beltY + 0.14, bedStartZ + bedLen * 0.5);
        for (const pz of [bedStartZ + 0.18, halfL - 0.18]) {
          addChrome(new THREE.CylinderGeometry(0.02, 0.02, 0.14, 6), 0xcfd6e0, side * (halfW - 0.08), beltY + 0.07, pz);
        }
      }
    }

    plateFrontY = gc + 0.13;
    plateRearY = gc + 0.14;
    headlightY = hoodFrontY - 0.18;
    tailY = gc + (beltY - gc) * 0.56;
  } else if (spec.archetype === 'suv_boxy' || spec.archetype === 'suv_modern') {
    const hoodEndZ = -halfL + L * spec.hoodLenRatio;
    cabFrontZ = hoodEndZ;
    cabRearZ = halfL - 0.06;
    const wsTopZ = hoodEndZ + (roofY - beltY) * spec.windshieldSlope * 1.45;
    const rearTopZ = halfL - (roofY - beltY) * spec.rearSlope * 1.25;
    const hoodFrontY = beltY - spec.noseRoundness * 1.05;

    const lowerProfile: [number, number][] = [
      [-halfL + 0.10, gc],
      [halfL - 0.10, gc],
      [halfL, gc + 0.16],
      [halfL, beltY],
      [hoodEndZ, beltY],
      [-halfL + 0.15, hoodFrontY],
      [-halfL, hoodFrontY - 0.12],
      [-halfL, gc + 0.14],
    ];
    addBody(createProfileExtrude(lowerProfile, W * 0.98, bevel, 2), paint);

    // Sculpted SUV Hood: Land Cruiser signature twin side power ribs (with concave center channel!)
    const suvHoodLen = hoodEndZ - (-halfL + 0.15);
    const suvHoodMidY = (beltY + hoodFrontY) * 0.5;
    const suvHoodMidZ = -halfL + 0.15 + suvHoodLen * 0.5;
    if (spec.id === 'lc_300_new' || spec.id === 'lc_80_old' || spec.id === 'lc70_short') {
      for (const sx of [-1, 1]) {
        addBody(
          rbox(W * 0.25, 0.062, Math.max(0.4, suvHoodLen * 0.82), 0.025),
          paint,
          sx * (W * 0.28),
          suvHoodMidY + 0.018,
          suvHoodMidZ
        );
      }
      if (spec.id === 'lc_80_old' || spec.id === 'lc70_short') {
        addChrome(new THREE.TorusGeometry(0.032, 0.008, 6, 12), 0xe6edf6, 0, hoodFrontY + 0.065, -halfL + 0.16);
      }
    } else {
      addBody(
        rbox(W * 0.56, 0.052, Math.max(0.4, suvHoodLen * 0.80), 0.024),
        paint,
        0,
        suvHoodMidY + 0.014,
        suvHoodMidZ
      );
    }
    addChrome(rbox(0.28, 0.020, 0.06, 0.008), 0xdce4ee, 0, hoodFrontY + 0.01, -halfL + 0.16);

    if (spec.secondaryPaint) {
      addBody(rbox(W * 0.995, (beltY - gc) * 0.40, L * 0.88, 0.04), secondaryCol, 0, gc + (beltY - gc) * 0.20, 0);
    }

    buildHollowGreenhouse({
      baseFrontZ: hoodEndZ,
      baseRearZ: halfL - 0.04,
      roofFrontZ: wsTopZ,
      roofRearZ: rearTopZ,
      baseY: beltY,
      topY: roofY,
      baseW: W * 0.94,
      roofW: W * 0.80,
      roofColor: paint,
      pillarColor: paint,
      sidePanes: spec.windowPanes,
    });

    if (spec.hasRearSpareWheel) {
      const spR = spec.wheelRadius * 0.88;
      const spX = spec.id === 'lc70_short' ? 0.24 : 0.0;
      const tire = new THREE.CylinderGeometry(spR, spR, 0.22, 14);
      tire.rotateX(Math.PI / 2);
      addInterior(tire, 0x262a32, spX, beltY - 0.08, halfL + 0.13);
      const cover = new THREE.CylinderGeometry(spR * 0.68, spR * 0.68, 0.24, 14);
      cover.rotateX(Math.PI / 2);
      addBody(cover, secondaryCol, spX, beltY - 0.08, halfL + 0.135);
    }

    plateFrontY = gc + 0.13;
    plateRearY = gc + 0.24;
    headlightY = hoodFrontY - 0.18;
    tailY = beltY - 0.18;
  } else if (isVanOrBus) {
    const hoodEndZ = -halfL + L * spec.hoodLenRatio;
    cabFrontZ = hoodEndZ;
    cabRearZ = halfL - 0.05;
    const wsBaseZ = spec.archetype === 'van_nose' ? hoodEndZ : -halfL + 0.04;
    const wsTopZ = wsBaseZ + (roofY - beltY) * spec.windshieldSlope * 1.35;
    const rearTopZ = halfL - (roofY - beltY) * spec.rearSlope * 1.05;
    const noseMidY = spec.archetype === 'van_nose' ? beltY - 0.16 : beltY - 0.04;

    const lowerProfile: [number, number][] =
      spec.archetype === 'van_nose'
        ? [
            [-halfL + 0.08, gc],
            [halfL - 0.08, gc],
            [halfL, gc + 0.14],
            [halfL, beltY],
            [hoodEndZ, beltY],
            [-halfL + 0.12, noseMidY],
            [-halfL, noseMidY - 0.14],
            [-halfL, gc + 0.14],
          ]
        : [
            [-halfL + 0.06, gc],
            [halfL - 0.06, gc],
            [halfL, gc + 0.14],
            [halfL, beltY],
            [-halfL + 0.04, beltY],
            [-halfL, beltY - 0.12],
            [-halfL, gc + 0.12],
          ];
    addBody(createProfileExtrude(lowerProfile, W * 0.98, bevel, 2), paint);

    buildHollowGreenhouse({
      baseFrontZ: wsBaseZ,
      baseRearZ: halfL - 0.03,
      roofFrontZ: wsTopZ,
      roofRearZ: rearTopZ,
      baseY: beltY,
      topY: roofY,
      baseW: W * 0.95,
      roofW: W * (spec.archetype === 'bus_coaster' ? 0.88 : 0.85),
      roofColor: paint,
      pillarColor: paint,
      sidePanes: spec.windowPanes,
      isSplitRearDoors: spec.archetype === 'ambulance',
      solidRearSideWall: spec.archetype === 'ambulance',
    });

    if (spec.archetype === 'ambulance') {
      addBody(rbox(W * 0.84, 0.18, L * 0.72, 0.07), 0xf6f8fa, 0, roofY + 0.06, 0.28);
    }

    if (spec.hasSlidingDoorRail) {
      for (const side of [-1, 1]) {
        addInterior(new THREE.BoxGeometry(0.03, 0.04, L * 0.36), darkTrim, side * (halfW + 0.008), beltY - 0.06, L * 0.18);
      }
    }

    if (spec.hasAcPod) {
      addBody(rbox(W * 0.58, 0.22, L * 0.34, 0.07), 0xedece6, 0, roofY + 0.09, 0.25);
      addChrome(new THREE.BoxGeometry(W * 0.48, 0.055, L * 0.28), 0x565e68, 0, roofY + 0.19, 0.25);
    }

    if (spec.hasRedCrescent) {
      const addCrescent = (x: number, y: number, z: number, ry: number, scale = 1.0) => {
        const arc = new THREE.TorusGeometry(0.22 * scale, 0.052 * scale, 6, 14, Math.PI * 1.45);
        arc.rotateZ(0.6);
        addBody(arc, 0xd61e1e, x, y, z, 0, ry, 0);
      };
      addCrescent(halfW + 0.02, beltY - 0.16, 0.65, Math.PI / 2, 1.15);
      addCrescent(-halfW - 0.02, beltY - 0.16, 0.65, -Math.PI / 2, 1.15);
      addCrescent(0, beltY - 0.12, -halfL - 0.025, Math.PI, 0.72);
      addCrescent(0, beltY - 0.26, halfL + 0.025, 0, 0.72);
    }

    plateFrontY = gc + 0.14;
    plateRearY = gc + 0.24;
    headlightY = gc + (beltY - gc) * 0.54;
    tailY = gc + (beltY - gc) * 0.56;
  } else if (isSedanOrPolice || spec.archetype === 'hatchback') {
    const hoodEndZ = -halfL + L * spec.hoodLenRatio;
    const isHatch = spec.archetype === 'hatchback';
    const trunkLen = isHatch ? L * 0.06 : L * 0.20;
    const wsTopZ = hoodEndZ + (roofY - beltY) * spec.windshieldSlope * 1.6;
    const rearGlassBaseZ = halfL - trunkLen;
    const rearTopZ = rearGlassBaseZ - (roofY - beltY) * spec.rearSlope * 1.4;
    cabFrontZ = hoodEndZ;
    cabRearZ = rearGlassBaseZ;

    const hoodFrontY = beltY - spec.noseRoundness * 1.2;
    const trunkY = beltY - 0.02;

    const lowerProfile: [number, number][] = [
      [-halfL + 0.10, gc],
      [halfL - 0.10, gc],
      [halfL, gc + 0.16],
      [halfL, trunkY - 0.05],
      [halfL - 0.08, trunkY],
      [rearGlassBaseZ, beltY],
      [hoodEndZ, beltY],
      [-halfL + 0.14, hoodFrontY],
      [-halfL, hoodFrontY - 0.12],
      [-halfL, gc + 0.14],
    ];
    addBody(createProfileExtrude(lowerProfile, W * 0.98, bevel, 2), paint);

    // Sculpted Aerodynamic Sedan/Taxi Hood: curved power dome + twin V-creases + chrome lip!
    const sedHoodLen = hoodEndZ - (-halfL + 0.14);
    const sedHoodMidY = (beltY + hoodFrontY) * 0.5;
    const sedHoodMidZ = -halfL + 0.14 + sedHoodLen * 0.5;
    addBody(
      rbox(W * 0.48, 0.046, Math.max(0.35, sedHoodLen * 0.80), 0.022),
      paint,
      0,
      sedHoodMidY + 0.012,
      sedHoodMidZ
    );
    for (const sx of [-1, 1]) {
      addBody(
        rbox(0.065, 0.026, Math.max(0.30, sedHoodLen * 0.72), 0.012),
        paint,
        sx * (W * 0.34),
        sedHoodMidY + 0.006,
        sedHoodMidZ,
        0,
        sx * 0.06,
        0
      );
    }
    addChrome(rbox(0.26, 0.018, 0.055, 0.006), 0xdce4ee, 0, hoodFrontY + 0.008, -halfL + 0.15);

    const taxiRoofCol = spec.secondaryPaint && spec.hasTaxiSign ? secondaryCol : paint;
    if (spec.secondaryPaint && spec.hasTaxiSign) {
      addBody(rbox(W * 0.995, (beltY - gc) * 0.42, L * 0.44, 0.03), secondaryCol, 0, gc + (beltY - gc) * 0.54, 0.04);
    }

    buildHollowGreenhouse({
      baseFrontZ: hoodEndZ,
      baseRearZ: rearGlassBaseZ,
      roofFrontZ: wsTopZ,
      roofRearZ: rearTopZ,
      baseY: beltY,
      topY: roofY,
      baseW: W * 0.93,
      roofW: W * 0.78,
      roofColor: taxiRoofCol,
      pillarColor: taxiRoofCol,
      sidePanes: 2,
    });

    if (spec.hasTaxiSign) {
      addInterior(rbox(0.44, 0.04, 0.18, 0.015), darkTrim, 0, roofY + 0.02, -0.05);
      addHead(rbox(0.38, 0.12, 0.14, 0.03), 0xffe44a, 0, roofY + 0.09, -0.05);
    }

    if (spec.hasPushbar) {
      for (const sx of [-0.40, 0.40]) {
        addChrome(rbox(0.06, 0.44, 0.12, 0.02), 0x262b33, sx, gc + 0.28, -halfL - 0.09);
      }
      for (const py of [gc + 0.20, gc + 0.39]) {
        addChrome(rbox(0.92, 0.055, 0.06, 0.02), 0x262b33, 0, py, -halfL - 0.13);
      }
    }

    plateFrontY = gc + 0.13;
    plateRearY = gc + 0.32;
    headlightY = hoodFrontY - 0.14;
    tailY = trunkY - 0.14;
  } else if (isTruck) {
    const hasNose = Boolean(spec.hasTruckNose);
    const noseLen = hasNose ? L * spec.hoodLenRatio : 0.0;
    const cabLen = hasNose ? 1.50 : 1.72;
    const cabStartZ = -halfL;
    cabFrontZ = cabStartZ + noseLen;
    cabRearZ = cabStartZ + noseLen + cabLen;
    const cabRoofY = spec.archetype === 'truck_cargo' ? H : H - 0.14;
    const cabBeltY = gc + (cabRoofY - gc) * 0.50;
    const cabW = W * (hasNose ? 0.90 : 0.95);
    cabinRoofY = cabRoofY;
    cabinBeltY = cabBeltY;

    const chassisY = gc + 0.22;
    for (const sx of [-0.44, 0.44]) {
      addInterior(new THREE.BoxGeometry(0.14, 0.22, L * 0.94), 0x2a3038, sx, chassisY, 0.04);
    }
    const fuelCyl = new THREE.CylinderGeometry(0.22, 0.22, 0.95, 12);
    fuelCyl.rotateX(Math.PI / 2);
    addChrome(fuelCyl, 0x7b8590, -halfW + 0.28, chassisY, cabRearZ + 0.72);

    // Lower Truck Cab Hull (up to cabBeltY)
    const cabLowerPts: [number, number][] = hasNose
      ? [
          [cabStartZ + 0.08, gc + 0.14],
          [cabRearZ, gc + 0.14],
          [cabRearZ, cabBeltY],
          [cabFrontZ, cabBeltY],
          [cabStartZ + 0.10, cabBeltY - 0.08],
          [cabStartZ, cabBeltY - 0.20],
          [cabStartZ, gc + 0.22],
        ]
      : [
          [cabStartZ + 0.06, gc + 0.14],
          [cabRearZ, gc + 0.14],
          [cabRearZ, cabBeltY],
          [cabStartZ + 0.04, cabBeltY],
          [cabStartZ, cabBeltY - 0.14],
          [cabStartZ, gc + 0.20],
        ];
    addBody(createProfileExtrude(cabLowerPts, cabW, bevel, 2), paint);

    if (hasNose) {
      const trkHoodLen = Math.max(0.5, cabFrontZ - (cabStartZ + 0.12));
      const trkHoodMidZ = cabStartZ + 0.12 + trkHoodLen * 0.5;
      addBody(rbox(cabW * 0.56, 0.08, trkHoodLen * 0.86, 0.03), paint, 0, cabBeltY - 0.01, trkHoodMidZ);
      addChrome(new THREE.CylinderGeometry(0.016, 0.026, 0.075, 8), 0xeaf0f8, 0, cabBeltY - 0.05, cabStartZ + 0.14);
      addChrome(new THREE.TorusGeometry(0.052, 0.010, 6, 14), 0xeaf0f8, 0, cabBeltY + 0.015, cabStartZ + 0.14);
    }

    // Hollow Truck Cab Greenhouse!
    const wsBaseZ = hasNose ? cabFrontZ : cabStartZ + 0.04;
    const wsTopZ = wsBaseZ + 0.18;
    buildHollowGreenhouse({
      baseFrontZ: wsBaseZ,
      baseRearZ: cabRearZ - 0.03,
      roofFrontZ: wsTopZ,
      roofRearZ: cabRearZ - 0.08,
      baseY: cabBeltY,
      topY: cabRoofY,
      baseW: cabW * 0.96,
      roofW: cabW * 0.88,
      roofColor: paint,
      pillarColor: paint,
      sidePanes: 1,
    });

    const rearStartZ = cabRearZ + 0.16;
    const rearEndZ = halfL - 0.08;
    const rearLen = rearEndZ - rearStartZ;
    const rearCenterZ = (rearStartZ + rearEndZ) * 0.5;
    const deckY = chassisY + 0.18;

    if (spec.archetype === 'truck_tanker') {
      const tankR = Math.min(W * 0.45, (H - deckY - 0.24) * 0.52);
      const tankCenterY = deckY + 0.18 + tankR * 0.86;
      const domeLen = tankR * 0.34;
      const cylLen = Math.max(1.2, rearLen - domeLen * 2);

      const tPts: THREE.Vector2[] = [];
      const halfCyl = cylLen * 0.5;
      for (let i = 0; i <= 5; i++) {
        const a = (i / 5) * (Math.PI / 2);
        tPts.push(new THREE.Vector2(Math.sin(a) * tankR, -halfCyl - Math.cos(a) * domeLen));
      }
      for (let i = 0; i <= 5; i++) {
        const a = (i / 5) * (Math.PI / 2);
        tPts.push(new THREE.Vector2(Math.cos(a) * tankR, halfCyl + Math.sin(a) * domeLen));
      }
      const tankGeo = new THREE.LatheGeometry(tPts, 18);
      tankGeo.rotateX(Math.PI / 2);
      tankGeo.scale(1.06, 0.86, 1.0);
      addBody(tankGeo, secondaryCol, 0, tankCenterY, rearCenterZ);

      if (spec.stripeColor) {
        addBody(new THREE.BoxGeometry(tankR * 2.13, 0.22, cylLen * 0.92), spec.stripeColor, 0, tankCenterY, rearCenterZ);
      }

      const strapPositions = [rearCenterZ - cylLen * 0.35, rearCenterZ, rearCenterZ + cylLen * 0.35];
      for (const sz of strapPositions) {
        addInterior(rbox(W * 0.72, 0.32, 0.14, 0.02), darkTrim, 0, deckY + 0.14, sz);
        const strap = new THREE.TorusGeometry(tankR * 1.005, 0.028, 6, 20);
        strap.scale(1.06, 0.86, 1.0);
        addChrome(strap, 0x9aa4b0, 0, tankCenterY, sz);
      }

      const tankTopY = tankCenterY + tankR * 0.86;
      addChrome(rbox(0.54, 0.05, cylLen * 0.82, 0.015), 0x7e8894, 0, tankTopY + 0.03, rearCenterZ);
      addChrome(new THREE.CylinderGeometry(0.26, 0.28, 0.16, 14), 0xcfd6e0, 0, tankTopY + 0.10, rearCenterZ - 0.15);
      addBody(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 14), paint, 0, tankTopY + 0.19, rearCenterZ - 0.15);
      if (spec.id === 'water_tanker_big') {
        addChrome(new THREE.CylinderGeometry(0.24, 0.26, 0.15, 14), 0xcfd6e0, 0, tankTopY + 0.10, rearCenterZ + 0.95);
      }

      const ladderZ = rearEndZ + 0.05;
      const ladderBotY = deckY - 0.06;
      const ladderTopY = tankTopY + 0.08;
      const ladderH = ladderTopY - ladderBotY;
      for (const lx of [-0.20, 0.20]) {
        addChrome(new THREE.CylinderGeometry(0.022, 0.022, ladderH, 6), 0xb8c2ce, lx, (ladderBotY + ladderTopY) * 0.5, ladderZ);
      }
      for (let r = 0; r < 6; r++) {
        const ry = ladderBotY + 0.18 + (r / 5) * (ladderH - 0.30);
        const rung = new THREE.CylinderGeometry(0.016, 0.016, 0.42, 6);
        rung.rotateZ(Math.PI / 2);
        addChrome(rung, 0xc8d0da, 0, ry, ladderZ);
      }

      const pipe = new THREE.CylinderGeometry(0.06, 0.06, 0.90, 10);
      pipe.rotateZ(Math.PI / 2);
      addChrome(pipe, 0x9aa4b0, 0, deckY + 0.10, rearEndZ + 0.02);
      const tap = new THREE.CylinderGeometry(0.045, 0.045, 0.24, 8);
      tap.rotateX(Math.PI / 2);
      addChrome(tap, 0xd0d8e0, 0.48, deckY + 0.10, rearEndZ + 0.10);
      const wheel = new THREE.TorusGeometry(0.09, 0.022, 6, 12);
      addBody(wheel, 0xc82824, 0.48, deckY + 0.22, rearEndZ + 0.12);
      const hoseTube = new THREE.CylinderGeometry(0.08, 0.08, cylLen * 0.88, 10);
      hoseTube.rotateX(Math.PI / 2);
      addChrome(hoseTube, 0x5c6672, halfW - 0.14, deckY + 0.18, rearCenterZ);
    } else if (spec.archetype === 'truck_cargo') {
      const bedH = 0.86;
      addBody(rbox(W * 0.98, 0.14, rearLen, 0.03), secondaryCol, 0, deckY + 0.07, rearCenterZ);
      for (const side of [-1, 1]) {
        addBody(rbox(0.09, bedH * 0.48, rearLen, 0.02), secondaryCol, side * (halfW - 0.05), deckY + 0.14 + bedH * 0.24, rearCenterZ);
        for (const frac of [0.68, 0.90]) {
          addBody(rbox(0.07, 0.11, rearLen, 0.015), secondaryCol, side * (halfW - 0.05), deckY + 0.14 + bedH * frac, rearCenterZ);
        }
        for (let k = 0; k < 5; k++) {
          const rz = rearStartZ + 0.12 + (k / 4) * (rearLen - 0.24);
          addChrome(new THREE.BoxGeometry(0.085, bedH + 0.06, 0.07), 0x3b424c, side * (halfW - 0.045), deckY + 0.14 + bedH * 0.5, rz);
        }
      }
      addBody(rbox(W * 0.96, bedH + 0.35, 0.09, 0.02), secondaryCol, 0, deckY + 0.14 + (bedH + 0.35) * 0.5, rearStartZ + 0.05);
      addBody(rbox(W * 0.96, bedH * 0.72, 0.09, 0.02), secondaryCol, 0, deckY + 0.14 + bedH * 0.36, rearEndZ - 0.05);
      addInterior(rbox(0.84, 0.62, 0.92, 0.04), 0xb88b54, -0.38, deckY + 0.45, rearStartZ + 0.65);
      addInterior(rbox(0.76, 0.52, 0.80, 0.04), 0x487654, 0.44, deckY + 0.40, rearStartZ + 0.70);
      addInterior(rbox(1.36, 0.48, 1.15, 0.08), 0xc8be9e, 0.0, deckY + 0.38, rearCenterZ + 0.62);
    } else if (spec.archetype === 'truck_dump') {
      const hopH = H - deckY - 0.16;
      const hopTopY = deckY + hopH;
      addBody(rbox(W * 0.98, 0.18, rearLen, 0.03), secondaryCol, 0, deckY + 0.09, rearCenterZ);
      for (const side of [-1, 1]) {
        addBody(rbox(0.14, hopH, rearLen, 0.03), secondaryCol, side * (halfW - 0.07), deckY + hopH * 0.5, rearCenterZ);
        for (let k = 0; k < 5; k++) {
          const rz = rearStartZ + 0.25 + (k / 4) * (rearLen - 0.50);
          addBody(rbox(0.18, hopH * 0.92, 0.11, 0.02), 0x3b4654, side * (halfW - 0.05), deckY + hopH * 0.5, rz);
        }
      }
      addBody(rbox(W * 0.98, hopH + 0.16, 0.14, 0.03), secondaryCol, 0, deckY + (hopH + 0.16) * 0.5, rearStartZ + 0.08);
      addBody(rbox(W * 0.92, 0.12, 0.85, 0.03), secondaryCol, 0, hopTopY + 0.12, rearStartZ - 0.36);
      addBody(rbox(W * 0.94, hopH * 0.92, 0.12, 0.03), secondaryCol, 0, deckY + hopH * 0.48, rearEndZ - 0.06);
      addChrome(new THREE.CylinderGeometry(0.11, 0.13, 0.95, 10), 0xd0d8e2, 0, deckY + 0.42, rearStartZ - 0.06, 0.25, 0, 0);
      const mound = new THREE.ConeGeometry(W * 0.44, 0.52, 8);
      mound.scale(1.0, 1.0, rearLen * 0.48);
      addInterior(mound, 0xa88f64, 0, hopTopY - 0.08, rearCenterZ);
    }

    addChrome(rbox(W * 0.94, 0.24, 0.14, 0.03), spec.bumperColor, 0, gc + 0.16, halfL - 0.02);
    plateFrontY = gc + 0.22;
    plateRearY = gc + 0.16;
    headlightY = gc + 0.56;
    tailY = gc + 0.16;
  }

  // =========================================================================
  // 3. VISIBLE CABIN INTERIOR (SEATS, HEADRESTS, DASHBOARD, STEERING WHEEL!)
  // =========================================================================
  {
    const seatBaseY = cabinBeltY - 0.26;
    const seatBackH = (cabinRoofY - cabinBeltY) * 0.62;
    const frontSeatZ = cabFrontZ + 0.58;
    // Dashboard + Instrument Hood
    addInterior(rbox(W * 0.78, 0.22, 0.34, 0.04), dashCol, 0, cabinBeltY - 0.08, cabFrontZ + 0.18);
    // Steering Wheel (left-hand drive — visible through windshield!)
    const sw = new THREE.TorusGeometry(0.15, 0.024, 6, 12);
    addInterior(sw, 0x22262e, -W * 0.22, cabinBeltY + 0.06, cabFrontZ + 0.38, 0.45, 0, 0);
    // Driver & Passenger Seats + Headrests (headrests sit clearly inside glass zone!)
    for (const sx of [-W * 0.21, W * 0.21]) {
      addInterior(rbox(0.40, 0.14, 0.40, 0.04), seatCol, sx, seatBaseY, frontSeatZ);
      addInterior(rbox(0.38, seatBackH, 0.11, 0.04), seatCol, sx, seatBaseY + seatBackH * 0.5, frontSeatZ + 0.18, -0.14, 0, 0);
      addInterior(rbox(0.22, 0.16, 0.085, 0.03), seatCol, sx, seatBaseY + seatBackH + 0.08, frontSeatZ + 0.21);
    }
    // Rear Bench / Bus Passenger Seat Rows
    const rowCount =
      spec.archetype === 'bus_coaster'
        ? 4
        : spec.archetype === 'van_flat' || spec.archetype === 'van_nose'
          ? 2
          : spec.archetype === 'pickup_single' || isTruck
            ? 0
            : 1;
    for (let r = 0; r < rowCount; r++) {
      const rz = frontSeatZ + 0.85 + r * 0.90;
      if (rz > cabRearZ - 0.30) break;
      addInterior(rbox(W * 0.70, 0.14, 0.38, 0.04), seatCol, 0, seatBaseY, rz);
      addInterior(rbox(W * 0.70, seatBackH * 0.85, 0.10, 0.04), seatCol, 0, seatBaseY + seatBackH * 0.42, rz + 0.16, -0.1, 0, 0);
      for (const hx of [-W * 0.22, 0, W * 0.22]) {
        addInterior(rbox(0.18, 0.14, 0.08, 0.025), seatCol, hx, seatBaseY + seatBackH * 0.90, rz + 0.18);
      }
    }
  }

  // =========================================================================
  // 4. FRONT & REAR BUMPERS, GRILLE, HEADLIGHTS, FOG LIGHTS & SPLIT TAILLIGHTS
  //    (ALL PROUD OF EXACT [-halfL, +halfL] FASCIA SO NEVER BURIED!)
  // =========================================================================
  const frontBumperH = isTruck ? 0.26 : 0.22;
  const frontBumper = rbox(W * 1.01, frontBumperH, 0.22, 0.05);
  if (spec.chromeBumpers) {
    addChrome(frontBumper, 0xdce4ee, 0, gc + frontBumperH * 0.5, -halfL - 0.03);
  } else {
    addBody(frontBumper, spec.bumperColor, 0, gc + frontBumperH * 0.5, -halfL - 0.02);
  }

  if (!isTruck) {
    const rearBumper = rbox(W * 1.01, 0.22, 0.20, 0.05);
    if (spec.chromeBumpers) {
      addChrome(rearBumper, 0xdce4ee, 0, gc + 0.11, halfL + 0.03);
    } else {
      addBody(rearBumper, spec.bumperColor, 0, gc + 0.11, halfL + 0.02);
    }
  }

  // Era-Specific Front Grille (proud at -halfL - 0.02!)
  const grilleY = headlightY;
  const grilleW = W * (spec.grilleStyle === 'hex_modern' ? 0.54 : spec.grilleStyle === 'heavy_truck' ? 0.62 : 0.48);
  const grilleH = isTruck ? 0.38 : isSedanOrPolice ? 0.18 : 0.23;
  const frontFaceZ = -halfL - 0.012;
  addInterior(new THREE.BoxGeometry(grilleW, grilleH, 0.05), 0x22262e, 0, grilleY, frontFaceZ);

  if (spec.grilleStyle === 'classic_bars') {
    addChrome(new THREE.BoxGeometry(grilleW + 0.04, 0.03, 0.055), 0xd8e0ea, 0, grilleY + grilleH * 0.5, frontFaceZ - 0.012);
    addChrome(new THREE.BoxGeometry(grilleW + 0.04, 0.03, 0.055), 0xd8e0ea, 0, grilleY - grilleH * 0.5, frontFaceZ - 0.012);
    for (let i = -3; i <= 3; i++) {
      addChrome(new THREE.BoxGeometry(0.025, grilleH, 0.05), 0xc8d0da, (i / 3.5) * (grilleW * 0.46), grilleY, frontFaceZ - 0.012);
    }
  } else if (spec.grilleStyle === 'chrome_slats') {
    for (const fy of [-0.34, 0, 0.34]) {
      addChrome(new THREE.BoxGeometry(grilleW, 0.034, 0.055), 0xe4eaf2, 0, grilleY + fy * grilleH, frontFaceZ - 0.015);
    }
    addChrome(new THREE.CylinderGeometry(0.055, 0.055, 0.035, 12), 0xedf2f8, 0, grilleY, frontFaceZ - 0.022, Math.PI / 2, 0, 0);
  } else if (spec.grilleStyle === 'hex_modern') {
    addChrome(new THREE.BoxGeometry(grilleW + 0.06, 0.036, 0.055), 0xd8e0ea, 0, grilleY + grilleH * 0.48, frontFaceZ - 0.015);
    addChrome(new THREE.BoxGeometry(grilleW * 0.84, 0.036, 0.055), 0xd8e0ea, 0, grilleY - grilleH * 0.48, frontFaceZ - 0.015);
    addChrome(new THREE.BoxGeometry(grilleW * 0.92, 0.026, 0.05), 0xc2cad4, 0, grilleY, frontFaceZ - 0.014);
  } else if (spec.grilleStyle === 'split_classic') {
    addBody(new THREE.BoxGeometry(0.09, grilleH + 0.02, 0.06), paint, 0, grilleY, frontFaceZ - 0.014);
    for (const sx of [-1, 1]) {
      addChrome(new THREE.BoxGeometry(grilleW * 0.42, 0.028, 0.055), 0xd8e0e8, sx * grilleW * 0.27, grilleY, frontFaceZ - 0.016);
    }
  } else if (spec.grilleStyle === 'heavy_truck') {
    for (let k = 0; k < 4; k++) {
      const gy = grilleY - grilleH * 0.36 + (k / 3) * grilleH * 0.72;
      addChrome(new THREE.BoxGeometry(grilleW * 0.96, 0.036, 0.055), 0xd0d8e2, 0, gy, frontFaceZ - 0.016);
    }
  } else {
    addChrome(new THREE.BoxGeometry(grilleW * 0.85, 0.032, 0.05), 0xc8d0da, 0, grilleY, frontFaceZ - 0.012);
  }

  // Era-Specific Headlights + Amber Corner Blinkers + Fog Lights (100% crisp & proud!)
  const hlX = halfW - (isTruck ? 0.28 : 0.24);
  for (const side of [-1, 1]) {
    if (spec.headlightStyle === 'round') {
      const bezel = new THREE.CylinderGeometry(0.115, 0.115, 0.05, 14);
      bezel.rotateX(Math.PI / 2);
      addChrome(bezel, 0xd8e0ea, side * hlX, headlightY, frontFaceZ - 0.01);
      const lens = new THREE.CylinderGeometry(0.092, 0.092, 0.06, 14);
      lens.rotateX(Math.PI / 2);
      addHead(lens, 0xfff5d6, side * hlX, headlightY, frontFaceZ - 0.018);
      addHead(new THREE.BoxGeometry(0.075, 0.06, 0.045), 0xffa020, side * (hlX + 0.13), headlightY - 0.01, frontFaceZ - 0.012);
    } else if (spec.headlightStyle === 'rect') {
      addChrome(new THREE.BoxGeometry(0.32, 0.16, 0.05), 0xcad2dc, side * hlX, headlightY, frontFaceZ - 0.01);
      addHead(new THREE.BoxGeometry(0.24, 0.125, 0.06), 0xfff6dc, side * (hlX - 0.03), headlightY, frontFaceZ - 0.018);
      addHead(new THREE.BoxGeometry(0.065, 0.125, 0.06), 0xff9b1e, side * (hlX + 0.11), headlightY, frontFaceZ - 0.018);
    } else if (spec.headlightStyle === 'sleek_led') {
      addInterior(new THREE.BoxGeometry(0.38, 0.12, 0.05), darkTrim, side * hlX, headlightY + 0.01, frontFaceZ - 0.008);
      addHead(new THREE.BoxGeometry(0.34, 0.08, 0.06), 0xf6fbff, side * hlX, headlightY + 0.02, frontFaceZ - 0.018, 0, side * -0.10, 0);
      addHead(new THREE.BoxGeometry(0.30, 0.026, 0.065), 0xdcf0ff, side * hlX, headlightY - 0.035, frontFaceZ - 0.020, 0, side * -0.10, 0);
    } else {
      addChrome(rbox(0.34, 0.17, 0.055, 0.025), 0xd6dee8, side * hlX, headlightY, frontFaceZ - 0.01);
      addHead(rbox(0.28, 0.13, 0.065, 0.02), 0xfff9e8, side * hlX, headlightY, frontFaceZ - 0.02);
    }

    if (spec.hasFogLights) {
      const fog = new THREE.CylinderGeometry(0.058, 0.058, 0.045, 10);
      fog.rotateX(Math.PI / 2);
      addHead(fog, 0xffe49c, side * (halfW - 0.28), gc + 0.12, -halfL - 0.12);
    }
  }

  // SPLIT REAR TAILLIGHTS (PROUD AT +halfL + 0.015 SO ALWAYS VISIBLE ON EVERY VEHICLE!)
  const rearFaceZ = halfL + 0.012;
  const tlX = halfW - (isTruck ? 0.34 : 0.20);
  for (const side of [-1, 1]) {
    if (spec.tailStyle === 'vertical_split') {
      addInterior(new THREE.BoxGeometry(0.15, 0.36, 0.05), darkTrim, side * tlX, tailY, rearFaceZ);
      addBrake(new THREE.BoxGeometry(0.115, 0.13, 0.06), 0xe61e18, side * tlX, tailY + 0.10, rearFaceZ + 0.012);
      addBrake(new THREE.BoxGeometry(0.115, 0.09, 0.06), 0xf59216, side * tlX, tailY - 0.01, rearFaceZ + 0.012);
      addBrake(new THREE.BoxGeometry(0.115, 0.08, 0.06), 0xf2f6fa, side * tlX, tailY - 0.10, rearFaceZ + 0.012);
    } else if (spec.tailStyle === 'horizontal_split') {
      addInterior(new THREE.BoxGeometry(0.42, 0.16, 0.05), darkTrim, side * (halfW - 0.28), tailY, rearFaceZ);
      addBrake(new THREE.BoxGeometry(0.22, 0.12, 0.06), 0xe61e18, side * (halfW - 0.22), tailY, rearFaceZ + 0.012);
      addBrake(new THREE.BoxGeometry(0.10, 0.06, 0.06), 0xf59216, side * (halfW - 0.39), tailY + 0.03, rearFaceZ + 0.012);
      addBrake(new THREE.BoxGeometry(0.10, 0.06, 0.06), 0xf2f6fa, side * (halfW - 0.39), tailY - 0.03, rearFaceZ + 0.012);
    } else if (spec.tailStyle === 'wide_led') {
      addInterior(new THREE.BoxGeometry(0.50, 0.15, 0.05), darkTrim, side * (halfW - 0.32), tailY, rearFaceZ);
      addBrake(new THREE.BoxGeometry(0.46, 0.09, 0.06), 0xe81e18, side * (halfW - 0.32), tailY + 0.025, rearFaceZ + 0.014);
      addBrake(new THREE.BoxGeometry(0.16, 0.04, 0.06), 0xf59818, side * (halfW - 0.22), tailY - 0.04, rearFaceZ + 0.014);
      addBrake(new THREE.BoxGeometry(0.14, 0.04, 0.06), 0xf4f8fc, side * (halfW - 0.42), tailY - 0.04, rearFaceZ + 0.014);
    } else {
      addInterior(new THREE.BoxGeometry(0.38, 0.13, 0.06), darkTrim, side * (halfW - 0.36), tailY, halfL + 0.045);
      addBrake(new THREE.BoxGeometry(0.13, 0.095, 0.07), 0xe61e18, side * (halfW - 0.26), tailY, halfL + 0.055);
      addBrake(new THREE.BoxGeometry(0.10, 0.095, 0.07), 0xf59216, side * (halfW - 0.39), tailY, halfL + 0.055);
      addBrake(new THREE.BoxGeometry(0.08, 0.095, 0.07), 0xf2f6fa, side * (halfW - 0.50), tailY, halfL + 0.055);
    }
  }
  if (spec.id === 'elantra_new') {
    addBrake(new THREE.BoxGeometry(W * 0.48, 0.036, 0.05), 0xd82018, 0, tailY + 0.025, rearFaceZ + 0.012);
  }

  // =========================================================================
  // 5. SIDE MIRRORS, DOOR HANDLES, STRIPES, ROOF EXTRAS & EXHAUST
  // =========================================================================
  const mirrorZ = cabFrontZ + (isTruck ? 0.14 : 0.26);
  const mirrorY = cabinBeltY + (isTruck ? 0.18 : 0.05);
  const mirrorBaseX = isTruck ? W * (spec.hasTruckNose ? 0.45 : 0.475) : halfW;
  for (const side of [-1, 1]) {
    addInterior(new THREE.BoxGeometry(0.11, 0.04, 0.04), darkTrim, side * (mirrorBaseX + 0.05), mirrorY, mirrorZ);
    const housing = isTruck ? rbox(0.06, 0.24, 0.11, 0.02) : rbox(0.14, 0.10, 0.09, 0.03);
    addBody(housing, spec.chromeBumpers ? 0xd8e0ea : paint, side * (mirrorBaseX + 0.11), mirrorY + (isTruck ? 0.06 : 0.01), mirrorZ);
  }

  const doorHandlePositions =
    spec.archetype === 'pickup_single' || isTruck
      ? [cabRearZ - 0.24]
      : [cabFrontZ + 0.72, cabFrontZ + 1.54];
  for (const hz of doorHandlePositions) {
    if (hz > halfL - 0.45) continue;
    for (const side of [-1, 1]) {
      addChrome(
        new THREE.BoxGeometry(0.035, 0.036, 0.14),
        spec.chromeBumpers ? 0xe0e8f0 : darkTrim,
        side * (halfW + 0.008),
        cabinBeltY - 0.11,
        hz
      );
    }
  }

  if (spec.stripeColor && !isTruck) {
    const stripeLen = L * (isPickup ? 0.86 : 0.90);
    const stripeY = beltY - 0.24;
    for (const side of [-1, 1]) {
      addBody(new THREE.BoxGeometry(0.025, 0.10, stripeLen), spec.stripeColor, side * (halfW + 0.006), stripeY, 0.05);
      if (spec.stripeColor2) {
        addBody(new THREE.BoxGeometry(0.025, 0.048, stripeLen * 0.96), spec.stripeColor2, side * (halfW + 0.007), stripeY + 0.075, 0.05);
      }
    }
  }

  if (spec.hasSideSteps) {
    const stepLen = Math.max(1.2, spec.rearAxleZ - spec.frontAxleZ - spec.wheelRadius * 2.15);
    for (const side of [-1, 1]) {
      addChrome(rbox(0.14, 0.05, stepLen, 0.015), 0xbec6d0, side * (halfW + 0.03), gc + 0.03, (spec.frontAxleZ + spec.rearAxleZ) * 0.5);
    }
  }

  if (spec.hasRoofRack) {
    const rrLen = L * 0.44;
    const rrW = W * 0.72;
    const rrZ = 0.28;
    for (const sx of [-rrW * 0.5, rrW * 0.5]) {
      addChrome(new THREE.BoxGeometry(0.04, 0.11, rrLen), 0x3a404a, sx, roofY + 0.06, rrZ);
    }
    for (let k = 0; k < 5; k++) {
      const bz = rrZ - rrLen * 0.48 + (k / 4) * rrLen * 0.96;
      addChrome(new THREE.BoxGeometry(rrW, 0.035, 0.035), 0x454d58, 0, roofY + 0.07, bz);
    }
  }

  if (spec.hasRoofRails) {
    const railLen = L * 0.42;
    for (const sx of [-W * 0.34, W * 0.34]) {
      addChrome(rbox(0.045, 0.06, railLen, 0.02), 0xc8d0da, sx, roofY + 0.03, 0.24);
    }
  }

  if (spec.hasSpoiler) {
    const spY = isSedanOrPolice ? beltY + 0.04 : roofY - 0.02;
    const spZ = isSedanOrPolice ? halfL - 0.12 : halfL - 0.16;
    addBody(rbox(W * 0.78, 0.055, 0.16, 0.02), paint, 0, spY, spZ);
  }

  if (spec.hasRearWiper) {
    addInterior(new THREE.BoxGeometry(0.34, 0.028, 0.03), darkTrim, 0.08, beltY + 0.07, halfL - 0.01, 0, 0, 0.16);
  }

  if (spec.hasLightbar) {
    const lbY = spec.archetype === 'ambulance' ? roofY + 0.20 : roofY + 0.07;
    const lbZ = spec.archetype === 'ambulance' ? -halfL + 1.18 : -0.08;
    addInterior(rbox(W * 0.54, 0.05, 0.20, 0.02), darkTrim, 0, lbY - 0.04, lbZ);
    const leftCol = 0xff2824;
    const rightCol = spec.hasLightbar === 'police' ? 0x2478ff : 0xffffff;
    addHead(rbox(W * 0.21, 0.11, 0.18, 0.03), leftCol, -W * 0.15, lbY + 0.02, lbZ);
    addHead(rbox(W * 0.21, 0.11, 0.18, 0.03), rightCol, W * 0.15, lbY + 0.02, lbZ);
    addHead(rbox(0.08, 0.10, 0.16, 0.02), 0xffffff, 0, lbY + 0.02, lbZ);
  }

  const exhaust = new THREE.CylinderGeometry(0.036, 0.036, 0.36, 8);
  exhaust.rotateX(Math.PI / 2);
  addChrome(exhaust, 0xbec6d0, halfW - 0.34, gc - 0.01, halfL - 0.04);

  // =========================================================================
  // 6. MERGE BUCKETS + WHEELS + YEMENI LICENSE PLATES
  // =========================================================================
  const bodyGeo = safeMerge(bodyGeos, paint);
  const chromeGeo = safeMerge(chromeGeos, 0xcfd6e0);
  const glassGeo = safeMerge(glassGeos, 0x182a3c);
  const interiorGeo = safeMerge(interiorGeos, 0x353a42);
  const headlightGeo = safeMerge(headGeos, 0xfff6dc);
  const brakeGeo = safeMerge(brakeGeos, 0xe02018);

  const plateFrontZ = -halfL - (spec.hasPushbar ? 0.04 : 0.145);
  const plateRearZ = halfL + (isTruck ? 0.10 : 0.14);
  const plateGeo = buildPlateMeshGeo(spec.plate, plateFrontZ, plateFrontY, plateRearZ, plateRearY);

  const wheelStyle: 'classic' | 'alloy' | 'heavy' =
    isTruck || spec.archetype === 'bus_coaster' ? 'heavy' : spec.era === 'حديث' ? 'alloy' : 'classic';
  const wheelGeo = buildDetailedWheelGeometry(spec.wheelRadius, spec.wheelWidth, wheelStyle);

  const totalVertices =
    bodyGeo.attributes.position.count +
    chromeGeo.attributes.position.count +
    glassGeo.attributes.position.count +
    interiorGeo.attributes.position.count +
    headlightGeo.attributes.position.count +
    brakeGeo.attributes.position.count +
    plateGeo.attributes.position.count +
    wheelGeo.attributes.position.count * wheelMounts.length;

  const data: ProceduralVehicleData = {
    bodyGeo,
    chromeGeo,
    glassGeo,
    interiorGeo,
    headlightGeo,
    brakeGeo,
    plateGeo,
    wheelGeo,
    wheelMounts,
    totalVertices,
    partCount,
  };

  proceduralCache.set(cacheKey, data);
  return data;
}
