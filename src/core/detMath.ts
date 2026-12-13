/**
 * Deterministic maths for the simulation.
 *
 * JavaScript only promises exact results for + - * / and Math.sqrt (IEEE 754,
 * round to nearest, no fused multiply-add). Math.sin, cos, atan2, exp, pow,
 * hypot... are "implementation-approximated": V8 (Chrome, Node) and
 * JavaScriptCore (Safari, every iPhone browser) may differ in the last bit,
 * and over thousands of 60 Hz steps one bit can move a lap time. The server
 * re-simulates submitted replays in Node, so a race recorded on an iPhone
 * must replay identically there.
 *
 * These are built only from exact operations, so every engine computes the
 * same bits. Accuracy is within a few ulps of Math (tests/detMath.test.ts);
 * the polynomials are fdlibm's (Sun Microsystems, freely distributable).
 *
 * Anything in src/sim, src/core/physics.ts or the pure track modules must use
 * these instead of Math.sin & co (tests/determinism.test.ts checks).
 */

const PI = 3.141592653589793;
const HALF_PI = 1.5707963267948966;

// π/2 split in three parts with trailing zero bits, so k * part is exact.
const PIO2_1 = 1.5707963267341256e0;
const PIO2_2 = 6.077100506303966e-11;
const PIO2_3 = 2.0222662487111665e-21;
const TWO_OVER_PI = 6.366197723675814e-1;

const S1 = -1.66666666666666324348e-1;
const S2 = 8.33333333332248946124e-3;
const S3 = -1.98412698298579493134e-4;
const S4 = 2.75573137070700676789e-6;
const S5 = -2.50507602534068634195e-8;
const S6 = 1.58969099521155010221e-10;

const C1 = 4.16666666666666019037e-2;
const C2 = -1.38888888888741095749e-3;
const C3 = 2.48015872894767294178e-5;
const C4 = -2.75573143513906633035e-7;
const C5 = 2.08757232129817482790e-9;
const C6 = -1.13596475577881948265e-11;

/** sin on [-π/4, π/4] */
function kSin(r: number): number {
  const z = r * r;
  return r + r * z * (S1 + z * (S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)))));
}

/** cos on [-π/4, π/4] */
function kCos(r: number): number {
  const z = r * r;
  const hz = 0.5 * z;
  const w = 1 - hz;
  return w + ((1 - w - hz) + z * z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6))))));
}

/** Reduce x to r in [-π/4, π/4] and its quadrant (Cody-Waite; exact for |x| < 2^19 · π/2). */
function reduce(x: number): { r: number; q: number } {
  const k = Math.round(x * TWO_OVER_PI);
  const r = x - k * PIO2_1 - k * PIO2_2 - k * PIO2_3;
  return { r, q: ((k % 4) + 4) % 4 };
}

export function sin(x: number): number {
  const { r, q } = reduce(x);
  switch (q) {
    case 0: return kSin(r);
    case 1: return kCos(r);
    case 2: return -kSin(r);
    default: return -kCos(r);
  }
}

export function cos(x: number): number {
  const { r, q } = reduce(x);
  switch (q) {
    case 0: return kCos(r);
    case 1: return -kSin(r);
    case 2: return -kCos(r);
    default: return kSin(r);
  }
}

const ATAN_HI = [4.63647609000806093515e-1, 7.85398163397448278999e-1, 9.82793723247329054082e-1, 1.57079632679489655800e0];
const ATAN_LO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17];
const AT = [
  3.33333333333329318027e-1, -1.99999999998764832476e-1, 1.42857142725034663711e-1, -1.11111104054623557880e-1,
  9.09088713343650656196e-2, -7.69187620504482999495e-2, 6.66107313738753120669e-2, -5.83357013379057348645e-2,
  4.97687799461593236017e-2, -3.65315727442169155270e-2, 1.62858201153657823623e-2,
] as const;

export function atan(x: number): number {
  const neg = x < 0;
  let a = neg ? -x : x;
  let id = -1;
  if (a >= 0.4375) {
    if (a < 0.6875) {
      id = 0;
      a = (2 * a - 1) / (2 + a);
    } else if (a < 1.1875) {
      id = 1;
      a = (a - 1) / (a + 1);
    } else if (a < 2.4375) {
      id = 2;
      a = (a - 1.5) / (1 + 1.5 * a);
    } else {
      id = 3;
      a = -1 / a;
    }
  }
  const z = a * a;
  const w = z * z;
  const s1 = z * (AT[0] + w * (AT[2] + w * (AT[4] + w * (AT[6] + w * (AT[8] + w * AT[10])))));
  const s2 = w * (AT[1] + w * (AT[3] + w * (AT[5] + w * (AT[7] + w * AT[9]))));
  const r = id < 0 ? a - a * (s1 + s2) : ATAN_HI[id]! - ((a * (s1 + s2) - ATAN_LO[id]!) - a);
  return neg ? -r : r;
}

/** Same quadrant rules as Math.atan2 (finite inputs). */
export function atan2(y: number, x: number): number {
  if (x === 0) {
    if (y === 0) return Object.is(x, -0) ? (Object.is(y, -0) ? -PI : PI) : y;
    return y > 0 ? HALF_PI : -HALF_PI;
  }
  if (y === 0) return x > 0 ? y : Object.is(y, -0) ? -PI : PI;
  const a = atan(Math.abs(y / x));
  if (x > 0) return y > 0 ? a : -a;
  return y > 0 ? PI - a : a - PI;
}

/** asin on [-1, 1] */
export function asin(x: number): number {
  return atan2(x, Math.sqrt((1 - x) * (1 + x)));
}

export function hypot(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

const LN2_HI = 6.93147180369123816490e-1;
const LN2_LO = 1.90821492927058770002e-10;
const INV_LN2 = 1.44269504088896338700e0;

// Exact powers of two through the bit pattern (no rounding involved).
const bits = new DataView(new ArrayBuffer(8));
function pow2(k: number): number {
  if (k < -1022) return pow2(k + 1000) * pow2(-1000);
  if (k > 1023) return pow2(k - 1000) * pow2(1000);
  bits.setUint32(0, (k + 1023) << 20);
  bits.setUint32(4, 0);
  return bits.getFloat64(0);
}

export function exp(x: number): number {
  if (x > 709.78) return Infinity;
  if (x < -745.14) return 0;
  const k = Math.round(x * INV_LN2);
  const r = x - k * LN2_HI - k * LN2_LO; // |r| <= ln2 / 2
  // Taylor series: the 14th term is < 2e-18, below an ulp of the result.
  let term = 1;
  let sum = 1;
  for (let n = 1; n <= 14; n++) {
    term = (term * r) / n;
    sum += term;
  }
  return sum * pow2(k);
}

/** Natural log for x > 0. */
export function log(x: number): number {
  if (!(x > 0)) return x === 0 ? -Infinity : NaN;
  if (x === Infinity) return x;
  // x = m · 2^e with m in [√½, √2)
  bits.setFloat64(0, x);
  let e = ((bits.getUint32(0) >>> 20) & 0x7ff) - 1023;
  let m: number;
  if (e === -1023) {
    // subnormal: scale up first (exactly)
    return log(x * pow2(54)) - 54 * LN2_HI - 54 * LN2_LO;
  }
  m = x / pow2(e);
  if (m > Math.SQRT2) {
    m /= 2;
    e += 1;
  }
  // log m = 2 atanh(s), s = (m - 1) / (m + 1), |s| < 0.172
  const s = (m - 1) / (m + 1);
  const s2 = s * s;
  let term = s;
  let sum = s;
  for (let n = 3; n <= 27; n += 2) {
    term *= s2;
    sum += term / n;
  }
  return e * LN2_HI + (2 * sum + e * LN2_LO);
}

/** x^y for x >= 0 (what the simulation needs). */
export function pow(x: number, y: number): number {
  if (y === 0) return 1;
  if (x === 0) return y > 0 ? 0 : Infinity;
  if (x < 0) return NaN;
  return exp(y * log(x));
}
