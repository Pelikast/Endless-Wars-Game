/// <reference lib="webworker" />
import { upscale, type UpscaleFactor } from './upscale.js';

/** Enlarges pictures off the main thread (the battle screen's frames as they are asked for). */
export interface UpscaleJob {
  id: number;
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  factor: UpscaleFactor;
}

self.onmessage = (e: MessageEvent<UpscaleJob>) => {
  const { id, pixels, width, height, factor } = e.data;
  const out = upscale(pixels, width, height, factor);
  postMessage({ id, pixels: out }, [out.buffer]);
};
