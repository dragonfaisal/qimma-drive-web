/**
 * Rule 1 — 100% True Multi-Touch Input via PointerEvents (`pointerId` per finger):
 * Gas + Brake/Reverse + Handbrake/Drift + Left/Right Steering + Horn work simultaneously with ZERO lockouts!
 * v7-web: Adds dedicated Handbrake/Drift button (`touch-drift` / Space) & 0ms direct pointerdown/pointerup callbacks for Horn & Brake!
 */

export type PadAction = 'left' | 'right' | 'gas' | 'brake' | 'drift' | 'horn';

export interface ControlState {
  throttle: number;
  brake: number;
  steer: number; // +1 = left, -1 = right
  handbrake: boolean;
  horn: boolean;
}

export class MultiTouchControls {
  private pointerActions = new Map<number, PadAction>();
  private keyDown = new Set<string>();
  private pads = new Map<PadAction, HTMLElement>();
  private currentHorn = false;

  onFirstInteract?: () => void;
  onHornStart?: () => void;
  onHornChange?: (active: boolean) => void;
  onBrakeDown?: () => void;
  onCameraShortcut?: () => void;
  onResetShortcut?: () => void;
  onMuteShortcut?: () => void;
  onWeatherShortcut?: () => void;
  onRepairShortcut?: () => void;
  onBeamShortcut?: () => void;

  constructor() {
    const bindPad = (id: string, action: PadAction) => {
      const el = document.getElementById(id);
      if (!el) return;
      this.pads.set(action, el);

      el.addEventListener('pointerdown', (e: PointerEvent) => {
        e.preventDefault();
        this.onFirstInteract?.();
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic pointer events in tests may skip pointer capture
        }
        this.pointerActions.set(e.pointerId, action);
        this.refreshHighlights();

        // 0ms immediate event dispatch (never wait for next animation frame!)
        if (action === 'brake') {
          this.onBrakeDown?.();
        } else if (action === 'horn') {
          this.syncHornImmediate();
        }
      });

      const release = (e: PointerEvent) => {
        if (this.pointerActions.has(e.pointerId)) {
          const prevAction = this.pointerActions.get(e.pointerId);
          this.pointerActions.delete(e.pointerId);
          this.refreshHighlights();
          if (prevAction === 'horn') {
            this.syncHornImmediate();
          }
        }
      };

      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('lostpointercapture', release);

      // Allow smooth thumb-sliding between Left & Right steering buttons!
      if (action === 'left' || action === 'right') {
        el.addEventListener('pointermove', (e: PointerEvent) => {
          if (!this.pointerActions.has(e.pointerId)) return;
          const other: PadAction = action === 'left' ? 'right' : 'left';
          const otherEl = this.pads.get(other);
          if (!otherEl) return;
          const rect = otherEl.getBoundingClientRect();
          if (
            e.clientX >= rect.left - 12 &&
            e.clientX <= rect.right + 12 &&
            e.clientY >= rect.top - 16 &&
            e.clientY <= rect.bottom + 16
          ) {
            this.pointerActions.set(e.pointerId, other);
            this.refreshHighlights();
          }
        });
      }
    };

    bindPad('touch-left', 'left');
    bindPad('touch-right', 'right');
    bindPad('touch-gas', 'gas');
    bindPad('touch-brake', 'brake');
    bindPad('touch-drift', 'drift');
    bindPad('touch-horn', 'horn');

    // Keyboard support for desktop & Playwright verification
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'Space') e.preventDefault();
      this.onFirstInteract?.();
      const wasDown = this.keyDown.has(e.code);
      this.keyDown.add(e.code);
      if (!e.repeat && !wasDown) {
        if (e.code === 'KeyC') this.onCameraShortcut?.();
        else if (e.code === 'KeyR') this.onResetShortcut?.();
        else if (e.code === 'KeyM') this.onMuteShortcut?.();
        else if (e.code === 'KeyN') this.onWeatherShortcut?.();
        else if (e.code === 'KeyF') this.onRepairShortcut?.();
        else if (e.code === 'KeyL') this.onBeamShortcut?.();
        else if (e.code === 'ArrowDown' || e.code === 'KeyS') this.onBrakeDown?.();
        else if (e.code === 'KeyH') this.syncHornImmediate();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keyDown.delete(e.code);
      if (e.code === 'KeyH') {
        this.syncHornImmediate();
      }
    });

    window.addEventListener('blur', () => {
      this.pointerActions.clear();
      this.keyDown.clear();
      this.refreshHighlights();
      this.syncHornImmediate();
    });
  }

  private syncHornImmediate(): void {
    const active = new Set<PadAction>(this.pointerActions.values());
    const hornNow = active.has('horn') || this.keyDown.has('KeyH');
    if (hornNow !== this.currentHorn) {
      this.currentHorn = hornNow;
      if (hornNow) this.onHornStart?.();
      this.onHornChange?.(hornNow);
    }
  }

  private refreshHighlights(): void {
    const active = new Set<PadAction>(this.pointerActions.values());
    for (const [act, el] of this.pads.entries()) {
      el.classList.toggle('is-active', active.has(act));
    }
  }

  getState(): ControlState {
    const active = new Set<PadAction>(this.pointerActions.values());
    const left = active.has('left') || this.keyDown.has('ArrowLeft') || this.keyDown.has('KeyA');
    const right = active.has('right') || this.keyDown.has('ArrowRight') || this.keyDown.has('KeyD');
    const gas = active.has('gas') || this.keyDown.has('ArrowUp') || this.keyDown.has('KeyW');
    const brake = active.has('brake') || this.keyDown.has('ArrowDown') || this.keyDown.has('KeyS');
    const handbrake = active.has('drift') || this.keyDown.has('Space');
    const horn = active.has('horn') || this.keyDown.has('KeyH');

    if (horn !== this.currentHorn) {
      this.currentHorn = horn;
      if (horn) this.onHornStart?.();
      this.onHornChange?.(horn);
    }

    return {
      throttle: gas ? 1 : 0,
      brake: brake ? 1 : 0,
      steer: (left ? 1 : 0) - (right ? 1 : 0),
      handbrake,
      horn,
    };
  }
}
