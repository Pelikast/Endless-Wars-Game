/**
 * Frame by frame, what Dual Strike's power cut-in shows (sturmds `copowers/`; task scripts
 * read in the ROM at 0x0215C0F0 for a CO Power and 0x0215C198 for a Super CO Power). Pure: the
 * scene draws what these functions say, 60 frames a second.
 */

export type PowerKind = 'power' | 'superPower';

/** `Math_Ease`: 0 linear, 1-3 start slowly (squared, cubed, fourth power), 4-5 end slowly; integer like the game's. */
export function ease(curve: 0 | 1 | 4, from: number, to: number, elapsed: number, duration: number): number {
  if (duration === 0) return to;
  if (curve === 0) return from + Math.trunc((elapsed * (to - from)) / duration);
  if (curve === 1) return from + Math.trunc(((to - from) * elapsed * elapsed) / (duration * duration));
  const left = duration - elapsed;
  return to - Math.trunc(((to - from) * left * left) / (duration * duration));
}

/** One step of the cut-in script. */
type Step =
  | 'fadeOut' // the map fades to black (CO Power) or white (Super)
  | 'fadeIn' // the cut-in screen comes out of black or white
  | 'shrinkIn' // CO Power: the CO slides in, the name's letters shrink in
  | 'hold' // CO Power: both rest
  | 'growOut' // CO Power: the CO slides out, the letters grow and vanish
  | 'fadeEnd' // CO Power: slow fade to black
  | 'slideIn' // Super: the CO slides and fades in
  | 'holdFrame' // Super
  | 'popIn' // Super: the letters pop in one by one
  | 'holdName' // Super
  | 'blend' // Super: the backdrop goes back to full strength
  | 'flash' // Super: the burst fades in, then everything goes white
  | 'back'; // the map comes back out of black or white

interface Phase {
  step: Step;
  frames: number;
}

/** The steps and their lengths for a power name of `letters` letters (`BreakText_Load`'s count). */
export function phases(kind: PowerKind, letters: number): Phase[] {
  const run = letters * 3 + 8;
  if (kind === 'power')
    return [
      { step: 'fadeOut', frames: 16 }, // ScreenFadeToBlack_Update
      { step: 'fadeIn', frames: 32 }, // ScreenFadeInFromBlack_Update
      { step: 'shrinkIn', frames: run }, // CoPowerScreen_ShrinkInName
      { step: 'hold', frames: Math.max(1, (16 - letters) * 6) }, // CoPowerScreen_HoldName
      { step: 'growOut', frames: run }, // CoPowerScreen_GrowOutName
      { step: 'fadeEnd', frames: 32 }, // ScreenFadeToBlackSlow_Update
      { step: 'back', frames: 16 }, // func_02055074
    ];
  return [
    { step: 'fadeOut', frames: 32 }, // SuperBreak_FadeToWhite
    { step: 'fadeIn', frames: 32 }, // SuperBreak_FadeFromWhite
    { step: 'slideIn', frames: 48 }, // SuperBreak_SlideInFrame
    { step: 'holdFrame', frames: 16 }, // SuperBreak_HoldFrame
    { step: 'popIn', frames: run }, // SuperBreak_LettersPopInUpdate
    { step: 'holdName', frames: 60 }, // SuperBreak_HoldName
    { step: 'blend', frames: 8 }, // SuperBreak_BlendUpdate
    { step: 'flash', frames: 25 }, // SuperBreak_FlashUpdate
    { step: 'back', frames: 16 }, // ScreenFadeInFromWhite_Update
  ];
}

export function totalFrames(kind: PowerKind, letters: number): number {
  return phases(kind, letters).reduce((n, p) => n + p.frames, 0);
}

/** A letter: drawn at `scale` (1 = its 16x32 size, 2 = doubled about its centre). */
export interface LetterLook {
  index: number;
  scale: number;
}

/** What one frame shows. `null` parts are not drawn. */
export interface CutinFrame {
  /** The map shows (before and after the cut-in screen). */
  map: boolean;
  /** Black or white over everything, 0 (none) to 1. */
  veil: { white: boolean; amount: number };
  /** Frames since the cut-in screen was set up: the backdrop scrolls 24 pixels a frame, the Super's bubbles 12. */
  scrolled: number;
  /** The backdrop's strength over black (the Super dims it while its frame holds). */
  backdrop: number;
  /** The CO's picture: its slide from where it rests (x = 112) and its opacity. */
  co: { slide: number; alpha: number } | null;
  letters: LetterLook[];
  /** The Super's burst over everything, 0 to 1, and how far its colours have gone to white. */
  burst: { alpha: number; white: number } | null;
  /** Letters popping in this frame (the Super plays sound effect 186 for each). */
  popped: number;
}

/** The look of frame `f` (0-based), or null once the cut-in is over. */
export function cutinAt(kind: PowerKind, letters: number, f: number): CutinFrame | null {
  let start = 0;
  let setUp = 0;
  for (const p of phases(kind, letters)) {
    if (p.step === 'fadeIn') setUp = start;
    if (f < start + p.frames) return look(kind, letters, p.step, f - start + 1, p.frames, f - setUp);
    start += p.frames;
  }
  return null;
}

function look(kind: PowerKind, n: number, step: Step, t: number, frames: number, scrolled: number): CutinFrame {
  const white = kind === 'superPower';
  const rest: LetterLook[] = Array.from({ length: n }, (_, index) => ({ index, scale: 1 }));
  const base: CutinFrame = { map: false, veil: { white, amount: 0 }, scrolled, backdrop: 1, co: { slide: 0, alpha: 1 }, letters: rest, burst: null, popped: 0 };
  const run = n * 3 + 8;
  switch (step) {
    case 'fadeOut':
      return { ...base, map: true, scrolled: 0, co: null, letters: [], veil: { white, amount: ease(4, 0, 16, t, frames) / 16 } };
    case 'fadeIn':
      return white
        ? { ...base, co: null, letters: [], veil: { white, amount: ease(4, 16, 0, t, frames) / 16 } }
        : { ...base, co: null, letters: [], veil: { white, amount: ease(4, 32, 0, t, frames) / 32 } };
    case 'shrinkIn':
      return { ...base, co: { slide: ease(4, 128, 0, t, run), alpha: 1 }, letters: popping(n, t, 4, 512, 256, true) };
    case 'hold':
      return base;
    case 'growOut':
      return { ...base, co: { slide: ease(1, 0, -240, t, run), alpha: 1 }, letters: popping(n, t, 1, 256, 512, false) };
    case 'fadeEnd':
      return { ...base, co: null, letters: [], veil: { white, amount: ease(4, 0, 32, t, frames) / 32 } };
    case 'slideIn':
      return { ...base, letters: [], co: { slide: ease(4, 128, 0, t, frames), alpha: ease(0, 0, 16, t, frames) / 16 } };
    case 'holdFrame':
      // SuperBreak_EaseInBackground runs beside it: the backdrop eases to half strength over 32 frames.
      return { ...base, letters: [], backdrop: ease(0, 16, 8, Math.min(t, 32), 32) / 16 };
    case 'popIn':
      return { ...base, backdrop: 0.5, letters: popping(n, t, 4, 512, 256, true), popped: Array.from({ length: n }, (_, i) => i * 3 + 1).filter((s) => s === t).length };
    case 'holdName':
      return { ...base, backdrop: 0.5 };
    case 'blend':
      return { ...base, backdrop: ease(0, 8, 16, t, frames) / 16 };
    case 'flash':
      return { ...base, burst: { alpha: Math.min(t, 16) / 16, white: FLASH_WHITE[t - 17] ?? (t <= 16 ? 0 : 1) } };
    case 'back':
      return { ...base, map: true, co: null, letters: [], veil: { white, amount: ease(4, 16, 0, t, frames) / 16 } };
  }
}

/** `SuperBreak_FlashUpdate`: the burst's colours go to white over frames 17-25. */
const FLASH_WHITE = [1, 2, 3, 4, 5, 7, 9, 11, 13].map((w) => w / 16);

/**
 * Letters starting 3 frames apart, each scaled through 8 frames (`Math_Ease` on the affine
 * divisor, 256 = normal size): shown at rest before their start when they leave (`arriving`
 * false) or after their run when they arrive.
 */
function popping(n: number, t: number, curve: 1 | 4, from: number, to: number, arriving: boolean): LetterLook[] {
  const out: LetterLook[] = [];
  for (let i = 0; i < n; i++) {
    const start = i * 3;
    if (t >= start && t < start + 8) out.push({ index: i, scale: ease(curve, from, to, t - start, 8) / 256 });
    else if (arriving ? t >= start + 8 : t < start) out.push({ index: i, scale: 1 });
  }
  return out;
}
