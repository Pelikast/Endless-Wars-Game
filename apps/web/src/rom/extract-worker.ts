/// <reference lib="webworker" />
import { readRom, RomError, type RomLanguage } from '@awm/rom';

/** What the page sends: the ROM and the language to read its texts in (the reader falls back when the ROM lacks it). */
interface ExtractRequest {
  bytes: Uint8Array;
  language?: RomLanguage;
}

/** Reads a ROM off the main thread (the screen stays smooth), reporting each step. */
self.onmessage = (e: MessageEvent<ExtractRequest>) => {
  try {
    const info = readRom(e.data.bytes, (step) => postMessage({ step }), e.data.language ? { language: e.data.language } : {});
    postMessage({ info });
  } catch (err) {
    postMessage({ error: err instanceof RomError ? err.code : 'unknown' });
  }
};
