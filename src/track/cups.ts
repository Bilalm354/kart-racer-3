/**
 * The Grand Prix cups (docs/cups-plan.md): fixed sets of four tracks, a trophy
 * per cup and difficulty. The Classic Cup is the four main tracks; the other
 * cups' tracks are raced in cups only, so they stay out of TRACKS (which
 * drives the boards, All tracks, Random and live races) and never post a time.
 *
 * Their layouts came from the daily generator (picked for distinct shapes) and
 * are kept here as data, so a change to the generator never moves them.
 *
 * Pure, like the other track modules. Relative imports end in .js.
 */
import { fromSaved } from './daily.js';
import type { SavedPiece } from './dailySaved.js';
import { TRACKS, type TrackDef, type TrackTheme } from './tracks.js';

export interface Cup {
  id: string;
  name: string;
  tracks: readonly TrackDef[];
}

/** Every cup race is this many laps. */
export const CUP_LAPS = 3;
const PREFIX = 'cup-';

/** A cup track: 20 m wide with 4 m verges and two pads at ±4 m, as a daily. `startAt` and `pads` are shares of the lap. */
function track(name: string, theme: TrackTheme, startAt: number, pads: number, layout: SavedPiece[]): TrackDef {
  const id = PREFIX + name.toLowerCase().replace(/ /g, '-');
  return { ...fromSaved(id, { theme, startAt, pads, layout, corners: [] }).def, id, name, laps: CUP_LAPS };
}

// prettier-ignore
export const CUPS: readonly Cup[] = [
  { id: 'classic', name: 'Classic Cup', tracks: TRACKS },
  {
    id: 'coast',
    name: 'Coast Cup',
    tracks: [
      track('Clover Hook', 'meadow', 0.030075042630140807, 0.05213007389224406, [73,[-25,60],30.07782961037563,[60,55],46,[85,65],43,[165,31],44,[-50,34],[-70,40],37,[-75,35],36,[75,35],36,[70,42],[60,75],37.547495401766106,[65.00000000000003,40]]),
      track('Maple Run', 'autumn', 0.028398317439882307, 0.04922375022912933, [77,[-25,60],28.47284100229763,[60,55],35,[60,36],36,[-80,35],39,[165,31],44,[85,65],28.40693814037316,[-55,55],[-45,62],[-50,55],35,[50,34],[70,40],36,[124.99999999999996,52]]),
      track('Vine Cross', 'jungle', 0.02957392148268486, 0.051261463903320426, [70,[-80,42],53.5771407861153,[165,31],44,[-75,35],36,[75,35],36,[160,30],54.03344221325941,[-90,36],41,[-40,55],28,[80,38],48,[165.00000000000003,46]]),
      track('Shell Bay', 'beach', 0.02751120226909271, 0.04768608393309403, [79,[35,110],48,[-55,55],[-45,62],[-50,55],37,[-90,36],48,[60,36],36,[-80,35],42.22763267323091,[165,31],48,[-180,30],44,[-85,65],36.11095670846729,[-34.99999999999996,53]]),
    ],
  },
  {
    id: 'ember',
    name: 'Ember Cup',
    tracks: [
      track('Palm Cove', 'beach', 0.029974690957932624, 0.05195613099374988, [78,[70,35],36,[-70,35],48,[-35,110],34.819410575193814,[-180,30],44,[85,65],45,[40,55],28,[-80,38],49.53998161980626,[-80,42],48,[-109.99999999999997,50]]),
      track('Red Mesa', 'canyon', 0.026539654087344405, 0.0460020670847303, [64,[85,65],44,[-180,30],44,[-40,70],28,[40,70],28,[-40,70],35.01504387993946,[-40,55],28,[80,38],41,[-160,30],44,[-75,35],36,[75,35],57.254202497124936,[-104.99999999999999,42]]),
      track('Amber Woods', 'autumn', 0.027611062782779135, 0.0478591754901505, [68,[-90,36],36,[50,34],[70,40],36,[40,70],28,[-40,70],28,[40,70],28,[180,30],44,[-85,65],59.01458300126461,[-40,55],28,[80,38],51.35162394618486,[154.99999999999997,43]]),
      track('Lava Fork', 'volcano', 0.028360666640041277, 0.04915848884273821, [66,[60,36],36,[-80,35],42,[165,31],44,[-90,36],58.943771159118015,[160,30],44,[80,42],36.81755900304323,[-70,42],[-60,75],45,[195.00000000000003,53]]),
    ],
  },
  {
    id: 'summit',
    name: 'Summit Cup',
    tracks: [
      track('Canopy Bend', 'jungle', 0.02747316208970167, 0.04762014762214956, [60,[-60,36],36,[80,35],36,[-70,42],[-60,75],32.25339602307171,[25,60],28,[-60,55],47.231761215484326,[-165,31],44,[85,65],48,[75,35],36,[-75,35],48,[-135.00000000000006,42]]),
      track('Echo Gorge', 'canyon', 0.02627916078843324, 0.04555054536661762, [70,[25,60],45.06411389706187,[-60,55],38,[-70,42],[-60,75],36,[-70,35],36,[70,35],45,[90,36],41.29260801675332,[-85,65],37,[-160,30],46,[75,35],36,[-75,35],46,[-40.00000000000001,54]]),
      track('Crater Coil', 'volcano', 0.028850528007291674, 0.05000758187930557, [73,[85,65],42,[180,30],44,[-165,31],44,[-60,36],36,[80,35],53.78924218849944,[50,34],[70,40],39.75323090609908,[70,35],36,[-70,35],36,[119.99999999999997,50]]),
      track('Frost Peak', 'alpine', 0.026482945725286585, 0.045903772590496744, [75,[40,70],49.2746607823684,[-40,70],28,[40,70],50,[50,34],[70,40],39,[-35,110],49,[180,30],48.254819550329685,[-85,65],42,[-75,35],36,[75,35],39,[140,42]]),
    ],
  },
];

export const cupById = (id: string): Cup => CUPS.find((c) => c.id === id) ?? CUPS[0]!;

/** A track raced only in cups, or undefined (the main tracks, dailies). */
export function cupTrack(id: string): TrackDef | undefined {
  return id.startsWith(PREFIX) ? CUPS.flatMap((c) => c.tracks).find((t) => t.id === id) : undefined;
}
