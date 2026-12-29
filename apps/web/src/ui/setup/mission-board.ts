/**
 * A mission's leaderboard, in a window over the campaign screen: the computer level as a value picker
 * (← → walk the levels that have a board), the best win of each player at that level and the player's own place
 * (L / R scroll it), then the button back to the game's setup. `missionBoardSpec` and what the setup window says of
 * the board (`countNote`) are pure; the window asks for the entries. A versus map has fewer levels and its own order.
 */
import type { AiLevel } from '@awm/ai';
import { isRankedGroup } from '@awm/engine';
import { boardLevels, missionRunLevel, type GameSetup, type MissionContent, type MissionLeaderboardEntry, type Profile } from '@awm/online';
import type { RomMission } from '@awm/rom';
import { canFixBugs, hasBugVariant, type SetupDraft } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import type { MissionBoards, MissionRunState } from '../../online/mission-runs.js';
import { esc } from '../dom.js';
import { hintsHtml } from '../page.js';
import { onlineErrorText, withVerification } from '../online/text.js';
import { stepIn, variantLine } from '../online/windows.js';
import { rankHtml, resultLine } from '../rank.js';
import { FormWindow, type FormSpec } from '../widgets/form.js';

export interface MissionBoardPage {
  name: string;
  /** A versus map's board: no score, and played in the map's default settings only. */
  versus: boolean;
  level: AiLevel;
  /** The variant shown (the original game's bugs fixed or not), and whether the mission offers the choice (AW1 and AW2 only). */
  fixBugs: boolean;
  canFix: boolean;
  /** null while it loads. */
  entries: MissionLeaderboardEntry[] | null;
  me: Profile | null;
  state: MissionRunState;
  status: string;
}

/** The entries in order; a gap before the player's own place when it is below the others. */
function entriesHtml(list: MissionLeaderboardEntry[], me: Profile | null): string {
  if (!list.length) return `<p class="ew-ptext ew-dim">${esc(t('online.noScores'))}</p>`;
  let last = 0;
  const rows = list.map((e) => {
    const gap = e.position > last + 1 ? '<li class="ew-dim" aria-hidden="true">…</li>' : '';
    last = e.position;
    const mine = me && e.player.id === me.id ? ' class="ew-me"' : '';
    // A versus map has neither rank nor score: nothing stands where they would.
    const rank = e.rank ? `${rankHtml(e.rank)} ` : '';
    const score = e.score === null ? '' : `<span>${esc(t('missionBoard.points', { score: e.score }))}</span> `;
    return `${gap}<li${mine}><b>${esc(`${e.position}. ${e.player.name}`)}</b> ${rank}${score}<span class="ew-dim">${esc(withVerification(resultLine(e), e.verified))}</span></li>`;
  });
  return `<ol class="ew-plist ew-board">${rows.join('')}</ol>`;
}

/** What becomes of a game started now that cannot be sent at once (signed out, offline), or null when it can. */
function stateNote(state: MissionRunState): string | null {
  return state === 'ready' ? null : t(state === 'offline' ? 'missionBoard.offline' : 'missionBoard.signIn');
}

/** Whether the game as set up counts for the leaderboard, and why not (`state`: whether it can be sent at once). */
export function countNote(content: MissionContent, setup: GameSetup, state: MissionRunState): string {
  const level = missionRunLevel(setup, content);
  if (level) return stateNote(state) ?? t('missionBoard.counts', { level: t(`aiLevels.${level}`) });
  if (setup.luckLockOff) return t('rules.luckLockOff');
  return t(content.group === 'versus' ? 'missionBoard.versusChanged' : 'missionBoard.changed');
}

/** The computer levels the mission's board window walks (`boardLevels`; design maps never open one). */
export const boardLevelsOf = (m: Pick<RomMission, 'group'>): readonly AiLevel[] => boardLevels(isRankedGroup(m.group) ? m.group : 'versus');

/** The level the window opens at: the draft's computer's when it has a board, else Normal. */
export const openingLevel = (m: Pick<RomMission, 'group'>, level: AiLevel | undefined): AiLevel => (level && boardLevelsOf(m).includes(level) ? level : 'normal');

/** The board a mission's setup `draft` plays for: the computer's level, the variant. */
export function draftBoard(m: Pick<RomMission, 'group'>, draft: SetupDraft): { level: AiLevel; fixBugs: boolean } {
  return { level: openingLevel(m, draft.aiLevel.find((_, i) => draft.ai[i])), fixBugs: draft.fixBugs.length > 0 && canFixBugs(draft) };
}

export function missionBoardSpec(p: MissionBoardPage): FormSpec {
  const note = stateNote(p.state);
  const para = (s: string) => ({ kind: 'text' as const, html: `<p class="ew-ptext ew-dim">${esc(s)}</p>` });
  return {
    title: `${t('missionBoard.open')} · ${p.name}`,
    lines: [
      { kind: 'pick', id: 'level', label: t('home.level'), value: t(`aiLevels.${p.level}`) },
      ...(p.canFix ? [variantLine(p.fixBugs)] : []),
      ...(p.entries ? [{ kind: 'text' as const, html: entriesHtml(p.entries, p.me) }] : []),
      para(t(p.versus ? 'missionBoard.versusRule' : 'missionBoard.rule')),
      ...(note ? [para(note)] : []),
    ],
    buttons: [{ id: 'setup', label: t('missionBoard.back'), primary: true }],
    status: p.status,
    focus: 'level',
  };
}

interface BoardHooks {
  /** Back to the game's setup (the button, B). */
  back(): void;
  sound(use: string): void;
  changed(): void;
}

/** The window: it loads the level's entries, again at each level picked (a late answer for another level is dropped). */
export class MissionBoardWindow {
  private readonly form: FormWindow;
  private entries: MissionLeaderboardEntry[] | null = null;
  private status = '';
  private asked = 0;
  private gone = false;

  constructor(
    private readonly el: HTMLElement,
    private readonly mission: RomMission,
    private level: AiLevel,
    private fixBugs: boolean,
    private readonly boards: MissionBoards,
    hooks: BoardHooks,
  ) {
    this.form = new FormWindow(el, this.spec(), {
      step: (id, dir) => {
        if (id === 'variant') this.fixBugs = !this.fixBugs;
        else this.level = stepIn(boardLevelsOf(mission), this.level, dir);
        void this.load();
      },
      press: () => hooks.back(),
      close: () => hooks.back(),
      sound: hooks.sound,
      changed: hooks.changed,
    });
    void this.load();
  }

  /** The form's keys, and L / R (Page ↑ ↓) to scroll a long leaderboard, as the credits. */
  key(key: string): boolean {
    if (key !== 'PageUp' && key !== 'PageDown') return this.form.key(key);
    const body = this.el.querySelector<HTMLElement>('.ew-sheetbody');
    if (body) body.scrollTop += (key === 'PageDown' ? 1 : -1) * Math.max(16, body.clientHeight - 32);
    return true;
  }
  hints(): string {
    return hintsHtml(['move', 'change', 'back', 'scroll']);
  }
  owns(el: HTMLElement): boolean {
    return this.form.owns(el);
  }
  destroy(): void {
    this.gone = true;
    this.form.destroy();
  }

  private spec(): FormSpec {
    const { boards } = this;
    return missionBoardSpec({ name: this.mission.name, versus: this.mission.group === 'versus', level: this.level, fixBugs: this.fixBugs, canFix: hasBugVariant(this.mission.game), entries: this.entries, me: boards.me(), state: boards.state(), status: this.status });
  }

  private async load(): Promise<void> {
    const asked = ++this.asked;
    this.entries = null;
    this.status = t('online.loading');
    this.form.update(this.spec());
    try {
      const entries = await this.boards.leaderboard(this.mission, this.level, this.fixBugs);
      if (this.gone || asked !== this.asked) return;
      this.entries = entries;
      this.status = '';
    } catch (e) {
      if (this.gone || asked !== this.asked) return;
      this.status = onlineErrorText(e);
    }
    this.form.update(this.spec());
  }
}
