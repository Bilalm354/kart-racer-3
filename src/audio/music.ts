/**
 * A short, upbeat background loop synthesised on the fly: bass, an arpeggio
 * and a light drum kit, scheduled a little ahead on the Web Audio clock (the
 * usual "lookahead" pattern, so timers firing late don't make it stutter).
 * Each track theme has its own key, chords and tempo.
 */

export type MusicTheme = 'meadow' | 'canyon' | 'jungle' | 'alpine' | 'beach' | 'volcano' | 'autumn' | 'paddock' | 'scrapyard';

interface Song {
  bpm: number;
  /** four bars, one chord each: MIDI notes, root first */
  chords: number[][];
  /** arpeggio pattern over the 16 steps of a bar: index into the chord, or -1 for a rest */
  arp: number[];
  /** bass hits within a bar (16 steps) */
  bass: number[];
  lead: OscillatorType;
  /** a laid-back kit: kick on 1 and 3, a rim on 3, soft hats */
  soft?: boolean;
}

const SONGS: Record<MusicTheme, Song> = {
  // sunny I-V-vi-IV in C
  meadow: {
    bpm: 132,
    chords: [[48, 64, 67, 72], [43, 62, 67, 71], [45, 64, 69, 72], [41, 65, 69, 72]],
    arp: [1, -1, 2, 3, -1, 2, 1, -1, 3, -1, 2, 1, -1, 2, 3, 2],
    bass: [0, 3, 6, 8, 11, 14],
    lead: 'square',
  },
  // desert: an Andalusian cadence in D minor (Dm C Bb A)
  canyon: {
    bpm: 122,
    chords: [[50, 65, 69, 74], [48, 64, 67, 72], [46, 62, 65, 70], [45, 61, 64, 69]],
    arp: [1, 2, 3, -1, 2, -1, 1, 3, -1, 2, 3, -1, 1, -1, 2, 3],
    bass: [0, 6, 8, 10, 14],
    lead: 'triangle',
  },
  // jungle: a bouncy marimba-ish loop in A minor (Am F G Em), off-beat bass
  jungle: {
    bpm: 128,
    chords: [[45, 64, 69, 72], [41, 65, 69, 72], [43, 62, 67, 71], [40, 64, 67, 71]],
    arp: [1, 2, -1, 3, 1, -1, 2, 3, -1, 1, 3, -1, 2, -1, 1, 3],
    bass: [0, 3, 7, 10, 12],
    lead: 'sine',
  },
  // alpine: bright and quick, sleigh-bell sparkle in D major (D A Bm G)
  alpine: {
    bpm: 140,
    chords: [[50, 66, 69, 74], [45, 64, 69, 73], [47, 66, 71, 74], [43, 67, 71, 74]],
    arp: [3, 2, 1, 2, 3, -1, 2, 1, 3, 2, 1, 2, 3, -1, 1, 2],
    bass: [0, 4, 8, 12, 14],
    lead: 'square',
  },
  // beach: a lazy, swung island loop in F (F Dm Bb C), sine lead like steel drums
  beach: {
    bpm: 118,
    chords: [[41, 65, 69, 72], [38, 62, 65, 69], [46, 62, 65, 70], [48, 64, 67, 72]],
    arp: [1, -1, 3, 2, -1, 1, 3, -1, 2, -1, 3, 1, -1, 2, -1, 3],
    bass: [0, 3, 8, 11],
    lead: 'sine',
  },
  // volcano: driving and dark in E minor (Em C D B), sawtooth lead
  volcano: {
    bpm: 146,
    chords: [[40, 64, 67, 71], [36, 64, 67, 72], [38, 62, 66, 69], [35, 63, 66, 71]],
    arp: [1, 1, 2, -1, 3, 2, 1, -1, 1, 1, 3, -1, 2, 3, 2, 1],
    bass: [0, 2, 4, 6, 8, 10, 12, 14],
    lead: 'sawtooth',
  },
  // autumn: warm and folky in G (G Em C D), triangle lead
  autumn: {
    bpm: 124,
    chords: [[43, 62, 67, 71], [40, 64, 67, 71], [48, 64, 67, 72], [50, 62, 66, 69]],
    arp: [1, 2, 3, 2, -1, 1, 2, -1, 3, 2, 1, -1, 2, 3, -1, 2],
    bass: [0, 6, 8, 14],
    lead: 'triangle',
  },
  // paddock: slow and warm for a sunset free drive (Fmaj7 Em7 Dm7 Cmaj7), sparse bass
  paddock: {
    bpm: 92,
    chords: [[41, 64, 69, 72], [40, 62, 67, 71], [38, 62, 65, 69], [36, 59, 64, 67]],
    arp: [1, -1, -1, 2, -1, 3, -1, -1, 2, -1, -1, 1, -1, 3, -1, -1],
    bass: [0, 7, 10],
    lead: 'sine',
    soft: true,
  },
  // scrapyard: gritty and stompy in C minor (Cm Cm Ab Bb), a driving bass on every beat, sawtooth stabs
  scrapyard: {
    bpm: 138,
    chords: [[36, 60, 63, 67], [36, 60, 63, 67], [44, 60, 63, 68], [46, 62, 65, 70]],
    arp: [1, -1, 1, 2, -1, 1, -1, 3, 1, -1, 1, 2, -1, 3, 2, -1],
    bass: [0, 2, 4, 6, 8, 10, 12, 13, 14],
    lead: 'sawtooth',
  },
};

const midi = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class Music {
  private song: Song = SONGS.meadow;
  private step = 0;
  private nextTime = 0;
  private timer = 0;
  private playing = false;
  /** 1 = the song's own tempo (a Rampage's last seconds play faster) */
  tempo = 1;

  constructor(
    private readonly ctx: AudioContext,
    private readonly out: AudioNode,
    private readonly noise: AudioBuffer,
  ) {}

  setTheme(theme: MusicTheme) {
    this.song = SONGS[theme] ?? SONGS.meadow;
  }

  start() {
    if (this.playing) return;
    this.playing = true;
    this.step = 0;
    this.nextTime = this.ctx.currentTime + 0.1;
    this.timer = window.setInterval(() => this.schedule(), 50);
    this.schedule();
  }

  stop() {
    this.playing = false;
    window.clearInterval(this.timer);
  }

  private schedule() {
    if (this.ctx.state !== 'running') {
      // a suspended context (hidden tab) doesn't advance; don't pile up notes
      this.nextTime = this.ctx.currentTime + 0.1;
      return;
    }
    const stepLen = 60 / (this.song.bpm * this.tempo) / 4;
    // don't try to catch up after a long stall
    if (this.nextTime < this.ctx.currentTime) this.nextTime = this.ctx.currentTime + 0.05;
    while (this.nextTime < this.ctx.currentTime + 0.2) {
      this.playStep(this.step, this.nextTime, stepLen);
      this.nextTime += stepLen;
      this.step = (this.step + 1) % 64;
    }
  }

  private playStep(step: number, t: number, len: number) {
    const s = this.song;
    const bar = Math.floor(step / 16);
    const i = step % 16;
    const chord = s.chords[bar]!;
    // drums: four on the floor, a snare on 2 and 4, off-beat hats
    if (this.song.soft) {
      if (i === 0 || i === 10) this.kick(t);
      if (i === 8) this.snare(t);
      if (i % 4 === 2) this.hat(t, 0.02);
    } else {
      if (i % 4 === 0) this.kick(t);
      if (i === 4 || i === 12) this.snare(t);
      if (i % 2 === 1) this.hat(t, i % 4 === 3 ? 0.05 : 0.03);
    }
    // bass
    if (s.bass.includes(i)) this.note(midi(chord[0]!), t, len * 1.6, 'triangle', 0.32, 900);
    // arpeggio
    const a = s.arp[i]!;
    if (a >= 0) this.note(midi(chord[a]!), t, len * 0.9, s.lead, 0.07, 2400);
    // a soft pad on the bar
    if (i === 0) for (const n of chord.slice(1)) this.note(midi(n - 12), t, len * 15, 'sawtooth', 0.025, 700, 0.3);
  }

  private note(freq: number, t: number, dur: number, type: OscillatorType, vol: number, cutoff: number, attack = 0.005) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(f).connect(g).connect(this.out);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private kick(t: number) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.22);
  }

  private noiseHit(t: number, dur: number, freq: number, type: BiquadFilterType, vol: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.out);
    // start at a random point in the buffer so hits don't all sound identical
    src.start(t, Math.random() * 0.5, dur + 0.02);
  }

  private snare(t: number) {
    this.noiseHit(t, 0.16, 1800, 'bandpass', 0.22);
  }

  private hat(t: number, vol: number) {
    this.noiseHit(t, 0.05, 7000, 'highpass', vol);
  }
}
