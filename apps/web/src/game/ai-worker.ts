/// <reference lib="webworker" />
import { nextAiAction, type AiLevel } from '@awm/ai';
import { GAME_RULES, resolveRuleset, type GameState, type Ruleset, type RulesetChoice } from '@awm/engine';

/** Runs the computer's thinking off the main thread, so the screen never freezes. */
export interface AiRequest {
  id: number;
  choice: RulesetChoice;
  state: GameState;
  level: AiLevel;
}

let cached: { key: string; rules: Ruleset } | null = null;

self.onmessage = (e: MessageEvent<AiRequest>) => {
  const { id, choice, state, level } = e.data;
  const key = JSON.stringify(choice);
  if (cached?.key !== key) cached = { key, rules: resolveRuleset(choice, GAME_RULES) };
  postMessage({ id, action: nextAiAction(state, cached.rules, level) });
};
