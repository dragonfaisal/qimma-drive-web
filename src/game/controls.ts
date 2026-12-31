/**
 * Rule 1 — 100% True Multi-Touch Input via PointerEvents (`pointerId` per finger):
 * Gas + Left/Right Steering + Horn work simultaneously with ZERO lockouts!
 * Also merges desktop Keyboard controls (WASD / Arrow keys / H / C / R / M).
 */

export type PadAction = 'left' | 'right' | 'gas' | 'brake' | 'horn';

export interface ControlState {
  throttle: number;
  brake: number;
  steer: number; // +1 = left, -1 = right
  horn: boolean;
}

export class MultiTouchControls {
  private pointerActions = new Map<number, PadAction>();
  private keyDown = new Set<string>();
  private pads = new Map<PadAction, HTMLElement>();
  private prevHorn = false;

  onFirstInteract?: () => void;
  onHornStart?: () => void;
  onCameraShortcut?: () => void;
  onResetShortcut?: () => void;
  onMuteShortcut?: () => void;
  onWeatherShortcut?: () => void;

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
      });

      const release = (e: PointerEvent) => {
        if (this.pointerActions.has(e.pointerId)) {
          this.pointerActions.delete(e.pointerId);
          this.refreshHighlights();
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
          if (e.clientX >= rect.left - 12 && e.clientX <= rect.right + 12 && e.clientY >= rect.top - 16 && e.clientY <= rect.bottom + 16) {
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
    bindPad('touch-horn', 'horn');

    // Keyboard support for desktop & Playwright verification
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.onFirstInteract?.();
      this.keyDown.add(e.code);
      if (!e.repeat) {
        if (e.code === 'KeyC') this.onCameraShortcut?.();
        else if (e.code === 'KeyR') this.onResetShortcut?.();
        else if (e.code === 'KeyM') this.onMuteShortcut?.();
        else if (e.code === 'KeyN') this.onWeatherShortcut?.();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keyDown.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.pointerActions.clear();
      this.keyDown.clear();
      this.refreshHighlights();
    });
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
    const brake = active.has('brake') || this.keyDown.has('ArrowDown') || this.keyDown.has('KeyS') || this.keyDown.has('Space');
    const horn = active.has('horn') || this.keyDown.has('KeyH');

    if (horn && !this.prevHorn) {
      this.onHornStart?.();
    }
    this.prevHorn = horn;

    return {
      throttle: gas ? 1 : 0,
      brake: brake ? 1 : 0,
      steer: (left ? 1 : 0) - (right ? 1 : 0),
      horn,
    };
  }
}
