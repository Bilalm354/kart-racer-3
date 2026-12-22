import type { KartInput } from '../sim/kartPhysics';

/** How the left thumb steers on a touch screen. */
export type SteerMode = 'floating' | 'fixed';

/** Joystick diameter (px) and how far the knob travels for full lock. One size, large. */
const STICK = { size: 156, range: 70 };

/**
 * Keyboard controls. Right hand on the arrows drives; the left hand rests
 * on the home row for everything else (Space under the thumb).
 */
const KEYS = {
  accel: ['ArrowUp'],
  brake: ['ArrowDown'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  drift: ['Space'],
  // Shift is the usual nitro key in PC racers; D is the home-row spare
  boost: ['ShiftLeft', 'ShiftRight', 'KeyD'],
  lookBack: ['KeyA'],
} as const;

const held = (keys: Set<string>, codes: readonly string[]) => codes.some((c) => keys.has(c));

/**
 * Keyboard (arrows + Space + home row) and on-screen touch controls, merged into one
 * KartInput. The kart always accelerates on its own, so a player only has to
 * steer, drift and brake (↑ still works, it just changes nothing).
 */
export class Input {
  private keys = new Set<string>();
  private touchSteer = 0;
  private touchDrift = false;
  private touchBrake = false;
  private brakeAlways = false;
  private brakePopped = false;
  private touchItem = false;
  private touchLook = false;
  private steerMode: SteerMode = 'fixed';
  private range = STICK.range;
  private root: HTMLElement | null = null;
  /**
   * True when the player is using the touch controls (which prompts and
   * buttons to show). Starts on for phones/tablets, and follows whichever
   * input was used last (touch-screen laptops can use either).
   */
  touchActive = isPrimaryTouch();
  onPause: (() => void) | null = null;
  /**
   * A fresh press of boost (Shift / D, or the BOOST button). Used for the
   * rocket start: press boost right on GO.
   */
  onStartPress: (() => void) | null = null;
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
      if (!e.repeat && (KEYS.boost as readonly string[]).includes(e.code)) this.onStartPress?.();
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.clear());
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') this.touchActive = true;
      const t = e.target as HTMLElement | null;
      if (t?.closest('[data-touch="item"]')) this.onStartPress?.();
    }, { capture: true });
  }

  read(): KartInput {
    const k = this.keys;
    const keySteer = (held(k, KEYS.right) ? 1 : 0) - (held(k, KEYS.left) ? 1 : 0);
    const keyBrake = held(k, KEYS.brake) ? 1 : 0;
    const keyDrift = held(k, KEYS.drift);
    const keyItem = held(k, KEYS.boost);

    if (this.touchActive) {
      const touchSteer = this.touchSteer;
      return {
        throttle: this.touchBrake || keyBrake ? 0 : 1,
        brake: this.touchBrake || keyBrake ? 1 : 0,
        steer: Math.abs(touchSteer) > Math.abs(keySteer) ? touchSteer : keySteer,
        drift: this.touchDrift || keyDrift,
        item: this.touchItem || keyItem,
      };
    }
    // the kart accelerates on its own with a keyboard too: ↓ brakes (and reverses)
    return { throttle: keyBrake ? 0 : 1, brake: keyBrake, steer: keySteer, drift: keyDrift, item: keyItem };
  }

  /** Held to look behind (A on a keyboard, LOOK BACK on touch). View only: not part of the race input. */
  get lookBack(): boolean {
    return this.touchLook || held(this.keys, KEYS.lookBack);
  }

  clear() {
    this.keys.clear();
    this.touchSteer = 0;
    this.touchDrift = false;
    this.touchBrake = false;
    this.touchItem = false;
    this.touchLook = false;
    this.root?.querySelectorAll('.pressed').forEach((el) => el.classList.remove('pressed'));
    this.root?.querySelector('.stick')?.dispatchEvent(new Event('reset'));
  }

  /** Steering style from the settings. */
  /** The touch stick's diameter (ui/touchLayout.ts): its throw scales with it. */
  setStickSize(px: number) {
    this.range = px * (STICK.range / STICK.size);
  }

  /** Show or hide the BRAKE touch button for good (Settings). */
  showBrake(on: boolean) {
    this.brakeAlways = on;
    this.applyBrake();
  }

  /** Stuck on a wall: BRAKE pops up (in LOOK BACK's place) even when Settings hides it. */
  popBrake(on: boolean) {
    if (on === this.brakePopped) return;
    this.brakePopped = on;
    this.applyBrake();
  }

  /** BRAKE is held on screen */
  get brakeHeld(): boolean {
    return this.touchBrake;
  }

  private applyBrake() {
    const on = this.brakeAlways || this.brakePopped;
    this.root?.querySelector('[data-touch="brake"]')?.classList.toggle('hidden', !on);
    this.root?.classList.toggle('brake-pop', this.brakePopped && !this.brakeAlways);
    if (!on) this.touchBrake = false;
  }

  /** Put someone else's hands on the on-screen controls (the driving school's demo); null takes them off. Looks only. */
  showHands(h: { steer: number; drift: boolean; boost: boolean } | null) {
    const root = this.root;
    if (!root) return;
    root.classList.toggle('demo', !!h);
    root.querySelector('[data-touch="drift"]')?.classList.toggle('pressed', !!h?.drift);
    root.querySelector('[data-touch="item"]')?.classList.toggle('pressed', !!h?.boost);
    if (!h) {
      root.querySelector('.stick')?.dispatchEvent(new Event('reset'));
      return;
    }
    root.querySelector('.stick')?.classList.add('active');
    const knob = root.querySelector<HTMLElement>('.stick-knob');
    if (knob) knob.style.transform = `translate(calc(-50% + ${(h.steer * this.range).toFixed(1)}px), -50%)`;
  }

  configureTouch(mode: SteerMode) {
    this.steerMode = mode;
    if (this.root) this.root.dataset.steer = mode;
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
      if (steerPointer !== null) return;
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
  }

  private steerTo(dxPx: number, knob: HTMLElement) {
    const range = this.range;
    const dx = Math.max(-range, Math.min(range, dxPx));
    // a small dead zone, then a slightly curved response for fine control
    // full lock at 85% of the throw, so a hard push really is full lock (tight drifts need it)
    const raw = Math.max(-1, Math.min(1, dx / (range * 0.85)));
    const dead = Math.abs(raw) < 0.08 ? 0 : raw;
    this.touchSteer = Math.sign(dead) * Math.pow(Math.abs(dead), 1.3);
    knob.style.transform = `translate(calc(-50% + ${dx}px), -50%)`;
  }
}

/** A phone or tablet, where touch is the main way to play. */
function isPrimaryTouch(): boolean {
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
