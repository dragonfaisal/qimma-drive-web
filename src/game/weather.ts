import * as THREE from 'three';
import { WorldHandles } from '../world/worldBuilder';
import { PlayerController } from './playerController';

export type WeatherId = 'sunset' | 'night' | 'morning' | 'rain';

const WEATHER_ORDER: WeatherId[] = ['sunset', 'night', 'morning', 'rain'];

const WEATHER_LABELS_AR: Record<WeatherId, string> = {
  sunset: 'غروب إب',
  night: 'ليل وكشافات',
  morning: 'صباح إب',
  rain: 'مطر خفيف',
};

export class WeatherSystem {
  current: WeatherId = 'sunset'; // Default: Golden Ibb Sunset (غروب إب الذهبي)
  lampLightEnergy = 12;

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

    // Lightweight vertical gradient sky dome (ultra-cheap on mobile WebGL!)
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x283a66) },
        horizonColor: { value: new THREE.Color(0xe68446) },
        bottomColor: { value: new THREE.Color(0x4b3428) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPos;
        void main() {
          float h = vWorldPos.y;
          vec3 col = h >= 0.0
            ? mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.55))
            : mix(horizonColor, bottomColor, pow(clamp(-h, 0.0, 1.0), 0.6));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(950, 16, 12), this.skyMat);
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
    const rainMat = new THREE.LineBasicMaterial({ color: 0xc5daf0, transparent: true, opacity: 0.42 });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.rainLines.visible = false;
    this.rainLines.frustumCulled = false;
    scene.add(this.rainLines);
  }

  apply(id: WeatherId, world: WorldHandles, player: PlayerController): string {
    this.current = id;
    const isRain = id === 'rain';
    this.rainLines.visible = isRain;

    // Glossy wet asphalt during rain
    world.asphaltMat.roughness = isRain ? 0.28 : 0.86;
    world.asphaltMat.metalness = isRain ? 0.18 : 0.04;
    world.asphaltMat.color.setHex(isRain ? 0x9aa4b0 : 0xffffff);

    if (id === 'sunset') {
      // Default: Golden Ibb Sunset (غروب إب الذهبي — warm, vivid, crystal clear!)
      this.skyMat.uniforms.topColor.value.setHex(0x365285);
      this.skyMat.uniforms.horizonColor.value.setHex(0xf3a361);
      this.skyMat.uniforms.bottomColor.value.setHex(0x524634);
      this.scene.fog = new THREE.FogExp2(0xe2a270, 0.0017);
      this.hemiLight.color.setHex(0xffdfc0);
      this.hemiLight.groundColor.setHex(0x4b4a36);
      this.hemiLight.intensity = 1.05;
      this.sunLight.color.setHex(0xffbe78);
      this.sunLight.intensity = 2.05;
      this.sunLight.position.set(140, 56, -95);
      world.facadeMaterials.forEach((m) => (m.emissiveIntensity = 0.55));
      world.lampBulbMat.emissiveIntensity = 1.6;
      this.lampLightEnergy = 10;
      player.setHeadlights(true, false);
    } else if (id === 'night') {
      // Clear, inviting dark Yemeni Night with prominent headlights, streetlights & glowing windows!
      this.skyMat.uniforms.topColor.value.setHex(0x060b18);
      this.skyMat.uniforms.horizonColor.value.setHex(0x131d36);
      this.skyMat.uniforms.bottomColor.value.setHex(0x080c14);
      this.scene.fog = new THREE.FogExp2(0x10182b, 0.0026);
      this.hemiLight.color.setHex(0x506896);
      this.hemiLight.groundColor.setHex(0x121622);
      this.hemiLight.intensity = 0.34;
      this.sunLight.color.setHex(0x7d9bd6);
      this.sunLight.intensity = 0.36;
      this.sunLight.position.set(-90, 95, 80);
      world.facadeMaterials.forEach((m) => (m.emissiveIntensity = 1.95));
      world.lampBulbMat.emissiveIntensity = 3.8;
      this.lampLightEnergy = 28;
      player.setHeadlights(true, true);
    } else if (id === 'morning') {
      this.skyMat.uniforms.topColor.value.setHex(0x3576c4);
      this.skyMat.uniforms.horizonColor.value.setHex(0xbcdaf2);
      this.skyMat.uniforms.bottomColor.value.setHex(0x586b4f);
      this.scene.fog = new THREE.FogExp2(0xbcd6ea, 0.0016);
      this.hemiLight.color.setHex(0xd6ebff);
      this.hemiLight.groundColor.setHex(0x475c3a);
      this.hemiLight.intensity = 0.85;
      this.sunLight.color.setHex(0xfff4de);
      this.sunLight.intensity = 1.9;
      this.sunLight.position.set(85, 130, 65);
      world.facadeMaterials.forEach((m) => (m.emissiveIntensity = 0.05));
      world.lampBulbMat.emissiveIntensity = 0.15;
      this.lampLightEnergy = 0;
      player.setHeadlights(false, false);
    } else {
      // Light Ibb Mountain Rain (مطر خفيف)
      this.skyMat.uniforms.topColor.value.setHex(0x3f5062);
      this.skyMat.uniforms.horizonColor.value.setHex(0x7b8c9c);
      this.skyMat.uniforms.bottomColor.value.setHex(0x3c4740);
      this.scene.fog = new THREE.FogExp2(0x758594, 0.0036);
      this.hemiLight.color.setHex(0xa8bdd0);
      this.hemiLight.groundColor.setHex(0x364238);
      this.hemiLight.intensity = 0.72;
      this.sunLight.color.setHex(0xd4e2f0);
      this.sunLight.intensity = 1.05;
      this.sunLight.position.set(45, 110, -40);
      world.facadeMaterials.forEach((m) => (m.emissiveIntensity = 0.85));
      world.lampBulbMat.emissiveIntensity = 2.2;
      this.lampLightEnergy = 12;
      player.setHeadlights(true, false);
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
