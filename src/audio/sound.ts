import { Music, type MusicTheme } from './music';

export type SoundGroup = 'music' | 'engine' | 'effects';
export type BoostLevel = 1 | 2 | 3;
export type BoostSource = 'drift' | 'pad' | 'item' | 'start';

const MASTER = 0.55;

/** True when lap distance `s` falls inside a scenery arch/tunnel span [from, to]. */
export function isInTunnel(s: number, trackLength: number, arches?: readonly [number, number]): boolean {
  if (!arches || trackLength <= 0) return false;
  const u = ((s / trackLength) % 1 + 1) % 1;
  const [from, to] = arches;
  return from <= to ? u >= from && u <= to : u >= from || u <= to;
}

/**
 * All sound is synthesised with the Web Audio API: no audio files to load or
 * license. The context can only start after a user gesture, so call
 * `unlock()` from a click/tap handler.
 *
 * Three groups, each with its own volume: music, engine (motor and tyre
 * skid), and effects (everything else). Mute silences the master only, so
 * the volumes are kept.
 */
export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly buses = new Map<SoundGroup, GainNode>();
  private readonly volumes: Record<SoundGroup, number> = { music: 0.6, engine: 0.6, effects: 0.9 };
  private music: Music | null = null;
  private theme: MusicTheme = 'meadow';
  private wantMusic = false;
  private finalLap = false;
  private engineGain: GainNode | null = null;
  private engineOsc: OscillatorNode[] = [];
  private engineFilter: BiquadFilterNode | null = null;
  private skidGain: GainNode | null = null;
  private skidFilter: BiquadFilterNode | null = null;
  private rumbleGain: GainNode | null = null;
  private rumbleFilter: BiquadFilterNode | null = null;
  private tunnelIn: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private _muted = false;

  get muted() {
    return this._muted;
  }

  set muted(v: boolean) {
    this._muted = v;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v ? 0 : MASTER, this.ctx.currentTime, 0.05);
  }

  setVolume(group: SoundGroup, v: number) {
    this.volumes[group] = Math.max(0, Math.min(1, v));
    const bus = this.buses.get(group);
    // square law: sliders feel even to the ear
    if (bus && this.ctx) bus.gain.setTargetAtTime(this.volumes[group] ** 2, this.ctx.currentTime, 0.05);
  }

  /** Pick the music for a track theme. */
  setTheme(theme: MusicTheme) {
    this.theme = theme;
    this.music?.setTheme(theme);
  }

  /** Speed up and pitch-lift the music during the final lap. */
  setFinalLap(on: boolean) {
    this.finalLap = on;
    this.music?.setFinalLap(on);
  }

  /** Play or stop the background loop (starts once the context is unlocked). */
  playMusic(on: boolean) {
    this.wantMusic = on;
    if (!this.music) return;
    if (on) this.music.start();
    else this.music.stop();
  }

  private bus(group: SoundGroup): GainNode {
    return this.buses.get(group)!;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this._muted ? 0 : MASTER;
    this.master.connect(ctx.destination);
    for (const g of ['music', 'engine', 'effects'] as const) {
      const bus = ctx.createGain();
      bus.gain.value = this.volumes[g] ** 2;
      bus.connect(this.master);
      this.buses.set(g, bus);
    }

    // Noise buffer shared by skids, rumble and whooshes
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    // Engine: two detuned oscillators through a low-pass filter
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 600;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter.connect(this.engineGain).connect(this.bus('engine'));
    for (const [type, detune] of [['sawtooth', 0], ['square', 7]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = 55;
      o.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = type === 'square' ? 0.35 : 0.5;
      o.connect(g).connect(this.engineFilter);
      o.start();
      this.engineOsc.push(o);
    }

    // Skid: looping band-passed noise
    const skid = ctx.createBufferSource();
    skid.buffer = this.noise;
    skid.loop = true;
    this.skidFilter = ctx.createBiquadFilter();
    this.skidFilter.type = 'bandpass';
    this.skidFilter.frequency.value = 1400;
    this.skidFilter.Q.value = 1.2;
    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0;
    skid.connect(this.skidFilter).connect(this.skidGain).connect(this.bus('engine'));
    skid.start();

    // Off-road gravel/grass rumble: looping low-passed noise
    const rumble = ctx.createBufferSource();
    rumble.buffer = this.noise;
    rumble.loop = true;
    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'lowpass';
    this.rumbleFilter.frequency.value = 230;
    this.rumbleFilter.Q.value = 1.4;
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0;
    rumble.connect(this.rumbleFilter).connect(this.rumbleGain).connect(this.bus('engine'));
    rumble.start();

    // Tunnel slapback echo send fed by engine + effects
    this.tunnelIn = ctx.createGain();
    this.tunnelIn.gain.value = 0;
    const delay = ctx.createDelay(0.2);
    delay.delayTime.value = 0.065;
    const echoFilter = ctx.createBiquadFilter();
    echoFilter.type = 'bandpass';
    echoFilter.frequency.value = 1100;
    echoFilter.Q.value = 0.7;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.28;
    const wetOut = ctx.createGain();
    wetOut.gain.value = 0.65;
    this.tunnelIn.connect(delay);
    delay.connect(echoFilter);
    echoFilter.connect(feedback);
    feedback.connect(delay);
    echoFilter.connect(wetOut);
    wetOut.connect(this.master);
    this.bus('engine').connect(this.tunnelIn);
    this.bus('effects').connect(this.tunnelIn);

    this.music = new Music(ctx, this.bus('music'), this.noise);
    this.music.setTheme(this.theme);
    this.music.setFinalLap(this.finalLap);
    if (this.wantMusic) this.music.start();

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void ctx.suspend();
      else void ctx.resume();
    });
  }

  /** speedRatio 0..~1.4, drifting level -1 = not drifting. */
  updateEngine(speedRatio: number, throttle: number, driftLevel: number, active: boolean, offRoad = false, inTunnel = false) {
    const ctx = this.ctx;
    if (!ctx || !this.engineGain || !this.engineFilter || !this.skidGain || !this.skidFilter) return;
    const t = ctx.currentTime;
    const freq = 48 + speedRatio * 95 + throttle * 8;
    for (const o of this.engineOsc) o.frequency.setTargetAtTime(freq, t, 0.06);
    this.engineFilter.frequency.setTargetAtTime(380 + speedRatio * 900 + throttle * 300, t, 0.08);
    this.engineGain.gain.setTargetAtTime(active ? 0.11 + throttle * 0.05 : 0, t, 0.1);
    const skidOn = active && driftLevel >= 0;
    this.skidGain.gain.setTargetAtTime(skidOn ? 0.07 : 0, t, 0.05);
    this.skidFilter.frequency.setTargetAtTime(1200 + Math.max(0, driftLevel) * 350, t, 0.05);
    if (this.rumbleGain && this.rumbleFilter) {
      const rumbleVol = active && offRoad && speedRatio > 0.08 ? Math.min(0.24, 0.08 + speedRatio * 0.16) : 0;
      this.rumbleGain.gain.setTargetAtTime(rumbleVol, t, 0.06);
      this.rumbleFilter.frequency.setTargetAtTime(170 + speedRatio * 180, t, 0.06);
    }
    if (this.tunnelIn) {
      this.tunnelIn.gain.setTargetAtTime(active && inTunnel ? 0.34 : 0, t, 0.08);
    }
  }

  private tone(freq: number, duration: number, type: OscillatorType = 'sine', volume = 0.3, when = 0, slideTo?: number) {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + when;
    const out = this.bus('effects');
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(volume, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + duration + 0.05);
  }

  private whoosh(duration: number, from: number, to: number, volume: number) {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.8;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(volume, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    src.connect(f).connect(g).connect(this.bus('effects'));
    src.start(t);
    src.stop(t + duration);
  }

  countdown(go: boolean) {
    if (go) this.tone(880, 0.5, 'square', 0.18);
    else this.tone(440, 0.25, 'square', 0.15);
  }

  hop() {
    this.tone(320, 0.12, 'triangle', 0.15, 0, 520);
  }

  driftLevel(level: number) {
    this.tone(500 + level * 220, 0.12, 'triangle', 0.16);
  }

  boost(level: BoostLevel = 1, source: BoostSource = 'item') {
    if (source === 'drift') {
      this.whoosh(0.45, 500, 2000, 0.32);
      this.tone(280, 0.22, 'triangle', 0.14, 0, 520);
      return;
    }
    if (level === 2) {
      this.whoosh(0.8, 800, 3400, 0.5);
      this.tone(330, 0.38, 'sawtooth', 0.09, 0, 660);
      this.tone(495, 0.36, 'triangle', 0.12, 0.04, 740);
      return;
    }
    if (level === 3) {
      this.whoosh(0.95, 1000, 4400, 0.55);
      this.tone(440, 0.44, 'sawtooth', 0.1, 0, 880);
      this.tone(554, 0.36, 'triangle', 0.12, 0.04, 830);
      this.tone(659, 0.38, 'triangle', 0.12, 0.08, 988);
      return;
    }
    this.whoosh(0.7, 600, 2600, 0.45);
    this.tone(220, 0.35, 'sawtooth', 0.08, 0, 440);
  }

  bump(strength: number) {
    this.tone(90, 0.18, 'sine', Math.min(0.5, 0.1 + strength * 0.02), 0, 50);
    this.whoosh(0.15, 400, 200, Math.min(0.3, strength * 0.02));
  }

  lap(best: boolean) {
    const notes = best ? [660, 880, 1320] : [660, 880];
    notes.forEach((n, i) => this.tone(n, 0.25, 'triangle', 0.2, i * 0.11));
  }

  finish() {
    [523, 659, 784, 1047].forEach((n, i) => this.tone(n, 0.4, 'triangle', 0.22, i * 0.13));
  }

  /** a jumped start: the engine coughs */
  stall() {
    this.tone(70, 0.18, 'sawtooth', 0.18, 0, 45);
    this.tone(64, 0.18, 'sawtooth', 0.14, 0.22, 40);
  }

  /** grabbed a boost box: a bright rising chime */
  pickup() {
    [784, 988, 1319].forEach((n, i) => this.tone(n, 0.16, 'triangle', 0.16, i * 0.05));
  }

  /** boost box grabbed but the stock was already full */
  pickupFull() {
    this.tone(660, 0.1, 'triangle', 0.1);
  }

  click() {
    this.tone(700, 0.06, 'triangle', 0.1);
  }
}
