import * as THREE from 'three';

function configureRepeat(tex: THREE.CanvasTexture, rx = 1, ry = 1): THREE.CanvasTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function createAsphaltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  // Deep realistic weathered asphalt base
  ctx.fillStyle = '#414752';
  ctx.fillRect(0, 0, 512, 512);

  // Fine stone aggregate grain
  for (let i = 0; i < 6500; i++) {
    const x = (i * 73) % 512;
    const y = (i * 197 + ((i * 13) % 47)) % 512;
    const v = 54 + (i % 30);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Subtle tire wear tracks in both lanes
  const gradL = ctx.createLinearGradient(96, 0, 196, 0);
  gradL.addColorStop(0, 'rgba(20,22,26,0)');
  gradL.addColorStop(0.5, 'rgba(20,22,26,0.22)');
  gradL.addColorStop(1, 'rgba(20,22,26,0)');
  ctx.fillStyle = gradL;
  ctx.fillRect(96, 0, 100, 512);

  const gradR = ctx.createLinearGradient(316, 0, 416, 0);
  gradR.addColorStop(0, 'rgba(20,22,26,0)');
  gradR.addColorStop(0.5, 'rgba(20,22,26,0.22)');
  gradR.addColorStop(1, 'rgba(20,22,26,0)');
  ctx.fillStyle = gradR;
  ctx.fillRect(316, 0, 100, 512);

  // Crisp white outer shoulder lines
  ctx.fillStyle = '#e8e6de';
  ctx.fillRect(16, 0, 10, 512);
  ctx.fillRect(486, 0, 10, 512);

  // Classic Yemeni yellow dashed centerline
  ctx.fillStyle = '#ebb834';
  ctx.fillRect(250, 28, 12, 210);
  ctx.fillRect(250, 290, 12, 196);

  return configureRepeat(new THREE.CanvasTexture(c), 1, 1);
}

export function createSidewalkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#9e9a90';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#757168';
  ctx.lineWidth = 3;
  for (let y = 0; y < 256; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
    for (let x = (y % 128 === 0 ? 0 : 32); x < 256; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + 64);
      ctx.stroke();
    }
  }
  return configureRepeat(new THREE.CanvasTexture(c), 1, 1);
}

export function createUrbanCurbTexture(): THREE.CanvasTexture {
  // Alternating Yemeni Yellow & Black painted curbstone strip
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#efb922';
  ctx.fillRect(0, 0, 64, 128);
  ctx.fillStyle = '#1b1d22';
  ctx.fillRect(0, 128, 64, 128);
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(0, 124, 64, 4);
  ctx.fillRect(0, 252, 64, 4);
  return configureRepeat(new THREE.CanvasTexture(c), 1, 1);
}

export function createMountainTerrainTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  // Rich natural Ibb highland olive-green grass & terraced soil
  ctx.fillStyle = '#4c6838';
  ctx.fillRect(0, 0, 512, 512);

  for (let y = 0; y < 512; y += 16) {
    const shade = Math.sin(y * 0.08) * 14;
    ctx.fillStyle = `rgb(${Math.round(74 + shade)}, ${Math.round(102 + shade)}, ${Math.round(54 + shade * 0.7)})`;
    ctx.fillRect(0, y, 512, 16);
  }
  // Subtle rocky terrace stone bands
  for (let i = 0; i < 4000; i++) {
    const x = (i * 131) % 512;
    const y = (i * 257) % 512;
    const rock = i % 5 === 0;
    ctx.fillStyle = rock ? 'rgba(138, 128, 106, 0.35)' : 'rgba(42, 66, 30, 0.28)';
    ctx.fillRect(x, y, rock ? 5 : 3, 3);
  }
  return configureRepeat(new THREE.CanvasTexture(c), 1, 1);
}

export interface FacadePair {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

export function createYemeniFacadePair(
  style: 'yemeni_stone' | 'habash_basalt' | 'white_plaster' | 'hospital' | 'shopfront'
): FacadePair {
  const ca = document.createElement('canvas');
  ca.width = 512;
  ca.height = 512;
  const ctx = ca.getContext('2d')!;

  const ce = document.createElement('canvas');
  ce.width = 512;
  ce.height = 512;
  const ectx = ce.getContext('2d')!;
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, 512, 512);

  if (style === 'shopfront') {
    // Ground-floor stone masonry + 2 wide illuminated Yemeni commercial shop bays + wood door
    ctx.fillStyle = '#b49b76';
    ctx.fillRect(0, 0, 512, 512);
    for (let y = 0; y < 512; y += 28) {
      for (let x = 0; x < 512; x += 56) {
        const off = (y / 28) % 2 === 0 ? 0 : 28;
        ctx.fillStyle = (x + y) % 3 === 0 ? '#a68b65' : '#be9f76';
        ctx.fillRect((x + off) % 512, y, 52, 24);
      }
    }
    // White gypsum top lintel
    ctx.fillStyle = '#efe9da';
    ctx.fillRect(0, 0, 512, 24);

    // Two shop bays
    for (const sx of [28, 286]) {
      // Emerald signboard frame above shop window
      ctx.fillStyle = '#134d30';
      ctx.fillRect(sx, 44, 198, 56);
      ctx.strokeStyle = '#e5be58';
      ctx.lineWidth = 4;
      ctx.strokeRect(sx + 4, 48, 190, 48);

      // Lit shopfront glass display
      ctx.fillStyle = '#edd196';
      ctx.fillRect(sx + 6, 118, 186, 376);
      ctx.fillStyle = 'rgba(130, 96, 52, 0.25)';
      ctx.fillRect(sx + 10, 210, 178, 34);
      ctx.fillRect(sx + 10, 326, 178, 34);

      // Dark aluminum glass frame mullions
      ctx.strokeStyle = '#2b2d30';
      ctx.lineWidth = 7;
      ctx.strokeRect(sx + 6, 118, 186, 376);
      ctx.beginPath();
      ctx.moveTo(sx + 99, 118);
      ctx.lineTo(sx + 99, 494);
      ctx.stroke();

      // Night emission on shop glass + subtle sign glow
      ectx.fillStyle = '#ffcf78';
      ectx.fillRect(sx + 10, 122, 178, 368);
      ectx.fillStyle = '#2a6f4b';
      ectx.fillRect(sx + 4, 48, 190, 48);
    }

    // Wooden residential entrance door in middle
    ctx.fillStyle = '#5c3c22';
    ctx.fillRect(236, 196, 40, 300);
    ctx.strokeStyle = '#efe9da';
    ctx.lineWidth = 4;
    ctx.strokeRect(236, 196, 40, 300);
  } else {
    // 2-story Yemeni residential facade with 3 arched Qamariyah window bays per story
    const bgMap = {
      yemeni_stone: ['#c6ab7d', '#b89b6c', '#d2ba8e'],
      habash_basalt: ['#3b3d42', '#313338', '#464950'],
      white_plaster: ['#eae4d5', '#e2dbca', '#f2ede0'],
      hospital: ['#dde7ec', '#d3dfe6', '#e6eff3'],
    };
    const pal = bgMap[style];
    ctx.fillStyle = pal[0];
    ctx.fillRect(0, 0, 512, 512);

    // Stone masonry courses
    for (let y = 0; y < 512; y += 24) {
      for (let x = 0; x < 512; x += 48) {
        const off = (y / 24) % 2 === 0 ? 0 : 24;
        ctx.fillStyle = pal[(x / 48 + y / 24) % 3];
        ctx.fillRect((x + off) % 512, y, 45, 21);
      }
    }

    // Two Yemeni stories (y = 0..256 and 256..512)
    for (let row = 0; row < 2; row++) {
      const y0 = row * 256;
      // Traditional white gypsum sawtooth frieze band (حزام جص يمني)
      ctx.fillStyle = '#f3eee2';
      ctx.fillRect(0, y0, 512, 18);
      ctx.fillStyle = '#d8d0be';
      for (let tx = 0; tx < 512; tx += 24) {
        ctx.beginPath();
        ctx.moveTo(tx, y0 + 18);
        ctx.lineTo(tx + 12, y0 + 4);
        ctx.lineTo(tx + 24, y0 + 18);
        ctx.closePath();
        ctx.fill();
      }

      // 3 arched Qamariyah windows across each story
      const cols = [85, 256, 427];
      cols.forEach((cx, colIdx) => {
        const isLit = (row + colIdx) % 3 !== 1 || style === 'hospital';
        const archY = y0 + 82;
        const winTop = archY;
        const winW = 74;
        const winH = 118;

        // White gypsum outer arch & frame
        ctx.fillStyle = '#f6f2e8';
        ctx.beginPath();
        ctx.arc(cx, archY, winW / 2 + 8, Math.PI, 0);
        ctx.lineTo(cx + winW / 2 + 8, winTop + winH + 10);
        ctx.lineTo(cx - winW / 2 - 8, winTop + winH + 10);
        ctx.closePath();
        ctx.fill();

        // Stained-glass Qamariyah semicircle arch
        ctx.fillStyle = isLit
          ? style === 'hospital'
            ? '#8fe0f5'
            : '#e8ae3d'
          : '#2f4562';
        ctx.beginPath();
        ctx.arc(cx, archY, winW / 2 - 1, Math.PI, 0);
        ctx.closePath();
        ctx.fill();

        // Lower rectangular window glass
        ctx.fillStyle = isLit
          ? style === 'hospital'
            ? '#c9f0fa'
            : '#d4b16e'
          : '#223247';
        ctx.fillRect(cx - winW / 2 + 2, winTop + 4, winW - 4, winH - 6);

        // Dark wood muntin mullions
        ctx.strokeStyle = '#3f2a18';
        ctx.lineWidth = 5;
        ctx.strokeRect(cx - winW / 2 + 2, winTop + 4, winW - 4, winH - 6);
        ctx.beginPath();
        ctx.moveTo(cx, winTop + 4);
        ctx.lineTo(cx, winTop + winH - 2);
        ctx.moveTo(cx - winW / 2 + 2, winTop + winH * 0.5);
        ctx.lineTo(cx + winW / 2 - 2, winTop + winH * 0.5);
        ctx.stroke();

        // Iron balcony railing on center bay
        if (colIdx === 1) {
          ctx.fillStyle = '#1f2228';
          ctx.fillRect(cx - winW / 2 - 10, winTop + winH - 54, winW + 20, 5);
          for (let bx = cx - winW / 2 - 6; bx <= cx + winW / 2 + 6; bx += 11) {
            ctx.fillRect(bx, winTop + winH - 54, 3, 54);
          }
        }

        // Emissive mask ONLY inside lit windows (so night stone stays realistic dark!)
        if (isLit) {
          ectx.fillStyle = style === 'hospital' ? '#c8f5ff' : '#ffca6b';
          ectx.beginPath();
          ectx.arc(cx, archY, winW / 2 - 2, Math.PI, 0);
          ectx.closePath();
          ectx.fill();
          ectx.fillRect(cx - winW / 2 + 5, winTop + 7, winW - 10, winH - 12);
          ectx.strokeStyle = '#000000';
          ectx.lineWidth = 5;
          ectx.beginPath();
          ectx.moveTo(cx, winTop + 4);
          ectx.lineTo(cx, winTop + winH - 2);
          ectx.moveTo(cx - winW / 2 + 2, winTop + winH * 0.5);
          ectx.lineTo(cx + winW / 2 - 2, winTop + winH * 0.5);
          ectx.stroke();
        }
      });
    }
  }

  const map = configureRepeat(new THREE.CanvasTexture(ca), 1, 1);
  const emissiveMap = configureRepeat(new THREE.CanvasTexture(ce), 1, 1);
  return { map, emissiveMap };
}

export function makeArabicSignTexture(
  lines: string[],
  bgHex = '#0f472c',
  borderHex = '#e6be5a',
  textHex = '#fff8e1',
  width = 512,
  height = 144
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, width - 12, height - 12);

  ctx.fillStyle = textHex;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = 'rtl';

  const lineH = (height - 28) / lines.length;
  lines.forEach((line, idx) => {
    const fontSize = lines.length === 1 ? Math.min(44, Math.floor(height * 0.42)) : Math.floor(lineH * 0.54);
    ctx.font = `800 ${fontSize}px Cairo, sans-serif`;
    ctx.fillText(line, width / 2, 14 + lineH * (idx + 0.5), width - 42);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function createChevronTexture(symbol: '>>>' | '<<<'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#181a1f';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#f5c224';
  ctx.lineWidth = 8;
  ctx.strokeRect(5, 5, 246, 118);
  ctx.fillStyle = '#ffcf2b';
  ctx.font = '900 72px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(symbol, 128, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
