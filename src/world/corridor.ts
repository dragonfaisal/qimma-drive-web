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
  readonly checkpoints: { id: string; labelAr: string; roadIndex: number }[];

  constructor() {
    this.originElevM = rawCorridor.originElevM;
    this.totalLengthM = rawCorridor.totalLengthM;
    this.road = rawCorridor.road as RoadNode[];
    this.alMajd = rawCorridor.alMajd as Corridor['alMajd'];
    this.landmarks = rawCorridor.landmarks as LandmarkData[];
    this.fuelStations = this.landmarks.filter((l) => l.role === 'fuel_repair');
    this.checkpoints = rawCorridor.checkpoints;

    for (const p of this.road) {
      this.points.push(new THREE.Vector3(p.x, p.y, p.z));
    }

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
      const lo = Math.max(0, Math.floor(hintIdx) - 18);
      const hi = Math.min(n - 1, Math.floor(hintIdx) + 18);
      scanRange(lo, hi);
      if (bestD2 > 45 * 45) scanRange(0, n - 1);
    } else {
      scanRange(0, n - 1);
    }

    // Refine fraction along adjacent segments (bestI-1..bestI and bestI..bestI+1)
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
    if (i >= n - 6) return { arrow: '🏁', text: 'وصلت سوق الميدان المركزي' };

    const curT = this.tangents[i];
    for (let look = 3; look < Math.min(26, n - i - 1); look++) {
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
