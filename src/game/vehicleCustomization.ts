import * as THREE from 'three';
import { BuiltVehicle, VehicleKind } from './vehicleModels';

export type PaintFinish = 'gloss' | 'matte';
export type GlassTint = 'clear' | 'medium' | 'dark';
export type RimColorId = 'silver' | 'black' | 'gold' | 'chrome';
export type HeadlightType = 'led6000' | 'halogen3200';

export interface VehicleCustomConfig {
  paintHex: string;
  paintCustomized?: boolean;
  paintFinish: PaintFinish;
  glassTint: GlassTint;
  glassCustomized?: boolean;
  rimColor: RimColorId;
  rimCustomized?: boolean;
  rideHeightCm: number; // -6 to +10 cm
  accRollbar: boolean;
  accRoofRack: boolean;
  accSpareTire: boolean;
  accBullbar: boolean;
  accTaxiSign: boolean;
  headlightType: HeadlightType;
  plateNumber: string;
}

export const PAINT_PRESETS: { id: string; labelAr: string; hex: string }[] = [
  { id: 'pearl_white', labelAr: 'أبيض لؤلؤي', hex: '#f0f3f7' },
  { id: 'desert_beige', labelAr: 'بيج صحراوي', hex: '#d7c39e' },
  { id: 'silver', labelAr: 'فضي', hex: '#b6bec8' },
  { id: 'black', labelAr: 'أسود', hex: '#1c2028' },
  { id: 'navy', labelAr: 'كحلي', hex: '#1e355a' },
  { id: 'taxi_yellow', labelAr: 'أصفر تاكسي', hex: '#eab824' },
];

const RIM_COLORS: Record<RimColorId, { hex: number; metalness: number; roughness: number }> = {
  silver: { hex: 0xc8cfd8, metalness: 0.85, roughness: 0.24 },
  black: { hex: 0x1e2229, metalness: 0.55, roughness: 0.36 },
  gold: { hex: 0xd4a442, metalness: 0.88, roughness: 0.22 },
  chrome: { hex: 0xeaf0f6, metalness: 0.96, roughness: 0.12 },
};

const STORAGE_KEY = 'qimmadrive_custom_v953';

export function getDefaultCustomization(kind: VehicleKind, defaultPaintNum: number, defaultIsOldEra: boolean): VehicleCustomConfig {
  const hex = '#' + defaultPaintNum.toString(16).padStart(6, '0');
  const isTaxi = kind === 'corolla_95_taxi';
  const isShas = kind.startsWith('shas');
  return {
    paintHex: hex,
    paintCustomized: false,
    paintFinish: 'gloss',
    glassTint: 'medium',
    glassCustomized: false,
    rimColor: kind === 'hilux_old' ? 'black' : 'silver',
    rimCustomized: false,
    rideHeightCm: 0,
    accRollbar: isShas,
    accRoofRack: false,
    accSpareTire: isShas || kind === 'lc_80_old',
    accBullbar: false,
    accTaxiSign: isTaxi,
    headlightType: defaultIsOldEra ? 'halogen3200' : 'led6000',
    plateNumber: isTaxi ? 'إب أجرة 314' : 'إب 41892',
  };
}

let cachedStore: Record<string, Partial<VehicleCustomConfig>> | null = null;

function readStore(): Record<string, Partial<VehicleCustomConfig>> {
  if (cachedStore) return cachedStore;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    cachedStore = raw ? JSON.parse(raw) : {};
  } catch {
    cachedStore = {};
  }
  return cachedStore!;
}

export function loadVehicleCustomization(
  kind: VehicleKind,
  defaultPaintNum: number,
  defaultIsOldEra: boolean
): VehicleCustomConfig {
  const def = getDefaultCustomization(kind, defaultPaintNum, defaultIsOldEra);
  const store = readStore();
  const saved = store[kind];
  if (!saved) return def;
  return { ...def, ...saved };
}

export function saveVehicleCustomization(kind: VehicleKind, cfg: VehicleCustomConfig): void {
  const store = readStore();
  store[kind] = { ...cfg };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota restrictions
  }
}

const plateTexCache = new Map<string, THREE.CanvasTexture>();

export function getCustomYemeniPlateTexture(plateText: string): THREE.CanvasTexture {
  const clean = (plateText || 'إب 41892').trim().slice(0, 16);
  const existing = plateTexCache.get(clean);
  if (existing) return existing;

  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 80;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#f8f7f2';
  ctx.fillRect(0, 0, 256, 80);
  // Yemeni top tricolor strip
  ctx.fillStyle = '#ce1126';
  ctx.fillRect(0, 0, 256, 12);
  ctx.fillStyle = '#111111';
  ctx.fillRect(0, 68, 256, 12);
  ctx.strokeStyle = '#1a1f28';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 76);

  ctx.fillStyle = '#10141c';
  ctx.font = '800 32px Cairo, Tahoma, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(clean, 128, 42, 236);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  plateTexCache.set(clean, tex);
  return tex;
}

/**
 * Applies live paint, finish, window tint, rim color, ride height, Yemeni accessories,
 * custom license plate CanvasTexture, and LED 6000K / Halogen 3200K headlights to any BuiltVehicle!
 * v9.5.3: NEVER overwrites native Sketchfab/Drive factory PBR textures/colors unless the player
 * explicitly customized paint/glass/rims!
 */
export function applyCustomizationToVehicle(v: BuiltVehicle, cfg: VehicleCustomConfig): void {
  const paintColor = new THREE.Color(cfg.paintHex);
  const isMatte = cfg.paintFinish === 'matte';
  const rimSpec = RIM_COLORS[cfg.rimColor] ?? RIM_COLORS.silver;
  const tintMap: Record<GlassTint, { hex: number; opacity: number }> = {
    clear: { hex: 0x243444, opacity: 0.44 },
    medium: { hex: 0x10151c, opacity: 0.82 },
    dark: { hex: 0x06090e, opacity: 0.93 },
  };
  const tint = tintMap[cfg.glassTint] ?? tintMap.medium;
  const plateTex = getCustomYemeniPlateTexture(cfg.plateNumber);

  // 1. Traverse all meshes & standardized nodes inside modelSlot
  v.modelSlot.traverse((obj) => {
    const nm = obj.name || '';
    if (nm === 'Acc_Rollbar') obj.visible = cfg.accRollbar;
    else if (nm === 'Acc_RoofRack') obj.visible = cfg.accRoofRack;
    else if (nm === 'Acc_SpareTire') obj.visible = cfg.accSpareTire;
    else if (nm === 'Acc_Bullbar') obj.visible = cfg.accBullbar;
    else if (nm === 'Acc_TaxiSign') obj.visible = cfg.accTaxiSign;
    else if (nm === 'Acc_Plate') obj.visible = true;

    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      // Clone material on first customization pass so each car instance edits independently!
      if (!mesh.userData._customMatCloned) {
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m) => m.clone());
        } else if (mesh.material) {
          mesh.material = mesh.material.clone();
        }
        mesh.userData._customMatCloned = true;
      }

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const rawMat of mats) {
        if (!(rawMat instanceof THREE.MeshStandardMaterial)) continue;
        const mName = (rawMat.name || '').toLowerCase();

        // Never overwrite matte rubber tires, grilles, or rough offroad armor!
        if (mName.includes('tire_rubber') || mName.includes('offroad_armor') || mName.includes('grille_black')) {
          continue;
        }

        if (mName.startsWith('body_paint') || nm.includes('_BodyPaint')) {
          // Only recolor Body_Paint when the player explicitly chose a custom paint or matte finish!
          if (cfg.paintCustomized || isMatte) {
            rawMat.color.copy(paintColor);
            rawMat.roughness = isMatte ? 0.74 : 0.24;
            rawMat.metalness = isMatte ? 0.14 : 0.50;
            if (rawMat instanceof THREE.MeshPhysicalMaterial) {
              rawMat.clearcoat = isMatte ? 0.06 : 0.90;
              rawMat.clearcoatRoughness = isMatte ? 0.52 : 0.12;
            }
          }
        } else if ((mName === 'glass' || mName.startsWith('glass_') || nm.includes('_Glass')) && cfg.glassCustomized) {
          const wasTransp = rawMat.transparent;
          rawMat.color.setHex(tint.hex);
          rawMat.transparent = true;
          rawMat.opacity = tint.opacity;
          rawMat.roughness = 0.08;
          rawMat.metalness = 0.15;
          if (!wasTransp) rawMat.needsUpdate = true;
        } else if (mName.startsWith('rim_mat') && cfg.rimCustomized) {
          rawMat.color.setHex(rimSpec.hex);
          rawMat.metalness = rimSpec.metalness;
          rawMat.roughness = rimSpec.roughness;
        } else if (mName === 'acc_plate_mat' || nm === 'Acc_Plate') {
          const hadMap = Boolean(rawMat.map);
          rawMat.map = plateTex;
          rawMat.color.setHex(0xffffff);
          rawMat.roughness = 0.38;
          if (!hadMap) rawMat.needsUpdate = true;
        }
      }
    }
  });

  // 2. Ride Height Adjustment (-6..+10cm on body chassis while wheels stay planted on asphalt!)
  const liftM = THREE.MathUtils.clamp(cfg.rideHeightCm, -6, 10) * 0.01;
  v.modelSlot.traverse((obj) => {
    const nm = obj.name || '';
    if (nm.startsWith('RealGlbFitted_')) {
      for (const ch of obj.children) {
        if (!ch.name.startsWith('Wheel_') && !ch.name.startsWith('Steer_')) {
          if (ch.userData._baseY === undefined) ch.userData._baseY = ch.position.y;
          ch.position.y = (ch.userData._baseY as number) + liftM;
        }
      }
    }
  });
  v.rideHeightOffsetM = liftM;

  // 3. Headlight Color Temperature (LED 6000K vs Halogen 3200K)
  const hlHex = cfg.headlightType === 'halogen3200' ? 0xffd78a : 0xeef6ff;
  v.headlightColorHex = hlHex;
  v.headlightMat.color.setHex(hlHex);
  v.headlightMat.emissive.setHex(hlHex);
  if (v.spotLight) v.spotLight.color.setHex(hlHex);
  if (v.spotLightL) v.spotLightL.color.setHex(hlHex);
  if (v.volumetricMat) v.volumetricMat.uniforms.uColor.value.setHex(hlHex);
  if (v.lensFlareMat) v.lensFlareMat.color.setHex(hlHex);
  if (v.headlightPoolMat) v.headlightPoolMat.color.setHex(hlHex);
}
