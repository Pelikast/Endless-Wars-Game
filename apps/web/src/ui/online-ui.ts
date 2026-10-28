import { GAMES, type GameId, type MapDef } from '@awm/engine';
import { AI_LEVELS, type AiLevel } from '@awm/ai';
import {
  OnlineError,
  RATING_KEYS,
  type LeaderboardEntry,
  type MapSort,
  type MapSummary,
  type OnlineService,
  type PublishedMap,
  type Rating,
} from '@awm/online';
import { t } from '../i18n/index.js';
import { coLabel } from '../names.js';
import { esc, focusNav } from './dom.js';
import { coChoices } from '../game/setup-draft.js';
import { thumbnailHtml } from '../render/thumbnail.js';

interface OnlineHooks {
  back(): void;
  /** Starts a ranked game on a published map (the service hands out the seed). */
  playRanked(m: PublishedMap, level: AiLevel, co: string | null): Promise<void>;
  /** Plays the map freely from the home screen (any setup, not ranked). */
  playFree(m: PublishedMap): void;
  /** Opens a copy in the editor. */
  edit(m: PublishedMap): void;
  /** A map was published from the editor: remember its id for the next version. */
  published(localId: string, id: string): void;
}

type View = 'browse' | 'map' | 'signin' | 'publish';

/** Text for an online error (refusals name the check that failed). */
export function onlineErrorText(e: unknown): string {
  if (e instanceof OnlineError) {
    if (e.code === 'invalid' && e.reason) {
      const key = `online.reasons.${e.reason.replace(/\./g, '_')}`;
      const s = t(key);
      return s === key ? t('online.errors.invalid', { why: e.reason }) : s;
    }
    return t(`online.errors.${e.code}`);
  }
  return t('online.errors.server');
}

/**
 * The online screens (in the home area): sign-in with an e-mail code, search
 * and browse published maps, a map's page (marks, leaderboards per level,
 * ranked game, report) and publishing a map from the editor.
 */
export class OnlineScreen {
  private view: View = 'browse';
  private text = '';
  private sort: MapSort = 'top';
  private base: GameId | '' = '';
  private mine = false;
  private results: MapSummary[] | null = null;
  private current: PublishedMap | null = null;
  private rating: Rating = {};
  private level: AiLevel = 'normal';
  private co: string | null = null;
  private board: LeaderboardEntry[] | null = null;
  private email = '';
  private codeSent = false;
  private status = '';
  private busy = false;
  private publishing: { map: MapDef; localId: string; id?: string; description: string; tags: string } | null = null;
  private afterSignIn: View = 'browse';
  private renaming = false;
  /** Command waiting for a second press (no confirm() dialog: embedded pages may block it). */
  private armed: string | null = null;
  private unsubscribe: () => void;
  /** Destroyed: a late answer of the service must not draw over the next screen. */
  private closed = false;

  constructor(
    private root: HTMLElement,
    private service: OnlineService,
    private hooks: OnlineHooks,
  ) {
    root.addEventListener('click', this.onClick);
    root.addEventListener('change', this.onChange);
    root.addEventListener('submit', this.onSubmit);
    this.unsubscribe = service.onUserChange(() => this.render());
  }

  destroy(): void {
    this.closed = true;
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.root.removeEventListener('submit', this.onSubmit);
    this.unsubscribe();
  }

  /** Lists maps (first screen). */
  browse(): Promise<void> {
    return this.run(() => this.loadResults());
  }

  /** A map's page (`level`: the leaderboard shown, e.g. the one just played). */
  openMap(id: string, level?: AiLevel): Promise<void> {
    if (level) this.level = level;
    return this.run(() => this.loadMap(id));
  }

  private async loadResults(): Promise<void> {
    this.view = 'browse';
    const me = this.service.user();
    this.results = await this.service.search({ text: this.text, sort: this.sort, ...(this.base ? { base: this.base } : {}), ...(this.mine && me ? { owner: me.id } : {}) });
  }

  private async loadMap(id: string): Promise<void> {
    const m = await this.service.get(id);
    if (!m) throw new OnlineError('notFound');
    if (this.current?.id !== id) this.co = m.map.players[0]?.co ?? null;
    this.current = m;
    this.view = 'map';
    this.rating = (await this.service.myRating(id)) ?? {};
    this.board = await this.service.leaderboard(id, this.level);
  }

  /** Publishing a map from the editor (`id`: its published id, for a new version). */
  publish(map: MapDef, localId: string, id?: string): void {
    this.publishing = { map, localId, ...(id ? { id } : {}), description: '', tags: '' };
    this.view = this.service.user() ? 'publish' : 'signin';
    this.afterSignIn = 'publish';
    if (id) {
      // The published description and tags are offered again; without them (offline) the form starts empty.
      void this.service
        .get(id)
        .then((m) => {
          if (m && this.publishing?.id === id && !this.publishing.description) {
            this.publishing.description = m.description;
            this.publishing.tags = m.tags.join(' ');
            this.render();
          }
        })
        .catch(() => {});
    }
    this.render();
  }

  private async run(f: () => Promise<void>): Promise<void> {
    this.busy = true;
    this.status = '';
    this.render();
    try {
      await f();
    } catch (e) {
      this.status = onlineErrorText(e);
    }
    this.busy = false;
    this.render();
  }

  render(): void {
    if (this.closed) return;
    const me = this.service.user();
    const account = !me
      ? `<button data-cmd="signIn">${esc(t('online.signIn'))}</button>`
      : this.renaming
        ? `<form class="row signin" data-form="rename"><input name="name" maxlength="24" required value="${esc(me.name)}" aria-label="${esc(t('online.newName'))}"><button class="primary" type="submit">${esc(t('online.rename'))}</button></form>`
        : `<span>${esc(t('online.signedInAs', { name: me.name }))}</span><button data-cmd="rename">${esc(t('online.rename'))}</button><button data-cmd="signOut">${esc(t('online.signOut'))}</button>`;
    const body = { browse: () => this.browseHtml(), map: () => this.mapHtml(), signin: () => this.signInHtml(), publish: () => this.publishHtml() }[this.view]();
    this.root.innerHTML = `<div class="home online"><div class="inner">
      <div class="row"><button data-cmd="back">← ${esc(this.view === 'browse' ? t('online.home') : t('online.back'))}</button><h1 class="grow">${esc(t('online.title'))}</h1></div>
      ${this.service.remote ? '' : `<p class="hint">${esc(t('online.localOnly'))}</p>`}
      <div class="row account">${account}</div>
      ${this.status ? `<p class="status" role="status">${esc(this.status)}</p>` : ''}
      ${this.busy ? `<p class="hint">${esc(t('online.loading'))}</p>` : ''}
      ${body}
    </div></div>`;
  }

  private browseHtml(): string {
    const sorts = (['top', 'new', 'plays'] as const)
      .map((s) => `<button class="chip${this.sort === s ? ' on' : ''}" data-cmd="sort" data-id="${s}">${esc(t(`online.sort.${s}`))}</button>`)
      .join('');
    const bases = [`<option value="">${esc(t('online.anyGame'))}</option>`]
      .concat(GAMES.map((g) => `<option value="${g}" ${this.base === g ? 'selected' : ''}>${esc(t(`games.${g}`))}</option>`))
      .join('');
    const cards = (this.results ?? [])
      .map((m) => {
        const stars = m.averages.fun !== null ? ` · ★ ${m.averages.fun.toFixed(1)}` : '';
        const badges = m.custom ? `<span class="badge custom">${esc(t('home.customBadge'))}</span>` : '';
        return `<button class="map" data-cmd="open" data-id="${esc(m.id)}"><b>${esc(m.name)}</b>
          <span>${esc(t('online.by', { name: m.owner.name }))} · ${esc(t('home.size', { w: m.width, h: m.height }))} · ${esc(t(`gamesShort.${m.base}`))}${esc(stars)}</span>
          <span class="small">${esc(t('online.plays', { n: m.plays }))}</span>${badges}</button>`;
      })
      .join('');
    return `<form class="row search"><input type="search" name="q" value="${esc(this.text)}" placeholder="${esc(t('online.searchHint'))}" aria-label="${esc(t('online.search'))}">
        <button type="submit">${esc(t('online.search'))}</button></form>
      <div class="row"><div class="chips">${sorts}</div><select class="base" aria-label="${esc(t('home.baseGame'))}">${bases}</select>
        ${this.service.user() ? `<button class="chip${this.mine ? ' on' : ''}" data-cmd="mine">${esc(t('online.mine'))}</button>` : ''}</div>
      ${this.results && !this.results.length ? `<p class="hint">${esc(t('online.noResults'))}</p>` : `<div class="maps">${cards}</div>`}`;
  }

  private mapHtml(): string {
    const m = this.current;
    if (!m) return '';
    const me = this.service.user();
    const own = me?.id === m.owner.id;
    const avg = RATING_KEYS.map((k) => {
      const v = m.averages[k];
      return `<li>${esc(t(`online.marks.${k}`))} <b>${v === null ? '—' : `${v.toFixed(1)} / 5`}</b></li>`;
    }).join('');
    const marks = RATING_KEYS.map((k) => {
      const stars = [1, 2, 3, 4, 5]
        .map((n) => `<button class="chip star-btn${(this.rating[k] ?? 0) >= n ? ' on' : ''}" data-cmd="mark" data-id="${k}-${n}" aria-label="${esc(`${t(`online.marks.${k}`)} ${n}`)}">★</button>`)
        .join('');
      return `<div class="row"><span class="grow">${esc(t(`online.marks.${k}`))}</span><div class="chips">${stars}</div></div>`;
    }).join('');
    const levels = AI_LEVELS.map((l) => `<option value="${l}" ${this.level === l ? 'selected' : ''}>${esc(t(`aiLevels.${l}`))}</option>`).join('');
    const cos = [`<option value="">${esc(t('home.noCo'))}</option>`]
      .concat(coChoices(m.base).map((k) => `<option value="${k}" ${this.co === k ? 'selected' : ''}>${esc(coLabel(k))}</option>`))
      .join('');
    const board = this.board?.length
      ? `<ol class="board">${this.board
          .map((e) => `<li${e.player.id === me?.id ? ' class="me"' : ''}><b>${esc(e.rank)}. ${esc(e.player.name)}</b> <span>${esc(t('online.score', { days: e.days, lost: e.unitsLost, time: formatTime(e.timeMs) }))}</span></li>`)
          .join('')}</ol>`
      : `<p class="hint">${esc(t('online.noScores'))}</p>`;
    return `<h2 class="title">${esc(m.name)}</h2>
      ${thumbnailHtml(m.map)}
      <p>${esc(t('online.by', { name: m.owner.name }))} · ${esc(t('home.size', { w: m.width, h: m.height }))} · ${esc(t(`games.${m.base}`))} · ${esc(t('online.version', { n: m.version }))}
        ${m.custom ? `<span class="badge custom">${esc(t('home.customBadge'))}</span>` : ''}</p>
      ${m.description ? `<p>${esc(m.description)}</p>` : ''}
      ${m.tags.length ? `<p class="chips">${m.tags.map((x) => `<span class="badge">#${esc(x)}</span>`).join('')}</p>` : ''}
      <ul class="small">${avg}</ul><p class="small">${esc(t('online.ratingsCount', { n: m.ratings }))} · ${esc(t('online.plays', { n: m.plays }))}</p>
      <h3>${esc(t('online.ranked'))}</h3><p class="small">${esc(t('online.rankedHint'))}</p>
      <div class="row"><label class="level">${esc(t('home.level'))}<select class="level">${levels}</select></label>
        <label class="level">${esc(t('online.yourCo'))}<select class="co">${cos}</select></label>
        <button class="primary" data-cmd="ranked" ${me ? '' : 'disabled'}>${esc(t('online.playRanked'))}</button></div>
      ${me ? '' : `<p class="small">${esc(t('online.signInToRank'))}</p>`}
      <h3>${esc(t('online.leaderboard', { level: t(`aiLevels.${this.level}`) }))}</h3>${board}
      <div class="row"><button data-cmd="free">${esc(t('online.playFree'))}</button><button data-cmd="edit">${esc(t('online.editCopy'))}</button></div>
      ${me && !own ? `<h3>${esc(t('online.rate'))}</h3>${marks}<div class="row"><button data-cmd="sendRating">${esc(t('online.sendRating'))}</button><button data-cmd="report">${esc(t('online.report'))}</button></div>` : ''}
      ${own ? `<div class="row"><button data-cmd="unpublish">${esc(t('online.unpublish'))}</button></div>` : ''}`;
  }

  private signInHtml(): string {
    return `<h2>${esc(t('online.signIn'))}</h2><p class="small">${esc(t('online.signInHint'))}</p>
      <form class="row signin" data-form="email"><input type="email" name="email" autocomplete="email" required value="${esc(this.email)}" placeholder="${esc(t('online.email'))}" aria-label="${esc(t('online.email'))}">
        <button type="submit">${esc(t('online.sendCode'))}</button></form>
      ${this.codeSent ? `<p class="small">${esc(t('online.codeSent', { email: this.email }))}</p>
      <form class="row signin" data-form="code"><input name="code" inputmode="numeric" autocomplete="one-time-code" required placeholder="${esc(t('online.code'))}" aria-label="${esc(t('online.code'))}">
        <button class="primary" type="submit">${esc(t('online.verify'))}</button></form>` : ''}`;
  }

  private publishHtml(): string {
    const p = this.publishing;
    if (!p) return '';
    return `<h2>${esc(p.id ? t('online.publishVersion') : t('online.publish'))}</h2>
      <p><b>${esc(p.map.name || t('editor.untitled'))}</b> · ${esc(t('home.size', { w: p.map.width, h: p.map.height }))}</p>
      <form class="publish" data-form="publish">
        <label class="ed-field wide">${esc(t('online.description'))}<textarea name="description" maxlength="500" rows="4">${esc(p.description)}</textarea></label>
        <label class="ed-field wide">${esc(t('online.tags'))}<input name="tags" value="${esc(p.tags)}" placeholder="${esc(t('online.tagsHint'))}"></label>
        <p class="small">${esc(this.service.remote ? t('online.publishHint') : t('online.localOnly'))}</p>
        <button class="primary" type="submit">${esc(p.id ? t('online.publishVersion') : t('online.publish'))}</button>
      </form>`;
  }

  key(key: string): boolean {
    if ((document.activeElement as HTMLElement | null)?.matches('input, textarea') && key !== 'Escape') return false;
    return focusNav(this.root, key, () => this.goBack()) || true;
  }

  private goBack(): void {
    this.status = '';
    // Publishing was opened from the editor: back leaves the online screens.
    if (this.view === 'browse' || this.view === 'publish' || (this.view === 'signin' && this.afterSignIn === 'publish')) this.hooks.back();
    else void this.browse();
  }

  private onSubmit = (e: SubmitEvent) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const data = new FormData(form);
    if (form.classList.contains('search')) {
      this.text = String(data.get('q') ?? '');
      void this.browse();
    } else if (form.dataset.form === 'email') {
      this.email = String(data.get('email') ?? '').trim();
      void this.run(async () => {
        await this.service.requestCode(this.email);
        this.codeSent = true;
      });
    } else if (form.dataset.form === 'code') {
      void this.run(async () => {
        await this.service.verifyCode(this.email, String(data.get('code') ?? ''));
        this.codeSent = false;
        if (this.afterSignIn === 'publish' && this.publishing) this.view = 'publish';
        else await this.loadResults();
      });
    } else if (form.dataset.form === 'rename') {
      const name = String(data.get('name') ?? '');
      void this.run(async () => {
        await this.service.rename(name);
        this.renaming = false;
      });
    } else if (form.dataset.form === 'publish' && this.publishing) {
      const p = this.publishing;
      p.description = String(data.get('description') ?? '');
      p.tags = String(data.get('tags') ?? '');
      void this.run(async () => {
        const tags = p.tags.split(/[,#\s]+/).filter(Boolean);
        const s = await this.service.publish(p.map, { description: p.description, tags }, p.id);
        this.hooks.published(p.localId, s.id);
        this.publishing = null;
        await this.loadMap(s.id);
        this.status = t('online.publishedOk');
      });
    }
  };

  private onChange = (e: Event) => {
    const el = e.target as HTMLSelectElement;
    if (el.classList.contains('base')) {
      this.base = el.value as GameId | '';
      void this.browse();
    } else if (el.classList.contains('level') && this.current) {
      this.level = el.value as AiLevel;
      const id = this.current.id;
      void this.run(async () => {
        this.board = await this.service.leaderboard(id, this.level);
      });
    } else if (el.classList.contains('co')) {
      this.co = el.value || null;
    }
  };

  private onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (!el || this.busy) return;
    const id = el.dataset.id ?? '';
    const m = this.current;
    const cmd = el.dataset.cmd ?? '';
    // Report and unpublish ask for a second press.
    if ((cmd === 'report' || cmd === 'unpublish') && this.armed !== cmd) {
      this.armed = cmd;
      this.status = t(cmd === 'report' ? 'online.reportConfirm' : 'online.unpublishConfirm') + ' ' + t('hints.confirmAgain');
      this.render();
      return;
    }
    this.armed = null;
    switch (cmd) {
      case 'back':
        this.goBack();
        break;
      case 'signIn':
        this.afterSignIn = 'browse';
        this.view = 'signin';
        this.render();
        break;
      case 'signOut':
        void this.run(() => this.service.signOut());
        break;
      case 'rename':
        this.renaming = true;
        this.render();
        this.root.querySelector<HTMLInputElement>('form[data-form=rename] input')?.focus();
        break;
      case 'sort':
        this.sort = id as MapSort;
        void this.browse();
        break;
      case 'mine':
        this.mine = !this.mine;
        void this.browse();
        break;
      case 'open':
        void this.openMap(id);
        break;
      case 'mark': {
        const [k, n] = id.split('-') as [keyof Rating, string];
        this.rating = { ...this.rating, [k]: Number(n) };
        this.render();
        break;
      }
      case 'sendRating':
        if (m)
          void this.run(async () => {
            await this.service.rate(m.id, this.rating);
            await this.loadMap(m.id);
            this.status = t('online.ratedOk');
          });
        break;
      case 'report':
        if (m)
          void this.run(async () => {
            await this.service.report(m.id, '');
            this.status = t('online.reportedOk');
          });
        break;
      case 'unpublish':
        if (m)
          void this.run(async () => {
            await this.service.unpublish(m.id);
            await this.loadResults();
          });
        break;
      case 'ranked':
        if (m) void this.run(() => this.hooks.playRanked(m, this.level, this.co));
        break;
      case 'free':
        if (m) this.hooks.playFree(m);
        break;
      case 'edit':
        if (m) this.hooks.edit(m);
        break;
    }
  };
}

/** 754000 ms → "12:34". */
function formatTime(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
