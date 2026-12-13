import type { KartInput } from '../sim/kartPhysics';

/** How the left thumb steers on a touch screen. */
export type SteerMode = 'floating' | 'fixed' | 'dpad';
export type StickSize = 'small' | 'medium' | 'large';

/** Joystick diameter (px) and how far the knob travels for full lock. */
export const STICK_SIZES: Record<StickSize, { size: number; range: number }> = {
  small: { size: 96, range: 44 },
  medium: { size: 124, range: 56 },
  large: { size: 156, range: 70 },
};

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
  private touchItem = false;
  private touchLook = false;
  private dpadLeft = false;
  private dpadRight = false;
  private steerMode: SteerMode = 'floating';
  private range = STICK_SIZES.medium.range;
  private root: HTMLElement | null = null;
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
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (!e.repeat) this.onPause?.();
        return;
      }
      if (e.code === 'KeyR' && !e.repeat) {
        this.onRestart?.();
        return;
      }
      if (!e.repeat && (e.code === 'KeyW' || e.code === 'ArrowUp')) this.onAccelPress?.();
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.clear());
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
    const keyItem = k.has('KeyE') || k.has('Enter');

    if (this.touchActive) {
      const dpad = (this.dpadRight ? 1 : 0) - (this.dpadLeft ? 1 : 0);
      const touchSteer = this.steerMode === 'dpad' ? dpad : this.touchSteer;
      return {
        throttle: this.touchBrake || keyBrake ? 0 : 1,
        brake: this.touchBrake || keyBrake ? 1 : 0,
        steer: Math.abs(touchSteer) > Math.abs(keySteer) ? touchSteer : keySteer,
        drift: this.touchDrift || keyDrift,
        item: this.touchItem || keyItem,
      };
    }
    return { throttle: keyThrottle, brake: keyBrake, steer: keySteer, drift: keyDrift, item: keyItem };
  }

  /** Held to look behind (C on a keyboard, LOOK on touch). View only: not part of the race input. */
  get lookBack(): boolean {
    return this.touchLook || this.keys.has('KeyC');
  }

  clear() {
    this.keys.clear();
    this.touchSteer = 0;
    this.touchDrift = false;
    this.touchBrake = false;
    this.touchItem = false;
    this.touchLook = false;
    this.dpadLeft = false;
    this.dpadRight = false;
    this.root?.querySelectorAll('.pressed').forEach((el) => el.classList.remove('pressed'));
    this.root?.querySelector('.stick')?.dispatchEvent(new Event('reset'));
  }

  /** Steering style and joystick size from the settings. */
  configureTouch(mode: SteerMode, size: StickSize) {
    this.steerMode = mode;
    const s = STICK_SIZES[size] ?? STICK_SIZES.medium;
    this.range = s.range;
    if (this.root) {
      this.root.dataset.steer = mode;
      this.root.style.setProperty('--stick', `${s.size}px`);
    }
    this.clear();
  }

  /** Wire up the on-screen controls in #touch. */
  attachTouch(root: HTMLElement) {
    this.root = root;
    const stick = root.querySelector<HTMLElement>('.stick')!;
    const knob = root.querySelector<HTMLElement>('.stick-knob')!;
    const steerZone = root.querySelector<HTMLElement>('.steer-zone')!;
    const button = (name: string) => root.querySelector<HTMLElement>(`[data-touch="${name}"]`)!;

    let steerPointer: number | null = null;
    let originX = 0;
    const resetStick = () => {
      steerPointer = null;
      this.touchSteer = 0;
      // back to its resting place, where the faded "ghost" stick shows
      // new players where to put their thumb
      stick.style.left = '';
      stick.style.top = '';
      stick.classList.remove('active');
      knob.style.transform = 'translate(-50%, -50%)';
    };
    stick.addEventListener('reset', resetStick);
    steerZone.addEventListener('pointerdown', (e) => {
      if (steerPointer !== null || this.steerMode === 'dpad') return;
      steerPointer = e.pointerId;
      steerZone.setPointerCapture(e.pointerId);
      root.classList.add('used');
      if (this.steerMode === 'floating') {
        // the stick jumps to wherever the thumb lands
        const rect = steerZone.getBoundingClientRect();
        stick.style.left = `${e.clientX - rect.left}px`;
        stick.style.top = `${e.clientY - rect.top}px`;
        originX = e.clientX;
      } else {
        // fixed: steer relative to the stick's centre, wherever you touch
        const r = stick.getBoundingClientRect();
        originX = r.left + r.width / 2;
      }
      stick.classList.add('active');
      this.steerTo(e.clientX - originX, knob);
    });
    steerZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== steerPointer) return;
      this.steerTo(e.clientX - originX, knob);
    });
    const endSteer = (e: PointerEvent) => {
      if (e.pointerId === steerPointer) resetStick();
    };
    steerZone.addEventListener('pointerup', endSteer);
    steerZone.addEventListener('pointercancel', endSteer);

    const holdButton = (el: HTMLElement, set: (v: boolean) => void) => {
      el.addEventListener('pointerdown', (e) => {
        el.setPointerCapture(e.pointerId);
        el.classList.add('pressed');
        root.classList.add('used');
        set(true);
      });
      const up = () => {
        el.classList.remove('pressed');
        set(false);
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    holdButton(button('drift'), (v) => (this.touchDrift = v));
    holdButton(button('brake'), (v) => (this.touchBrake = v));
    holdButton(button('item'), (v) => (this.touchItem = v));
    holdButton(button('look'), (v) => (this.touchLook = v));
    holdButton(button('left'), (v) => (this.dpadLeft = v));
    holdButton(button('right'), (v) => (this.dpadRight = v));
  }

  private steerTo(dxPx: number, knob: HTMLElement) {
    const range = this.range;
    const dx = Math.max(-range, Math.min(range, dxPx));
    // a small dead zone, then a slightly curved response for fine control
    const raw = dx / range;
    const dead = Math.abs(raw) < 0.08 ? 0 : raw;
    this.touchSteer = Math.sign(dead) * Math.pow(Math.abs(dead), 1.3);
    knob.style.transform = `translate(calc(-50% + ${dx}px), -50%)`;
  }
}

/** A phone or tablet, where touch is the main way to play. */
export function isPrimaryTouch(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
}

export function isTouchDevice(): boolean {
  return window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}
