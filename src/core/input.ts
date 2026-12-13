import type { KartInput } from '../sim/kartPhysics';

/**
 * Keyboard (WASD + Space) and on-screen touch controls, merged into one
 * KartInput. On touch screens the kart accelerates on its own, so a phone
 * player only has to steer, drift and brake.
 */
export class Input {
  private keys = new Set<string>();
  private touchSteer = 0;
  private touchDrift = false;
  private touchBrake = false;
  /**
   * True when the player is using the touch controls: the kart then
   * accelerates on its own. Starts on for phones/tablets, and follows whichever
   * input was used last (touch-screen laptops can use either).
   */
  touchActive = isPrimaryTouch();
  onPause: (() => void) | null = null;
  /**
   * A fresh press of accelerate, or a tap/click anywhere on the race view.
   * Used for the rocket start, where on a phone (which accelerates by
   * itself) a tap is the "press".
   */
  onAccelPress: (() => void) | null = null;
  onRestart: (() => void) | null = null;

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      this.touchActive = false;
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (!e.repeat) this.onPause?.();
        return;
      }
      if (e.code === 'KeyR' && !e.repeat) {
        this.onRestart?.();
        return;
      }
      // A focused menu control keeps Space, Enter and the arrow keys (press a
      // button, move through a radio group). The HUD's pause button doesn't:
      // in a race those keys drive.
      if (MENU_KEYS.test(e.code) && onMenuControl(e.target)) return;
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault(); // no page scrolling
      if (!e.repeat && (e.code === 'KeyW' || e.code === 'ArrowUp')) this.onAccelPress?.();
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') this.touchActive = true;
      const t = e.target as HTMLElement | null;
      // taps on the race view or the touch controls; not on menus or pause
      if (t && (t.id === 'scene' || t.closest('#touch'))) this.onAccelPress?.();
    }, { capture: true });
  }

  read(): KartInput {
    const k = this.keys;
    const left = k.has('KeyA') || k.has('ArrowLeft');
    const right = k.has('KeyD') || k.has('ArrowRight');
    const keySteer = (right ? 1 : 0) - (left ? 1 : 0);
    const keyThrottle = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
    const keyBrake = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
    const keyDrift = k.has('Space') || k.has('ShiftLeft') || k.has('ShiftRight');

    if (this.touchActive) {
      return {
        throttle: this.touchBrake || keyBrake ? 0 : 1,
        brake: this.touchBrake || keyBrake ? 1 : 0,
        steer: Math.abs(this.touchSteer) > Math.abs(keySteer) ? this.touchSteer : keySteer,
        drift: this.touchDrift || keyDrift,
      };
    }
    return { throttle: keyThrottle, brake: keyBrake, steer: keySteer, drift: keyDrift };
  }

  clear() {
    this.keys.clear();
    this.touchSteer = 0;
    this.touchDrift = false;
    this.touchBrake = false;
  }

  /** Wire up the on-screen controls in #touch. */
  attachTouch(root: HTMLElement) {
    const stick = root.querySelector<HTMLElement>('.stick')!;
    const knob = root.querySelector<HTMLElement>('.stick-knob')!;
    const steerZone = root.querySelector<HTMLElement>('.steer-zone')!;
    const driftBtn = root.querySelector<HTMLElement>('[data-touch="drift"]')!;
    const brakeBtn = root.querySelector<HTMLElement>('[data-touch="brake"]')!;
    const RANGE = 55;

    let steerPointer: number | null = null;
    let originX = 0;
    steerZone.addEventListener('pointerdown', (e) => {
      if (steerPointer !== null) return;
      steerPointer = e.pointerId;
      steerZone.setPointerCapture(e.pointerId);
      originX = e.clientX;
      const rect = steerZone.getBoundingClientRect();
      stick.style.left = `${e.clientX - rect.left}px`;
      stick.style.top = `${e.clientY - rect.top}px`;
      stick.classList.add('active');
      knob.style.transform = 'translate(-50%, -50%)';
    });
    steerZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== steerPointer) return;
      const dx = Math.max(-RANGE, Math.min(RANGE, e.clientX - originX));
      // a small dead zone, then a slightly curved response for fine control
      const raw = dx / RANGE;
      const dead = Math.abs(raw) < 0.08 ? 0 : raw;
      this.touchSteer = Math.sign(dead) * Math.pow(Math.abs(dead), 1.3);
      knob.style.transform = `translate(calc(-50% + ${dx}px), -50%)`;
    });
    const endSteer = (e: PointerEvent) => {
      if (e.pointerId !== steerPointer) return;
      steerPointer = null;
      this.touchSteer = 0;
      stick.classList.remove('active');
      knob.style.transform = 'translate(-50%, -50%)';
    };
    steerZone.addEventListener('pointerup', endSteer);
    steerZone.addEventListener('pointercancel', endSteer);

    const holdButton = (el: HTMLElement, set: (v: boolean) => void) => {
      el.addEventListener('pointerdown', (e) => {
        el.setPointerCapture(e.pointerId);
        el.classList.add('pressed');
        set(true);
      });
      const up = () => {
        el.classList.remove('pressed');
        set(false);
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    };
    holdButton(driftBtn, (v) => (this.touchDrift = v));
    holdButton(brakeBtn, (v) => (this.touchBrake = v));
  }
}

/** A phone or tablet, where touch is the main way to play. */
export function isPrimaryTouch(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
}

export function isTouchDevice(): boolean {
  return window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}

const MENU_KEYS = /^(Space|Enter|NumpadEnter|Arrow\w+)$/;

/** A visible button, radio or link outside the race HUD. */
function onMenuControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const control = target.closest<HTMLElement>('button, [role="radio"], a');
  return !!control && !control.closest('#hud, #touch') && control.offsetParent !== null;
}
