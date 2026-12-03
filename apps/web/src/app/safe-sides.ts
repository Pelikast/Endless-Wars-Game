/**
 * The screen's safe sides (`env(safe-area-inset-left/right)`: a phone's notch and rounded corners,
 * turned sideways), read through an empty probe padded with them, for the board's camera.
 */
export class SafeSides {
  private readonly probe = document.createElement('i');

  constructor(host: HTMLElement) {
    this.probe.className = 'board-safe';
    this.probe.setAttribute('aria-hidden', 'true');
    host.append(this.probe);
  }

  /** The covered width on each side (CSS px). */
  read(): { left: number; right: number } {
    const s = getComputedStyle(this.probe);
    return { left: parseFloat(s.paddingLeft) || 0, right: parseFloat(s.paddingRight) || 0 };
  }

  destroy(): void {
    this.probe.remove();
  }
}
