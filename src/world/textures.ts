import * as THREE from 'three';

export type QualityPreset = 'auto' | 'low' | 'medium' | 'high';

export interface PBRMaterialRegistry {
  asphalt: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  curb: THREE.MeshStandardMaterial;
  retaining: THREE.MeshStandardMaterial;
  terrain: THREE.MeshStandardMaterial;
  facadeStone: THREE.MeshStandardMaterial;
  facadeBasalt: THREE.MeshStandardMaterial;
  facadePlaster: THREE.MeshStandardMaterial;
  facadeHospital: THREE.MeshStandardMaterial;
  // Lightweight LOD1 / LOD2 shared materials
  lod1Stone: THREE.MeshStandardMaterial;
  lod1Basalt: THREE.MeshStandardMaterial;
  lod1Plaster: THREE.MeshStandardMaterial;
  lod2Silhouette: THREE.MeshLambertMaterial;
  contactShadowTex: THREE.Texture;
  facadeMaterials: THREE.MeshStandardMaterial[];
  allTextures: THREE.Texture[];
  applyQuality: (preset: QualityPreset, maxAnisotropy: number) => void;
}

const texLoader = new THREE.TextureLoader();

function loadWebP(
  url: string,
  allTextures: THREE.Texture[],
  isSRGB: boolean,
  repeatX = 1,
  repeatY = 1
): THREE.Texture {
  const tex = texLoader.load(url);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  allTextures.push(tex);
  return tex;
}

/** Crisp Yemeni alternating yellow-and-black sidewalk curb texture */
export function makeCurbTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#eab320';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#181a1f';
  ctx.fillRect(128, 0, 128, 64);
  // Subtle stone noise
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(0, 0, 256, 6);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(0, 56, 256, 8);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** Sharp Arabic signboard / overhead highway gantry / shop fascia canvas texture */
export function makeArabicSignTexture(
  lines: string[],
  bgColor = '#0c5c36',
  borderColor = '#f4f6f0',
  textColor = '#ffffff',
  width = 512,
  height = 192
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = borderColor;
  ctx.lineWidth = Math.max(5, Math.round(height * 0.045));
  ctx.strokeRect(10, 10, width - 20, height - 20);

  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = 'rtl';

  const baseFontSize =
    lines.length === 1
      ? Math.round(height * 0.42)
      : lines.length === 2
        ? Math.round(height * 0.28)
        : Math.round(height * 0.22);
  const maxTextW = width - 48;
  const stepY = height / (lines.length + 1);
  lines.forEach((line, idx) => {
    const fs = idx === 0 && lines.length > 1 ? Math.round(baseFontSize * 1.05) : baseFontSize;
    ctx.font = `800 ${fs}px Cairo, Tahoma, Arial, sans-serif`;
    ctx.fillText(line, width / 2, stepY * (idx + 1), maxTextW);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Luminous mountain curve chevron sign (`>>>`) */
export function makeChevronTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#15181e';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#f6c93b';
  ctx.lineWidth = 8;
  ctx.strokeRect(5, 5, 246, 118);

  ctx.fillStyle = '#ffd230';
  for (let i = 0; i < 3; i++) {
    const ox = 42 + i * 68;
    ctx.beginPath();
    ctx.moveTo(ox, 20);
    ctx.lineTo(ox + 34, 20);
    ctx.lineTo(ox + 60, 64);
    ctx.lineTo(ox + 34, 108);
    ctx.lineTo(ox, 108);
    ctx.lineTo(ox + 26, 64);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Single 1024x1024 Atlas packing 8 crisp Yemeni Arabic shopboards (2 cols x 4 rows) -> 1 draw call per chunk! */
export function makeShopSignAtlasTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  const entries: [string, string, string][] = [
    ['بقالة إب الحديثة', '#124f30', '#ffe082'],
    ['مخبز السعيدة الآلي', '#6f1d1b', '#ffffff'],
    ['صيدلية الشفاء', '#0e5b78', '#ffffff'],
    ['مطعم ومندي اللواء الأخضر', '#4e2a1e', '#f5e1b9'],
    ['قطع غيار الشاص والهايلكس', '#183a5e', '#f7d154'],
    ['مركز بعدان للاتصالات', '#1a4c3b', '#e6ffe8'],
    ['بنشر وإطارات الطريق', '#5c2618', '#ffd87a'],
    ['سوبر ماركت اللواء الأخضر', '#144d2a', '#ffffff'],
  ];

  const cellW = 512;
  const cellH = 256;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = 'rtl';

  entries.forEach(([label, bg, fg], idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = col * cellW;
    const y = row * cellH;
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, cellW, cellH);
    ctx.strokeStyle = '#f4e8c1';
    ctx.lineWidth = 10;
    ctx.strokeRect(x + 12, y + 12, cellW - 24, cellH - 24);
    ctx.fillStyle = fg;
    ctx.font = '800 46px Cairo, Tahoma, Arial, sans-serif';
    ctx.fillText(label, x + cellW / 2, y + cellH / 2, cellW - 54);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Creates ALL real Poly Haven CC0 WebP PBR materials with quality-tier toggling */
export function createPBRMaterials(maxAnisotropy: number): PBRMaterialRegistry {
  const allTextures: THREE.Texture[] = [];

  // 1. Real 1K Poly Haven Asphalt PBR (albedo + normal + roughness)
  const asphaltMap = loadWebP('./textures/asphalt_albedo.webp', allTextures, true, 1, 1);
  const asphaltNormal = loadWebP('./textures/asphalt_normal.webp', allTextures, false, 1, 1);
  const asphaltRough = loadWebP('./textures/asphalt_roughness.webp', allTextures, false, 1, 1);
  const asphalt = new THREE.MeshStandardMaterial({
    map: asphaltMap,
    normalMap: asphaltNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: asphaltRough,
    roughness: 0.86,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });

  // 2. Real Sidewalk Paving PBR
  const swMap = loadWebP('./textures/sidewalk_albedo.webp', allTextures, true, 1, 1);
  const swNormal = loadWebP('./textures/sidewalk_normal.webp', allTextures, false, 1, 1);
  const sidewalk = new THREE.MeshStandardMaterial({
    map: swMap,
    normalMap: swNormal,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.9,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  // 3. Yemeni Yellow/Black Sidewalk Curb
  const curbTex = makeCurbTexture();
  allTextures.push(curbTex);
  const curb = new THREE.MeshStandardMaterial({
    map: curbTex,
    roughness: 0.82,
    metalness: 0.03,
    side: THREE.DoubleSide,
  });

  // 4. Real 1K Poly Haven Stone Retaining Wall PBR
  const retMap = loadWebP('./textures/retaining_albedo.webp', allTextures, true, 1, 1);
  const retNormal = loadWebP('./textures/retaining_normal.webp', allTextures, false, 1, 1);
  const retRough = loadWebP('./textures/retaining_roughness.webp', allTextures, false, 1, 1);
  const retaining = new THREE.MeshStandardMaterial({
    map: retMap,
    normalMap: retNormal,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: retRough,
    roughness: 0.94,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  // 5. Real 1K Poly Haven Ibb Terraced Mountain Terrain PBR
  const terrMap = loadWebP('./textures/terrain_albedo.webp', allTextures, true, 12, 12);
  const terrNormal = loadWebP('./textures/terrain_normal.webp', allTextures, false, 12, 12);
  const terrRough = loadWebP('./textures/terrain_roughness.webp', allTextures, false, 12, 12);
  const terrain = new THREE.MeshStandardMaterial({
    map: terrMap,
    normalMap: terrNormal,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: terrRough,
    roughness: 0.95,
    metalness: 0.02,
  });

  // 6. Authentic Yemeni Qamariyah (القمرية) Stained-Glass Illuminated Emissive Texture!
  //    Arched semi-circular stained-glass fanlights (amber, ruby, turquoise, emerald) glowing richly at night!
  const makeQamariyahEmissiveTexture = (seedOffset: number): THREE.CanvasTexture => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 512, 512);

    const cols = 4;
    const rows = 4;
    const cw = 512 / cols;
    const ch = 512 / rows;
    const qColors = ['#ffaa2b', '#e63946', '#18c2b4', '#38d36b', '#ffd166', '#4ea8de'];

    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        const cx = col * cw + cw * 0.5;
        const cy = r * ch + ch * 0.54;
        const litHash = ((r * 7 + col * 13 + seedOffset * 5) % 11) / 11;
        // Ground floor shops have subtle warm doorway glow; upper floors highlight colorful Yemeni Qamariyah fanlights!
        if (r === rows - 1) {
          ctx.fillStyle = col % 2 === 0 ? '#4d3a1e' : '#332512';
          ctx.fillRect(col * cw + 28, r * ch + 38, cw - 56, ch - 52);
          continue;
        }
        if (litHash < 0.22) continue;

        // Warm glowing rectangular lower casement
        const winW = cw * 0.44;
        const winH = ch * 0.40;
        const grad = ctx.createLinearGradient(cx, cy - winH * 0.5, cx, cy + winH * 0.5);
        grad.addColorStop(0, '#ffd884');
        grad.addColorStop(1, '#ffad42');
        ctx.fillStyle = grad;
        ctx.fillRect(cx - winW * 0.5, cy - winH * 0.12, winW, winH);

        // Authentic Yemeni semi-circular Qamariyah stained-glass fanlight above window!
        const archR = winW * 0.56;
        const archY = cy - winH * 0.14;
        const qCol1 = qColors[(r * 3 + col + seedOffset) % qColors.length];
        const qCol2 = qColors[(r * 5 + col * 2 + seedOffset + 2) % qColors.length];

        // Outer stained-glass crescent
        ctx.beginPath();
        ctx.arc(cx, archY, archR, Math.PI, 0, false);
        ctx.closePath();
        ctx.fillStyle = qCol1;
        ctx.fill();

        // Inner colorful stained-glass rosette petals
        ctx.beginPath();
        ctx.arc(cx, archY, archR * 0.62, Math.PI, 0, false);
        ctx.closePath();
        ctx.fillStyle = qCol2;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(cx, archY, archR * 0.28, Math.PI, 0, false);
        ctx.closePath();
        ctx.fillStyle = '#fff5cc';
        ctx.fill();

        // White gypsum lattice mullions across the Qamariyah arch
        ctx.strokeStyle = '#1b1610';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(cx, archY, archR * 0.62, Math.PI, 0, false);
        ctx.stroke();
        for (let a = 1; a <= 3; a++) {
          const ang = Math.PI + (a * Math.PI) / 4;
          ctx.beginPath();
          ctx.moveTo(cx, archY);
          ctx.lineTo(cx + Math.cos(ang) * archR, archY + Math.sin(ang) * archR);
          ctx.stroke();
        }
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    allTextures.push(tex);
    return tex;
  };

  // Real 1K Yemeni Stone, Habash Basalt, Gypsum Plaster & Hospital PBR Facades
  const buildFacade = (name: string, hasNormal: boolean, qSeed: number) => {
    const map = loadWebP(`./textures/facade_${name}_albedo.webp`, allTextures, true, 1, 1);
    const emissiveMap =
      name === 'hospital'
        ? loadWebP(`./textures/facade_${name}_emissive.webp`, allTextures, true, 1, 1)
        : makeQamariyahEmissiveTexture(qSeed);
    const normalMap = hasNormal
      ? loadWebP(`./textures/facade_${name}_normal.webp`, allTextures, false, 1, 1)
      : null;

    const fullMat = new THREE.MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      emissive: new THREE.Color(name === 'hospital' ? 0xb8ecff : 0xffffff),
      emissiveMap,
      emissiveIntensity: 0.55,
      roughness: 0.86,
      metalness: 0.03,
    });

    // Mid-distance LOD1 shares diffuse + emissive WITHOUT normal map cost
    const lod1Mat = new THREE.MeshStandardMaterial({
      map,
      emissive: fullMat.emissive.clone(),
      emissiveMap,
      emissiveIntensity: 0.55,
      roughness: 0.92,
      metalness: 0.0,
    });

    return { fullMat, lod1Mat, normalMap };
  };

  const stone = buildFacade('stone', true, 1);
  const basalt = buildFacade('basalt', true, 2);
  const plaster = buildFacade('plaster', true, 3);
  const hospital = buildFacade('hospital', false, 0);

  const lod2Silhouette = new THREE.MeshLambertMaterial({ color: 0xb99c74 });

  // Soft Grounded Contact Shadow texture under every vehicle!
  const contactShadowTex = texLoader.load('./textures/contact_shadow.webp');
  contactShadowTex.colorSpace = THREE.SRGBColorSpace;
  allTextures.push(contactShadowTex);

  const facadeMaterials = [
    stone.fullMat,
    basalt.fullMat,
    plaster.fullMat,
    hospital.fullMat,
    stone.lod1Mat,
    basalt.lod1Mat,
    plaster.lod1Mat,
  ];

  // Store original normal/roughness refs so Quality toggle can turn them on/off live!
  const savedMaps = new Map<
    THREE.MeshStandardMaterial,
    { normal: THREE.Texture | null; rough: THREE.Texture | null }
  >([
    [asphalt, { normal: asphaltNormal, rough: asphaltRough }],
    [sidewalk, { normal: swNormal, rough: null }],
    [retaining, { normal: retNormal, rough: retRough }],
    [terrain, { normal: terrNormal, rough: terrRough }],
    [stone.fullMat, { normal: stone.normalMap, rough: null }],
    [basalt.fullMat, { normal: basalt.normalMap, rough: null }],
    [plaster.fullMat, { normal: plaster.normalMap, rough: null }],
  ]);

  const applyQuality = (preset: QualityPreset, maxAniso: number) => {
    const effective: 'low' | 'medium' | 'high' =
      preset === 'auto'
        ? window.innerWidth <= 920 || (navigator.hardwareConcurrency || 4) <= 4
          ? 'medium'
          : 'high'
        : preset;

    const aniso =
      effective === 'high'
        ? Math.min(16, maxAniso)
        : effective === 'medium'
          ? Math.min(8, maxAniso)
          : Math.min(2, maxAniso);

    for (const t of allTextures) {
      t.anisotropy = aniso;
      if (t.image) t.needsUpdate = true;
    }

    const useNormals = effective !== 'low';
    const useRoughness = effective === 'high';
    for (const [mat, refs] of savedMaps.entries()) {
      mat.normalMap = useNormals ? refs.normal : null;
      mat.roughnessMap = useRoughness ? refs.rough : null;
      mat.needsUpdate = true;
    }
  };

  applyQuality('auto', maxAnisotropy);

  return {
    asphalt,
    sidewalk,
    curb,
    retaining,
    terrain,
    facadeStone: stone.fullMat,
    facadeBasalt: basalt.fullMat,
    facadePlaster: plaster.fullMat,
    facadeHospital: hospital.fullMat,
    lod1Stone: stone.lod1Mat,
    lod1Basalt: basalt.lod1Mat,
    lod1Plaster: plaster.lod1Mat,
    lod2Silhouette,
    contactShadowTex,
    facadeMaterials,
    allTextures,
    applyQuality,
  };
}
