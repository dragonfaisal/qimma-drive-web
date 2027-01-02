import * as THREE from 'three';
import { WorldHandles } from '../world/worldBuilder';
import { PlayerController } from './playerController';

export type WeatherId = 'sunset' | 'night' | 'morning' | 'rain';

const WEATHER_ORDER: WeatherId[] = ['sunset', 'night', 'morning', 'rain'];

// Clean 1-word + icon labels (ZERO filler slogans!)
const WEATHER_LABELS_AR: Record<WeatherId, string> = {
  sunset: '🌅 غروب',
  night: '🌙 ليل',
  morning: '☀️ نهار',
  rain: '🌧️ مطر',
};

export class WeatherSystem {
  current: WeatherId = 'sunset';
  lampLightEnergy = 14;

  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private skyMat: THREE.ShaderMaterial;
  private skyDome: THREE.Mesh;
  private rainLines: THREE.LineSegments;
  private rainPositions: Float32Array;
  private rainCount = 260;

  constructor(private scene: THREE.Scene) {
    this.hemiLight = new THREE.HemisphereLight(0xffcba0, 0x3b3526, 0.72);
    scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffaa62, 1.85);
    this.sunLight.position.set(120, 48, -90);
    scene.add(this.sunLight);

    // Atmospheric Sky Dome Shader with soft glowing Sun/Moon disc & horizon scattering band!
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x23447c) },
        midColor: { value: new THREE.Color(0x885c74) },
        horizonColor: { value: new THREE.Color(0xf6a45c) },
        bottomColor: { value: new THREE.Color(0x2c4224) },
        sunDir: { value: new THREE.Vector3(0.68, 0.24, -0.68).normalize() },
        sunColor: { value: new THREE.Color(0xffe6a8) },
        sunIntensity: { value: 1.0 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        uniform vec3 bottomColor;
        uniform vec3 sunDir;
        uniform vec3 sunColor;
        uniform float sunIntensity;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col;
          if (h >= 0.0) {
            float t1 = smoothstep(0.0, 0.26, h);
            float t2 = pow(clamp((h - 0.12) / 0.88, 0.0, 1.0), 0.72);
            col = mix(horizonColor, midColor, t1);
            col = mix(col, topColor, t2);
          } else {
            col = mix(horizonColor, bottomColor, pow(clamp(-h, 0.0, 1.0), 0.55));
          }
          // Soft Sun/Moon disc + atmospheric horizon halo
          float sunDot = max(dot(d, normalize(sunDir)), 0.0);
          float halo = pow(sunDot, 7.0) * 0.32 * sunIntensity;
          float core = smoothstep(0.9965, 0.9994, sunDot) * 0.92 * sunIntensity;
          col += sunColor * (halo + core);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(950, 20, 14), this.skyMat);
    scene.add(this.skyDome);

    // Lightweight Rain Streaks (visible only in 'rain' mode)
    this.rainPositions = new Float32Array(this.rainCount * 6);
    for (let i = 0; i < this.rainCount; i++) {
      const rx = (Math.random() - 0.5) * 44;
      const ry = Math.random() * 24;
      const rz = (Math.random() - 0.5) * 44;
      this.rainPositions[i * 6] = rx;
      this.rainPositions[i * 6 + 1] = ry;
      this.rainPositions[i * 6 + 2] = rz;
      this.rainPositions[i * 6 + 3] = rx - 0.12;
      this.rainPositions[i * 6 + 4] = ry - 0.9;
      this.rainPositions[i * 6 + 5] = rz;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    const rainMat = new THREE.LineBasicMaterial({ color: 0xc8dff4, transparent: true, opacity: 0.44 });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.rainLines.visible = false;
    this.rainLines.frustumCulled = false;
    scene.add(this.rainLines);
  }

  apply(id: WeatherId, world: WorldHandles, player: PlayerController): string {
    this.current = id;
    const isRain = id === 'rain';
    const isNight = id === 'night';
    this.rainLines.visible = isRain;

    // Dynamic Asphalt PBR response:
    // - Rain: glossy mirror-wet reflective asphalt catching headlights, brake lights & Qamariyah buildings!
    // - Night: crisp cracked tarmac micro-specular & deep normal relief catching LED beams!
    // - Day/Sunset: natural dry urban asphalt
    world.asphaltMat.roughness = isRain ? 0.11 : isNight ? 0.46 : 0.78;
    world.asphaltMat.metalness = isRain ? 0.36 : isNight ? 0.16 : 0.06;
    world.asphaltMat.envMapIntensity = isRain ? 2.6 : isNight ? 1.15 : 1.0;
    world.asphaltMat.normalScale.set(
      isNight ? 1.75 : isRain ? 0.75 : 1.1,
      isNight ? 1.75 : isRain ? 0.75 : 1.1
    );
    world.asphaltMat.color.setHex(isRain ? 0x7c8ea0 : 0xffffff);

    if (id === 'sunset') {
      this.skyMat.uniforms.topColor.value.setHex(0x23447c);
      this.skyMat.uniforms.midColor.value.setHex(0x9a6370);
      this.skyMat.uniforms.horizonColor.value.setHex(0xf6a65d);
      this.skyMat.uniforms.bottomColor.value.setHex(0x2c4224);
      this.skyMat.uniforms.sunDir.value.set(0.68, 0.22, -0.68).normalize();
      this.skyMat.uniforms.sunColor.value.setHex(0xffe4a0);
      this.skyMat.uniforms.sunIntensity.value = 1.05;
      this.scene.fog = new THREE.FogExp2(0xdca87c, 0.00135);
      this.hemiLight.color.setHex(0xffe5c8);
      this.hemiLight.groundColor.setHex(0x2c5226);
      this.hemiLight.intensity = 1.15;
      this.sunLight.color.setHex(0xffc988);
      this.sunLight.intensity = 2.05;
      this.sunLight.position.set(140, 56, -95);
      world.facadeMaterials.forEach((m) => (m.emissiveIntensity = 0.50));
      world.lampBulbMat.emissiveIntensity = 1.6;
      this.lampLightEnergy = 11;
      player.setHeadlights(true, false);
    } else if (id === 'night') {
      // True high-contrast Yemeni mountain night: dark distant asphalt so twin LED/Halogen beams + golden streetlamp halos shine vividly!
      this.skyMat.uniforms.topColor.value.setHex(0x02040a);
      this.skyMat.uniforms.midColor.value.setHex(0x040814);
      this.skyMat.uniforms.horizonColor.value.setHex(0x091122);
      this.skyMat.uniforms.bottomColor.value.setHex(0x03060b);
      this.skyMat.uniforms.sunDir.value.set(-0.52, 0.58, 0.62).normalize();
      this.skyMat.uniforms.sunColor.value.setHex(0xc8dcff);
      this.skyMat.uniforms.sunIntensity.value = 0.36;
      this.scene.fog = new THREE.FogExp2(0x04070e, 0.0025);
      this.hemiLight.color.setHex(0x223254);
      this.hemiLight.groundColor.setHex(0x030507);
      this.hemiLight.intensity = 0.11;
      this.sunLight.color.setHex(0x5c7ab8);
      this.sunLight.intensity = 0.10;
      this.sunLight.position.set(-90, 95, 80);
      world.facadeMaterials.forEach((m) => (m.emissiveIntensity = 2.15));
      world.lampBulbMat.emissiveIntensity = 3.8;
      this.lampLightEnergy = 28;
      player.setHeadlights(true, true);
    } else if (id === 'morning') {
      this.skyMat.uniforms.topColor.value.setHex(0x236ec8);
      this.skyMat.uniforms.midColor.value.setHex(0x6eb3ea);
      this.skyMat.uniforms.horizonColor.value.setHex(0xcce8fa);
      this.skyMat.uniforms.bottomColor.value.setHex(0x36602e);
      this.skyMat.uniforms.sunDir.value.set(0.45, 0.78, 0.42).normalize();
      this.skyMat.uniforms.sunColor.value.setHex(0xfffbe6);
      this.skyMat.uniforms.sunIntensity.value = 0.95;
      this.scene.fog = new THREE.FogExp2(0xc4dff2, 0.00125);
      this.hemiLight.color.setHex(0xdcf0ff);
      this.hemiLight.groundColor.setHex(0x325e2c);
      this.hemiLight.intensity = 0.98;
      this.sunLight.color.setHex(0xfff6e2);
      this.sunLight.intensity = 2.0;
      this.sunLight.position.set(85, 130, 65);
      world.facadeMaterials.forEach((m) => (m.emissiveIntensity = 0.05));
      world.lampBulbMat.emissiveIntensity = 0.15;
      this.lampLightEnergy = 0;
      player.setHeadlights(false, false);
    } else {
      // Mountain Rain with mirror-wet glossy asphalt, vivid headlight & taillight tarmac reflections & misty ridges!
      this.skyMat.uniforms.topColor.value.setHex(0x1f2e3c);
      this.skyMat.uniforms.midColor.value.setHex(0x3b4d5e);
      this.skyMat.uniforms.horizonColor.value.setHex(0x647888);
      this.skyMat.uniforms.bottomColor.value.setHex(0x1c2f1f);
      this.skyMat.uniforms.sunDir.value.set(0.3, 0.7, -0.4).normalize();
      this.skyMat.uniforms.sunColor.value.setHex(0xc8d8e6);
      this.skyMat.uniforms.sunIntensity.value = 0.22;
      this.scene.fog = new THREE.FogExp2(0x526574, 0.0030);
      this.hemiLight.color.setHex(0x90a9bc);
      this.hemiLight.groundColor.setHex(0x1b2c1d);
      this.hemiLight.intensity = 0.62;
      this.sunLight.color.setHex(0xc4d8ea);
      this.sunLight.intensity = 0.85;
      this.sunLight.position.set(45, 110, -40);
      world.facadeMaterials.forEach((m) => (m.emissiveIntensity = 1.45));
      world.lampBulbMat.emissiveIntensity = 3.0;
      this.lampLightEnergy = 22;
      player.setHeadlights(true, true);
    }

    return WEATHER_LABELS_AR[id];
  }

  cycle(world: WorldHandles, player: PlayerController): string {
    const next = WEATHER_ORDER[(WEATHER_ORDER.indexOf(this.current) + 1) % WEATHER_ORDER.length];
    return this.apply(next, world, player);
  }

  update(playerPos: THREE.Vector3, dt: number): void {
    this.skyDome.position.copy(playerPos);
    if (this.rainLines.visible) {
      this.rainLines.position.set(playerPos.x, playerPos.y, playerPos.z);
      const posAttr = this.rainLines.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < this.rainCount; i++) {
        let y = this.rainPositions[i * 6 + 1] - 26 * dt;
        if (y < -1) y += 24;
        this.rainPositions[i * 6 + 1] = y;
        this.rainPositions[i * 6 + 4] = y - 0.9;
      }
      posAttr.needsUpdate = true;
    }
  }
}
