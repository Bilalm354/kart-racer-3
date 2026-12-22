import { Music, type MusicTheme } from './music';

export type SoundGroup = 'music' | 'engine' | 'effects';

const MASTER = 0.55;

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
  private engineGain: GainNode | null = null;
  private engineOsc: OscillatorNode[] = [];
  private engineFilter: BiquadFilterNode | null = null;
  private skidGain: GainNode | null = null;
  private skidFilter: BiquadFilterNode | null = null;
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

  /** Play or stop the background loop (starts once the context is unlocked). */
  playMusic(on: boolean) {
    this.wantMusic = on;
    if (!this.music) return;
    if (on) this.music.start();
    else this.music.stop();
  }

  /** Play the music faster (Rampage's last seconds), or back at its own tempo. */
  hurry(on: boolean) {
    if (this.music) this.music.tempo = on ? 1.25 : 1;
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

    // Noise buffer shared by skids and whooshes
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

    this.music = new Music(ctx, this.bus('music'), this.noise);
    this.music.setTheme(this.theme);
    if (this.wantMusic) this.music.start();

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void ctx.suspend();
      else void ctx.resume();
    });
  }

  /** speedRatio 0..~1.4, drifting level -1 = not drifting. */
  updateEngine(speedRatio: number, throttle: number, driftLevel: number, active: boolean) {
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

  boost() {
    this.whoosh(0.7, 600, 2600, 0.45);
    this.tone(220, 0.35, 'sawtooth', 0.08, 0, 440);
  }

  bump(strength: number) {
    this.tone(90, 0.18, 'sine', Math.min(0.5, 0.1 + strength * 0.02), 0, 50);
    this.whoosh(0.15, 400, 200, Math.min(0.3, strength * 0.02));
  }

  /** Rampage: a kart wrecked; louder and higher up a chain (1-3) */
  crunch(chain: number) {
    this.tone(70, 0.3, 'sawtooth', 0.32, 0, 35);
    this.tone(140, 0.22, 'square', 0.12, 0.02, 60);
    this.whoosh(0.35, 1800, 300, 0.5);
    [523, 659, 784].slice(0, chain).forEach((n, i) => this.tone(n * 1.5, 0.14, 'triangle', 0.14, 0.12 + i * 0.07));
  }

  /** Rampage: a second gone near the end; higher in overtime */
  tick(overtime: boolean) {
    this.tone(overtime ? 1480 : 1100, 0.05, 'square', 0.09);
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
