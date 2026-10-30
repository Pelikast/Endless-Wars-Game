import type { Weather } from '@awm/engine';

/**
 * HD: the ambient light of the board for its weather, as a tint over the whole board (free:
 * Pixi multiplies it into every drawing) and a faint added veil for the bright weathers. Rain
 * is colder and darker, snow pale and bright, a sandstorm warm; a clear sky is a touch warm.
 */
export interface Light {
  /** Multiplied into every drawing of the board (0xffffff: unchanged). */
  tint: number;
  /** Opacity of a white veil added over the board (brightens without changing the hues much). */
  veil: number;
  /** Colour of that veil. */
  veilColour: number;
}

const LIGHTS: Record<Weather, Light> = {
  clear: { tint: 0xfffaf0, veil: 0, veilColour: 0xffffff },
  rain: { tint: 0xa8b4cc, veil: 0.03, veilColour: 0x6080c0 },
  snow: { tint: 0xe4ecff, veil: 0.1, veilColour: 0xffffff },
  sandstorm: { tint: 0xffd8a8, veil: 0.06, veilColour: 0xffa040 },
};

export const weatherLight = (weather: Weather): Light => LIGHTS[weather];
