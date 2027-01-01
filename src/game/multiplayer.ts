import * as THREE from 'three';
import { BuiltVehicle, createVehicleInstance } from './vehicleModels';
import { PlayerController } from './playerController';
import { makeArabicSignTexture } from '../world/textures';

interface RemotePeer {
  id: string;
  name: string;
  vehicle: BuiltVehicle;
  targetPos: THREE.Vector3;
  targetYaw: number;
  targetSteer: number;
  wheelSpin: number;
  isDemo?: boolean;
}

export class MultiplayerClient {
  readonly root = new THREE.Group();
  private ws: WebSocket | null = null;
  private peers = new Map<string, RemotePeer>();
  private syncAccum = 0;
  private demoPhase = 0;
  roomCode = '';

  onStatus?: (msg: string) => void;
  onRemoteHorn?: () => void;

  constructor() {
    this.root.name = 'MultiplayerPeers';
  }

  createRoom(relayUrl: string): string {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    this.joinRoom(code, relayUrl);
    return code;
  }

  joinRoom(code: string, relayUrl: string): void {
    this.disconnect();
    const cleanCode = code.replace(/\D/g, '').slice(0, 4);
    if (cleanCode.length !== 4) {
      this.onStatus?.('أدخل كود غرفة صحيح مكوّن من 4 أرقام (مثال 4829).');
      return;
    }
    this.roomCode = cleanCode;
    const base = relayUrl.endsWith('/') ? relayUrl : relayUrl + '/';
    const url = `${base}${cleanCode}?name=${encodeURIComponent('سائق إب')}`;
    this.onStatus?.(`جارٍ الاتصال بغرفة [${cleanCode}] عبر WebSocket...`);

    try {
      this.ws = new WebSocket(url);
      this.ws.onopen = () => {
        this.onStatus?.(`متصل بغرفة [${cleanCode}] — شارك الكود مع صديقك للقيادة سويًا!`);
      };
      this.ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.t === 'state' && msg.id && Array.isArray(msg.p)) {
            this.upsertPeer(msg.id, msg.name || 'صديق', msg.p[0], msg.p[1], msg.p[2], msg.y || 0, msg.st || 0, msg.ws || 0);
          } else if (msg.t === 'horn') {
            this.onRemoteHorn?.();
          } else if (msg.t === 'leave' && msg.id) {
            this.removePeer(msg.id);
          }
        } catch {
          // Ignore malformed relay packets
        }
      };
      this.ws.onerror = () => {
        this.onStatus?.(`تعذر الوصول لخادم Relay حالياً للغرفة [${cleanCode}] — يمكنك نشر worker.js على Cloudflare أو استخدام «تجربة صديق فوري».`);
      };
      this.ws.onclose = () => {
        if (this.roomCode === cleanCode) {
          this.ws = null;
        }
      };
    } catch {
      this.onStatus?.('رابط خادم WebSocket غير صالح.');
    }
  }

  spawnDemoFriend(player: PlayerController): void {
    this.removePeer('demo_faisal');
    const fx = -Math.sin(player.yaw);
    const fz = -Math.cos(player.yaw);
    const rx = Math.cos(player.yaw);
    const rz = -Math.sin(player.yaw);
    const px = player.pos.x - rx * 3.4 + fx * 6.5;
    const pz = player.pos.z - rz * 3.4 + fz * 6.5;
    const peer = this.upsertPeer('demo_faisal', 'فيصل — شاص أبيض (#4829)', px, player.pos.y, pz, player.yaw, 0, 0);
    peer.isDemo = true;
    this.onStatus?.('تم تفعيل صديق تجريبي (فيصل — شاص أبيض #4829) يقود بجانبك مباشرة!');
  }

  broadcastHorn(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ t: 'horn' }));
    }
  }

  disconnect(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    for (const id of [...this.peers.keys()]) {
      this.removePeer(id);
    }
    this.roomCode = '';
    this.onStatus?.('وضع اللعب الفردي — أنشئ غرفة أو أدخل كود صديقك للقيادة سويًا.');
  }

  private upsertPeer(
    id: string,
    name: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
    steer: number,
    wheelSpin: number
  ): RemotePeer {
    let peer = this.peers.get(id);
    if (!peer) {
      const vehicle = createVehicleInstance('shas_new', 0xf3f5f8, false, false);
      // Clean Arabic friend tag above friend's Shas
      const tex = makeArabicSignTexture([name], '#0d3b26', '#6ee8a8', '#ffffff', 440, 88);
      const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
      tag.position.set(0, 2.55, 0);
      tag.scale.set(3.4, 0.7, 1);
      vehicle.root.add(tag);
      vehicle.root.position.set(x, y, z);
      vehicle.root.rotation.y = yaw;
      this.root.add(vehicle.root);

      peer = {
        id,
        name,
        vehicle,
        targetPos: new THREE.Vector3(x, y, z),
        targetYaw: yaw,
        targetSteer: steer,
        wheelSpin,
      };
      this.peers.set(id, peer);
    }
    peer.targetPos.set(x, y, z);
    peer.targetYaw = yaw;
    peer.targetSteer = steer;
    peer.wheelSpin = wheelSpin;
    return peer;
  }

  private removePeer(id: string): void {
    const p = this.peers.get(id);
    if (!p) return;
    this.root.remove(p.vehicle.root);
    this.peers.delete(id);
  }

  update(dt: number, player: PlayerController): void {
    // 20 Hz state sync over WebSocket
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.syncAccum += dt;
      if (this.syncAccum >= 0.05) {
        this.syncAccum = 0;
        this.ws.send(
          JSON.stringify({
            t: 'state',
            p: [
              Math.round(player.pos.x * 100) / 100,
              Math.round(player.pos.y * 100) / 100,
              Math.round(player.pos.z * 100) / 100,
            ],
            y: Math.round(player.yaw * 1000) / 1000,
            st: Math.round(player.steerAngle * 100) / 100,
            ws: Math.round(player.wheelSpin * 100) / 100,
          })
        );
      }
    }

    const alpha = Math.min(1, dt * 12);
    this.demoPhase += dt;
    for (const peer of this.peers.values()) {
      if (peer.isDemo) {
        // Keep demo friend smoothly cruising beside/ahead of player!
        const fx = -Math.sin(player.yaw);
        const fz = -Math.cos(player.yaw);
        const rx = Math.cos(player.yaw);
        const rz = -Math.sin(player.yaw);
        const sway = Math.sin(this.demoPhase * 1.1) * 0.35;
        peer.targetPos.set(
          player.pos.x - rx * (3.4 + sway) + fx * 6.8,
          player.pos.y,
          player.pos.z - rz * (3.4 + sway) + fz * 6.8
        );
        peer.targetYaw = player.yaw;
        peer.wheelSpin = player.wheelSpin;
      }

      peer.vehicle.root.position.lerp(peer.targetPos, alpha);
      // Shortest-angle yaw interpolation
      let dy = peer.targetYaw - peer.vehicle.root.rotation.y;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      peer.vehicle.root.rotation.y += dy * alpha;
      for (const w of peer.vehicle.wheels) w.rotation.x = -peer.wheelSpin;
      for (const fp of peer.vehicle.frontPivots) fp.rotation.y = peer.targetSteer * 0.7;
    }
  }
}
