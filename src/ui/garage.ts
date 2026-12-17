import type { UI } from './ui';
import { KartPreview } from '../render/kartPreview';
import type { KartLook } from '../render/kartModel';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export interface GarageHost {
  kartColor(): number;
  kartLook(): KartLook;
  /** The editor is about to show (Garage or setup step): bring its fields up to date. */
  editorShown(): void;
}

/**
 * The kart editor (turning preview, colour, livery, number) and the Garage dialog.
 * It lives in the Garage only, opened on purpose (title corner, setup's last step,
 * lobby, results), never as a step on the way to a race. Looks only: nothing here
 * reaches the sim.
 */
export class Garage {
  private readonly preview = new KartPreview($<HTMLCanvasElement>('#kart-preview'));

  constructor(private readonly ui: UI, private readonly host: GarageHost) {}

  get isOpen(): boolean {
    return !$('#garage').classList.contains('hidden');
  }

  open() {
    this.host.editorShown();
    this.ui.overlay('garage', true);
    this.preview.show(this.host.kartColor(), this.host.kartLook());
  }

  close() {
    this.preview.hide();
    this.ui.overlay('garage', false);
  }

  /** The colour, livery or number changed: turn the preview into it. */
  refresh() {
    this.preview.setKart(this.host.kartColor(), this.host.kartLook());
  }
}
