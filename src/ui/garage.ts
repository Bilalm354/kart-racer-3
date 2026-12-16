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
 * One editor for the page: it sits in the setup screen's kart step and moves into
 * the Garage while that is open, so there is one set of controls and one WebGL context.
 * Looks only: nothing here reaches the sim.
 */
export class Garage {
  private readonly editor = $('#kart-editor');
  private readonly setupSlot = $('#setup [data-step="kart"] .kart-slot');
  private readonly preview = new KartPreview($<HTMLCanvasElement>('#setup-kart'));

  constructor(private readonly ui: UI, private readonly host: GarageHost) {}

  get isOpen(): boolean {
    return !$('#garage').classList.contains('hidden');
  }

  open() {
    $('#garage .kart-slot').appendChild(this.editor);
    this.host.editorShown();
    this.ui.overlay('garage', true);
    this.preview.show(this.host.kartColor(), this.host.kartLook());
  }

  close() {
    this.preview.hide();
    this.setupSlot.appendChild(this.editor);
    this.ui.overlay('garage', false);
  }

  /** The setup screen's kart step is showing (or not): turn the preview there. */
  showInSetup(visible: boolean) {
    if (this.isOpen) return;
    if (visible) this.host.editorShown();
    if (visible) this.preview.show(this.host.kartColor(), this.host.kartLook());
    else this.preview.hide();
  }

  /** The colour, livery or number changed: turn the preview into it. */
  refresh() {
    this.preview.setKart(this.host.kartColor(), this.host.kartLook());
  }
}
