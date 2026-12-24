/** The window over the main menu listing what a new version brings, before the player reloads (pure). */
import type { Release } from '../changelog/read.js';
import { t } from '../i18n/index.js';
import { releaseHtml } from './changelog-html.js';
import { esc } from './dom.js';
import type { Question } from './widgets/choice.js';

/** Wider than a question: the lines are long. */
const WIDTH = 240;

/** `releases`: what is newer than the running version, newest first; none when the file said nothing. */
export function changesQuestion(releases: Release[], lang: string): Question {
  return {
    title: t('credits.news'),
    body: releases.length ? releases.map((r) => releaseHtml(r, lang)).join('') : `<p class="ew-ptext">${esc(t('update.none'))}</p>`,
    width: WIDTH,
    choices: [
      { id: 'close', label: t('update.close') },
      { id: 'reload', label: t('update.reload'), primary: true },
    ],
    focus: 'reload',
  };
}
