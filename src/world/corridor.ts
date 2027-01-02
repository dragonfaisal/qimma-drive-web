import * as THREE from 'three';
import rawCorridor from '../data/corridor.json';

export interface RoadNode {
  x: number;
  y: number;
  z: number;
  w: number;
  zone: string;
  zc: 'urban_souq' | 'mountain_rural';
  s: number;
}

export interface LandmarkData {
  id: string;
  nameAr: string;
  role: string;
  roadIndex: number;
  roadS: number;
  x: number;
  y: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  material: string;
}

export interface RoadSample {
  index: number;
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  width: number;
  s: number;
  zone: string;
  zoneClass: 'urban_souq' | 'mountain_rural';
  pitch: number;
}

export interface RoadProjection {
  sample: RoadSample;
  lateral: number; // positive = right of forward tangent, negative = left
  distSq: number;
}

export class Corridor {
  readonly originElevM: number;
  readonly totalLengthM: number;
  readonly road: RoadNode[];
  readonly points: THREE.Vector3[] = [];
  readonly tangents: THREE.Vector3[] = [];
  readonly rights: THREE.Vector3[] = [];
  readonly curve: THREE.CatmullRomCurve3;
  readonly alMajd: {
    roadIndex: number;
    x: number;
    y: number;
    z: number;
    forward: [number, number];
    right: [number, number];
  };
  readonly landmarks: LandmarkData[];
  readonly fuelStations: LandmarkData[];
  readonly checkpoints: {
    id: string;
    labelAr: string;
    shortAr?: string;
    roadIndex: number;
    s?: number;
    elevM?: number;
    zoneClass?: 'urban_souq' | 'mountain_rural';
  }[];

  constructor() {
    this.originElevM = rawCorridor.originElevM;
    const rawRoad = rawCorridor.road as RoadNode[];

    // Build a silky-smooth CatmullRomCurve3 (centripetal) through the real OSM + DEM waypoints!
    const controlPts = rawRoad.map((p) => new THREE.Vector3(p.x, p.y, p.z));
    this.curve = new THREE.CatmullRomCurve3(controlPts, false, 'centripetal', 0.5);

    // Resample every ~8.0m across the full 31.4km route so curves & grades are silky smooth while staying super fast!
    const targetStep = 8.0;
    const rawTotal = rawCorridor.totalLengthM;
    const sampleCount = Math.max(rawRoad.length, Math.min(4400, Math.round(rawTotal / targetStep)));
    const sampledRoad: RoadNode[] = [];

    let cumS = 0;
    let prevPos: THREE.Vector3 | null = null;

    for (let i = 0; i <= sampleCount; i++) {
      const u = i / sampleCount;
      const pt = this.curve.getPoint(u);
      // Map back to nearest raw waypoint for zone metadata & road width
      const rawIdxF = u * (rawRoad.length - 1);
      const r0 = rawRoad[Math.floor(rawIdxF)];
      const r1 = rawRoad[Math.min(rawRoad.length - 1, Math.ceil(rawIdxF))];
      const frac = rawIdxF - Math.floor(rawIdxF);

      if (prevPos) {
        cumS += Math.hypot(pt.x - prevPos.x, pt.z - prevPos.z);
      }
      prevPos = pt;

      sampledRoad.push({
        x: pt.x,
        y: pt.y,
        z: pt.z,
        w: r0.w + (r1.w - r0.w) * frac,
        zone: r0.zone,
        zc: r0.zc,
        s: cumS,
      });
      this.points.push(pt);
    }

    this.road = sampledRoad;
    this.totalLengthM = cumS;

    // Smooth tangents & right vectors along the CatmullRom spline
    const n = this.points.length;
    for (let i = 0; i < n; i++) {
      const a = this.points[Math.max(0, i - 1)];
      const b = this.points[Math.min(n - 1, i + 1)];
      const t = new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
      if (t.lengthSq() < 1e-5) t.set(1, 0, 0);
      t.normalize();
      this.tangents.push(t);
      // Right vector in Three.js (+X East, -Z North, +Y Up): tangent x UP = (-tz, 0, tx)
      this.rights.push(new THREE.Vector3(-t.z, 0, t.x));
    }

    // Re-project Al-Majd 4-Way Cross, Landmarks & Checkpoints onto the smooth resampled spline
    const findNearestIdx = (x: number, z: number): number => {
      let bestI = 0;
      let bestD2 = Infinity;
      for (let i = 0; i < n; i++) {
        const dx = this.points[i].x - x;
        const dz = this.points[i].z - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestI = i;
        }
      }
      return bestI;
    };

    const rawAlMajd = rawCorridor.alMajd as Corridor['alMajd'];
    const alMajdIdx = findNearestIdx(rawAlMajd.x, rawAlMajd.z);
    const alMajdPt = this.points[alMajdIdx];
    const alMajdT = this.tangents[alMajdIdx];
    const alMajdR = this.rights[alMajdIdx];
    this.alMajd = {
      roadIndex: alMajdIdx,
      x: alMajdPt.x,
      y: alMajdPt.y,
      z: alMajdPt.z,
      forward: [alMajdT.x, alMajdT.z],
      right: [alMajdR.x, alMajdR.z],
    };

    this.landmarks = (rawCorridor.landmarks as LandmarkData[]).map((lm) => {
      const ni = findNearestIdx(lm.x, lm.z);
      return { ...lm, roadIndex: ni, roadS: this.road[ni].s };
    });
    this.fuelStations = this.landmarks.filter((l) => l.role === 'fuel_repair');

    const ratio = (n - 1) / Math.max(1, rawRoad.length - 1);
    this.checkpoints = (rawCorridor.checkpoints as Array<{
      id: string;
      labelAr: string;
      shortAr?: string;
      roadIndex: number;
      s?: number;
      elevM?: number;
      zoneClass?: 'urban_souq' | 'mountain_rural';
    }>).map((cp) => {
      const ri = Math.min(n - 2, Math.max(0, Math.round(cp.roadIndex * ratio)));
      return {
        ...cp,
        roadIndex: ri,
        s: this.road[ri]?.s ?? cp.s ?? 0,
        elevM: Math.round(this.originElevM + (this.points[ri]?.y ?? 0)),
        zoneClass: this.road[ri]?.zc ?? cp.zoneClass ?? 'urban_souq',
      };
    });
  }

  sampleAtIndex(idxF: number): RoadSample {
    const maxI = this.points.length - 1;
    const clamped = Math.max(0, Math.min(maxI - 0.001, idxF));
    const i0 = Math.floor(clamped);
    const i1 = Math.min(maxI, i0 + 1);
    const t = clamped - i0;

    const p0 = this.points[i0];
    const p1 = this.points[i1];
    const pos = new THREE.Vector3().lerpVectors(p0, p1, t);
    const tangent = new THREE.Vector3().lerpVectors(this.tangents[i0], this.tangents[i1], t).normalize();
    const right = new THREE.Vector3(-tangent.z, 0, tangent.x);

    const segHoriz = Math.max(0.1, Math.hypot(p1.x - p0.x, p1.z - p0.z));
    const pitch = Math.atan2(p1.y - p0.y, segHoriz);

    const r0 = this.road[i0];
    const r1 = this.road[i1];
    return {
      index: clamped,
      pos,
      tangent,
      right,
      width: r0.w + (r1.w - r0.w) * t,
      s: r0.s + (r1.s - r0.s) * t,
      zone: r0.zone,
      zoneClass: r0.zc,
      pitch,
    };
  }

  getIndexForDistance(s: number): number {
    const n = this.road.length;
    if (s <= 0) return 0;
    if (s >= this.totalLengthM) return n - 1;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.road[mid].s < s) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  projectXZ(x: number, z: number, hintIdx?: number): RoadProjection {
    const n = this.points.length;
    let bestI = 0;
    let bestD2 = Infinity;

    const scanRange = (start: number, end: number) => {
      for (let i = start; i <= end; i++) {
        const p = this.points[i];
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestI = i;
        }
      }
    };

    if (hintIdx !== undefined) {
      const lo = Math.max(0, Math.floor(hintIdx) - 32);
      const hi = Math.min(n - 1, Math.floor(hintIdx) + 32);
      scanRange(lo, hi);
      if (bestD2 > 45 * 45) scanRange(0, n - 1);
    } else {
      scanRange(0, n - 1);
    }

    let bestF = bestI;
    let refinedD2 = bestD2;
    for (const segStart of [bestI - 1, bestI]) {
      if (segStart < 0 || segStart >= n - 1) continue;
      const a = this.points[segStart];
      const b = this.points[segStart + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz;
      if (len2 < 1e-4) continue;
      const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / len2));
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
      if (d2 < refinedD2) {
        refinedD2 = d2;
        bestF = segStart + t;
      }
    }

    const sample = this.sampleAtIndex(bestF);
    const dx = x - sample.pos.x;
    const dz = z - sample.pos.z;
    const lateral = dx * sample.right.x + dz * sample.right.z;
    return { sample, lateral, distSq: refinedD2 };
  }

  getZoneLabelAr(zone: string): string {
    switch (zone) {
      case 'thalatheen_urban':
        return 'شارع الثلاثين إب ← مثلث المواصلات';
      case 'ibb_urban':
        return 'مثلث المواصلات ← تقاطع المجد الرباعي';
      case 'badan_ascent':
        return 'طلعة بعدان — فندق تاج إب';
      case 'badan_mountain':
        return 'جبل بعدان — طريق رأس النقيل';
      case 'souq_al_maydan':
        return 'سوق الميدان — شرق رأس النقيل';
      default:
        return 'طريق إب – بعدان';
    }
  }

  getNextTurnInfo(roadIdx: number): { arrow: string; text: string } {
    const i = Math.floor(roadIdx);
    const n = this.tangents.length;
    if (i >= n - 12) return { arrow: '🏁', text: 'وصلت سوق الميدان المركزي' };

    const curT = this.tangents[i];
    for (let look = 6; look < Math.min(54, n - i - 1); look++) {
      const futT = this.tangents[i + look];
      const cross = curT.x * futT.z - curT.z * futT.x;
      const dot = Math.max(-1, Math.min(1, curT.x * futT.x + curT.z * futT.z));
      const deg = (Math.acos(dot) * 180) / Math.PI;
      if (deg >= 20) {
        const distM = Math.round(this.road[i + look].s - this.road[i].s);
        return cross > 0
          ? { arrow: '↱', text: `انعطاف يمين بعد ${distM} م` }
          : { arrow: '↰', text: `انعطاف يسار بعد ${distM} م` };
      }
    }
    return { arrow: '↑', text: 'طوالي على المسار الرئيسي' };
  }

  getNearestFuelStation(pos: THREE.Vector3): { nameAr: string; distM: number; station: LandmarkData } {
    let best = this.fuelStations[0];
    let bestD = Infinity;
    for (const fs of this.fuelStations) {
      const d = Math.hypot(pos.x - fs.x, pos.z - fs.z);
      if (d < bestD) {
        bestD = d;
        best = fs;
      }
    }
    return { nameAr: best.nameAr, distM: Math.round(bestD), station: best };
  }
}
