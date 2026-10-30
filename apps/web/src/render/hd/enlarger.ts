import type { UpscaleJob } from '../../rom/upscale-worker.js';
import { upscale, type UpscaleFactor } from '../../rom/upscale.js';

/**
 * Our upscaler in a worker: pictures are enlarged one after the other, in the order they were
 * asked for, without holding up the frames on screen (a battle asks for dozens at once). Where
 * there are no workers (tests), the work is done at once.
 */
class Enlarger {
  private worker: Worker | null = null;
  private failed = false;
  private next = 1;
  private waiting = new Map<number, (pixels: Uint8ClampedArray) => void>();

  async enlarge(pixels: Uint8ClampedArray, width: number, height: number, factor: UpscaleFactor): Promise<Uint8ClampedArray> {
    const worker = await this.start();
    if (!worker) return upscale(pixels, width, height, factor);
    const id = this.next++;
    const job: UpscaleJob = { id, pixels, width, height, factor };
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      worker.postMessage(job, [pixels.buffer]);
    });
  }

  private async start(): Promise<Worker | null> {
    if (this.worker || this.failed || typeof Worker === 'undefined') return this.worker;
    try {
      const { default: UpscaleWorker } = await import('../../rom/upscale-worker.ts?worker&inline');
      this.worker ??= new UpscaleWorker();
      this.worker.onmessage = (e: MessageEvent<{ id: number; pixels: Uint8ClampedArray }>) => {
        this.waiting.get(e.data.id)?.(e.data.pixels);
        this.waiting.delete(e.data.id);
      };
    } catch (e) {
      // No worker in this browser: enlarged on the main thread instead.
      console.error('upscaler worker not started', e);
      this.failed = true;
    }
    return this.worker;
  }
}

const enlarger = new Enlarger();

/** `pixels` (RGBA, width x height) enlarged `factor` times, off the main thread when possible. */
export const enlargeLater = (pixels: Uint8ClampedArray, width: number, height: number, factor: UpscaleFactor): Promise<Uint8ClampedArray> =>
  enlarger.enlarge(pixels, width, height, factor);
