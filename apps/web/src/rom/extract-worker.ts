/// <reference lib="webworker" />
import { readRom, RomError } from '@awm/rom';

/** Reads a ROM off the main thread (the screen stays smooth), reporting each step. */
self.onmessage = (e: MessageEvent<Uint8Array>) => {
  try {
    const info = readRom(e.data, (step) => postMessage({ step }));
    postMessage({ info });
  } catch (err) {
    postMessage({ error: err instanceof RomError ? err.code : 'unknown' });
  }
};
