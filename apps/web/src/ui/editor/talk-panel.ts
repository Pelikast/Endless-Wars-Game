import { DIALOGUE_LIMITS, GAMES, STATE_MOMENTS, type DialogueLine, type DialogueWhen, type MapDialogue, type UnitTypeId } from '@awm/engine';
import { ARMY_ORDER } from '@awm/rom';
import { lineToText, moveItem, newScene, textToLine } from '../../editor/doc.js';
import type { Editor } from '../../editor/editor.js';
import { t } from '../../i18n/index.js';
import { armyName, unitName } from '../../names.js';
import { tilePicture } from '../../render/battle-scene.js';
import { DialogueBox, speakerName, type PortraitSource } from '../dialogue-box.js';
import { esc } from '../dom.js';
import { intOrNull, type Handled } from './view.js';

const MOMENTS: DialogueWhen['type'][] = ['start', 'turn', 'select', 'build', 'capture', 'endTurn', 'meter', 'power', 'fuel', 'hurt', 'end'];

/** "scene:line" ids of the line controls. */
const lineId = (id: string): [number, number] => {
  const [i = 0, j = 0] = id.split(':').map(Number);
  return [i, j];
};

/**
 * Dialogue panel: the scenes folded (moment, number of lines, start of the text), the open
 * scene with its moment and lines (portrait picked in a grid, mood, side, text where a blank
 * line starts a new page), and a preview in the game's dialogue window. Scenes read from a
 * ROM are read-only. Typing never redraws the panel: texts are written into their boxes
 * after drawing, and one box is one undo step.
 */
export class TalkPanel {
  /** The scene shown open (-1: none). */
  private open = 0;
  /** The line whose portrait is being chosen ("scene:line"). */
  private facePick: string | null = null;
  private faceSource: PortraitSource | null = null;
  private faceCache = new Map<string, string>();
  private previewing: { box: DialogueBox; raf: number } | null = null;

  constructor(
    private ed: Editor,
    private source: () => PortraitSource,
    /** Where the preview window goes. */
    private host: HTMLElement,
  ) {}

  /** Whether a preview is on screen (it takes the keys). */
  get previewOn(): boolean {
    return this.previewing !== null;
  }

  previewKey(key: string): boolean {
    return this.previewing?.box.key(key) ?? false;
  }

  private portraits(): PortraitSource {
    return (this.faceSource ??= this.source());
  }

  /** A face as a small picture (the portrait read from the player's ROM, else its initial). */
  private faceImg(face: string, mood = 0, right = false): string {
    const key = `${face}|${mood}|${right}`;
    let url = this.faceCache.get(key);
    if (url === undefined) {
      url = '';
      const p = this.portraits()(face);
      const pic = p ? (p.moods[mood] ?? p.moods[0]) : undefined;
      if (p && pic) url = tilePicture(pic, 6, 6, p.palette, right).toDataURL();
      this.faceCache.set(key, url);
    }
    return url ? `<img class="talk-face" src="${url}" alt="">` : `<span class="talk-face">${esc(speakerName(face).slice(0, 1))}</span>`;
  }

  /** Faces to choose from: the COs of the map's game first, then the other games, then soldiers. */
  private faceGroups(): { title: string; faces: string[] }[] {
    const base = this.ed.map.rules.base;
    const cos = Object.keys(this.ed.rules().cos);
    const games = [base, ...GAMES.filter((g) => g !== base)];
    return games
      .map((g) => ({ title: t(`games.${g}`), faces: cos.filter((k) => k.startsWith(`${g}:`)).sort() }))
      .concat({ title: t('editor.talk.soldiers'), faces: ARMY_ORDER.map((a) => `soldier:${a}`) })
      .filter((g) => g.faces.length);
  }

  /** Face of a new scene's first line: the player's CO, else a CO of the map's game. */
  private defaultFace(player = 0): string {
    const m = this.ed.map;
    return m.players[player]?.co ?? Object.keys(this.ed.rules().cos).find((k) => k.startsWith(`${m.rules.base}:`)) ?? 'aw2:andy';
  }

  private momentLabel(w: DialogueWhen): string {
    const players = this.ed.map.players;
    const parts = [t(`editor.talk.moments.${w.type}`)];
    if ((w.type === 'select' || w.type === 'build' || w.type === 'fuel' || w.type === 'hurt') && w.unit) parts.push(unitName(w.unit));
    if (w.type === 'meter' && w.full !== undefined) parts.push(t(w.full ? 'editor.talk.meterFull' : 'editor.talk.meterCharging'));
    if ((w.type === 'meter' || w.type === 'power') && w.of !== undefined) parts.push(`${t('editor.talk.of')} ${armyName(players[w.of]?.army ?? '')}`);
    if (w.type !== 'start' && w.type !== 'end' && w.day !== undefined) parts.push(`${t('editor.day')} ${w.day}`);
    if (w.type !== 'start' && w.type !== 'end' && w.player !== undefined) parts.push(armyName(players[w.player]?.army ?? ''));
    if (w.type === 'end' && w.winner !== undefined) parts.push(t('editor.talk.winnerIs', { army: armyName(players[w.winner]?.army ?? '') }));
    return parts.join(' · ');
  }

  html(): string {
    const scenes = this.ed.map.dialogues ?? [];
    const lineCount = scenes.reduce((n, d) => n + d.lines.length, 0);
    const list = scenes
      .map((d, i) => {
        if (i !== this.open) {
          const first = d.lines[0];
          const snippet = first ? `${speakerName(first.face)} : ${first.text.replace(/\s+/g, ' ').slice(0, 60)}` : '';
          return `<div class="ed-row"><button class="grow-btn" data-cmd="talkOpen" data-id="${i}"><b>${esc(this.momentLabel(d.when))}${d.rom ? ' · ROM' : ''}</b>
            <span class="ed-note">${esc(t('editor.talk.lines', { n: d.lines.length }))} — ${esc(snippet)}</span></button></div>`;
        }
        return this.sceneHtml(scenes, d, i);
      })
      .join('');
    const full = scenes.length >= DIALOGUE_LIMITS.scenes;
    return `<p class="ed-note">${esc(t('editor.talk.hint'))}</p>
      ${list || `<p class="ed-note">${esc(t('editor.talk.none'))}</p>`}
      <button class="ed-chip" data-cmd="talkAdd" ${full || lineCount >= DIALOGUE_LIMITS.lines ? 'disabled' : ''}>${esc(t('editor.talk.add'))}</button>`;
  }

  /** The open scene: its moment's fields and its lines (read-only for a scene from a ROM). */
  private sceneHtml(scenes: MapDialogue[], d: MapDialogue, i: number): string {
    const m = this.ed.map;
    const w = d.when;
    const tools = `<div class="ed-line"><button class="ed-chip" data-cmd="talkScene" data-id="${i}">▶ ${esc(t('editor.talk.preview'))}</button>
      <button class="ed-chip" data-cmd="talkUp" data-id="${i}" ${i > 0 ? '' : 'disabled'} aria-label="▲">▲</button>
      <button class="ed-chip" data-cmd="talkDown" data-id="${i}" ${i + 1 < scenes.length ? '' : 'disabled'} aria-label="▼">▼</button>
      <button class="ed-chip" data-cmd="talkDel" data-id="${i}">${esc(t('editor.talk.remove'))}</button></div>`;
    const head = `<button class="ed-fold" data-cmd="talkOpen" data-id="${i}"><b>▾ ${esc(this.momentLabel(w))}</b></button>`;
    if (d.rom) {
      const lines = d.lines
        .map((l) => `<div class="talk-line${l.right ? ' right' : ''}">${this.faceImg(l.face, l.mood ?? 0, !!l.right)}<div class="talk-main"><b>${esc(speakerName(l.face))}</b>
          <p class="ed-note">${esc(l.text.replace(/\f/g, '\n'))}</p></div></div>`)
        .join('');
      return `<section class="ed-item talk-scene">${head}<p class="ed-note">${esc(t('editor.talk.rom'))}</p>${lines}${tools}</section>`;
    }
    const opt = (v: string | number, label: string, on: boolean) => `<option value="${v}" ${on ? 'selected' : ''}>${esc(label)}</option>`;
    const playerOpts = (cur: number | undefined, none: string) =>
      opt('', none, cur === undefined) + m.players.map((p, k) => opt(k, armyName(p.army), cur === k)).join('');
    let params = `<label class="ed-field">${esc(t('editor.talk.moment'))} <select class="ed-select" data-talk="${i}" data-tf="type">${MOMENTS.map((k) => opt(k, t(`editor.talk.moments.${k}`), w.type === k)).join('')}</select></label>`;
    if (w.type === 'meter') {
      const v = w.full === undefined ? '' : String(w.full);
      params += `<label class="ed-field">${esc(t('editor.talk.moments.meter'))} <select class="ed-select" data-talk="${i}" data-tf="full">${opt('', t('editor.talk.meterAny'), v === '')}${opt('true', t('editor.talk.meterFull'), v === 'true')}${opt('false', t('editor.talk.meterCharging'), v === 'false')}</select></label>`;
    }
    if (w.type === 'meter' || w.type === 'power') {
      params += `<label class="ed-field">${esc(t('editor.talk.of'))} <select class="ed-select" data-talk="${i}" data-tf="of">${playerOpts(w.of, t('editor.talk.ofTurn'))}</select></label>`;
    }
    if (w.type === 'fuel') params += `<label class="ed-field ed-check"><input type="checkbox" data-talk="${i}" data-tf="half" ${w.half ? 'checked' : ''}> ${esc(t('editor.talk.half'))}</label>`;
    if (w.type === 'select' || w.type === 'build' || w.type === 'hurt' || (w.type === 'fuel' && w.half)) {
      const units = Object.keys(this.ed.rules().units) as UnitTypeId[];
      const any = w.type !== 'select' ? opt('', t('editor.talk.anyUnit'), !w.unit) : '';
      params += `<label class="ed-field">${esc(t('info.unit'))} <select class="ed-select" data-talk="${i}" data-tf="unit">${any}${units.map((u) => opt(u, unitName(u), w.unit === u)).join('')}</select></label>`;
    }
    if (w.type !== 'start' && w.type !== 'end') {
      params += `<label class="ed-field">${esc(t('editor.day'))} <input type="number" class="ew-input ed-num" inputmode="numeric" enterkeyhint="done" data-talk="${i}" data-tf="day" min="1" max="99" value="${w.day ?? ''}" placeholder="${esc(t('editor.talk.anyDay'))}"></label>
        <label class="ed-field">${esc(t(w.type === 'turn' ? 'editor.turnOf' : 'editor.forPlayer'))} <select class="ed-select" data-talk="${i}" data-tf="player">${playerOpts(w.player, t('editor.talk.anyPlayer'))}</select></label>
        <label class="ed-field ed-check"><input type="checkbox" data-talk="${i}" data-tf="repeat" ${d.repeat ? 'checked' : ''}> ${esc(t('editor.talk.repeat'))}</label>`;
    }
    if (STATE_MOMENTS.includes(w.type)) {
      const on = (w as { onTurn?: boolean }).onTurn;
      params += `<label class="ed-field ed-check"><input type="checkbox" data-talk="${i}" data-tf="onTurn" ${on ? 'checked' : ''}> ${esc(t('editor.talk.onTurn'))}</label>
        <p class="ed-note">${esc(t('editor.talk.stateHint'))}</p>`;
    }
    if (w.type === 'end') params += `<label class="ed-field">${esc(t('editor.talk.winner'))} <select class="ed-select" data-talk="${i}" data-tf="winner">${playerOpts(w.winner, t('editor.talk.anyWinner'))}</select></label>`;
    const total = scenes.reduce((n, x) => n + x.lines.length, 0);
    const lines = d.lines.map((l, j) => this.lineHtml(i, j, l, d.lines.length)).join('');
    return `<section class="ed-item talk-scene">${head}<div class="ed-line">${params}</div>${lines}
      <button class="ed-chip" data-cmd="talkLineAdd" data-id="${i}" ${total >= DIALOGUE_LIMITS.lines ? 'disabled' : ''}>${esc(t('editor.talk.addLine'))}</button>${tools}</section>`;
  }

  private lineHtml(i: number, j: number, l: DialogueLine, n: number): string {
    const id = `${i}:${j}`;
    const moods = Math.max(3, this.portraits()(l.face)?.moods.length ?? 0, (l.mood ?? 0) + 1);
    const moodOpts = Array.from({ length: Math.min(5, moods) }, (_, k) => `<option value="${k}" ${(l.mood ?? 0) === k ? 'selected' : ''}>${esc(t(`editor.talk.moods.m${k}`))}</option>`).join('');
    let picker = '';
    if (this.facePick === id) {
      picker = this.faceGroups()
        .map((g) => `<h4>${esc(g.title)}</h4><div class="talk-faces">${g.faces
          .map((f) => `<button class="talk-pick${f === l.face ? ' on' : ''}" data-cmd="talkFaceSet" data-id="${id}" data-face="${esc(f)}" title="${esc(speakerName(f))}">${this.faceImg(f)}<span>${esc(speakerName(f))}</span></button>`)
          .join('')}</div>`)
        .join('');
      picker = `<div class="talk-picker">${picker}</div>`;
    }
    return `<div class="talk-line${l.right ? ' right' : ''}">
      <button class="talk-pick" data-cmd="talkFace" data-id="${id}" title="${esc(t('editor.talk.face'))}">${this.faceImg(l.face, l.mood ?? 0, !!l.right)}</button>
      <div class="talk-main"><div class="ed-line"><b>${esc(speakerName(l.face))}</b>
        <select class="ed-select" data-tl="${id}" data-lf="mood" aria-label="${esc(t('editor.talk.mood'))}">${moodOpts}</select>
        <button class="ed-chip" data-cmd="talkSide" data-id="${id}">${esc(t(l.right ? 'editor.talk.right' : 'editor.talk.left'))}</button>
        <button class="ed-chip" data-cmd="talkPlay" data-id="${id}" aria-label="${esc(t('editor.talk.preview'))}">▶</button>
        <button class="ed-chip" data-cmd="talkLineUp" data-id="${id}" ${j > 0 ? '' : 'disabled'} aria-label="▲">▲</button>
        <button class="ed-chip" data-cmd="talkLineDown" data-id="${id}" ${j + 1 < n ? '' : 'disabled'} aria-label="▼">▼</button>
        <button class="ed-chip" data-cmd="talkLineDel" data-id="${id}" aria-label="✕">✕</button></div>
        <textarea class="ew-input" data-tl="${id}" data-lf="text" data-focus rows="3" maxlength="${DIALOGUE_LIMITS.text}" placeholder="${esc(t('editor.talk.text'))}"></textarea></div></div>${picker}`;
  }

  /**
   * Writes the line texts into their boxes after drawing (they are not in the HTML, so typing
   * never redraws the panel). With `all` false, only boxes not being typed in follow the map (undo).
   */
  fillTexts(modal: HTMLElement, all: boolean): void {
    for (const ta of modal.querySelectorAll<HTMLTextAreaElement>('textarea[data-tl]')) {
      if (!all && ta === document.activeElement) continue;
      const [i, j] = lineId(ta.dataset.tl ?? '');
      const v = lineToText(this.ed.map.dialogues?.[i]?.lines[j]?.text ?? '');
      if (ta.value !== v && (all || textToLine(ta.value) !== textToLine(v))) ta.value = v;
    }
  }

  /** Shows a scene (from one of its lines) in the game's dialogue window. */
  private preview(scene: number, from = 0): void {
    const lines = (this.ed.map.dialogues?.[scene]?.lines ?? []).slice(from).filter((l) => l.text.trim());
    const first = lines[0];
    if (!first) return;
    this.stopPreview();
    let k = 0;
    const box = new DialogueBox(this.portraits(), {
      next: () => {
        const line = lines[++k];
        if (line) box.show(line);
        else this.stopPreview();
      },
      skip: () => this.stopPreview(),
    });
    box.el.classList.add('ed-preview');
    this.host.appendChild(box.el);
    box.show(first);
    let last = performance.now();
    const tick = (now: number) => {
      if (this.previewing?.box !== box) return;
      box.update(now - last);
      last = now;
      this.previewing.raf = requestAnimationFrame(tick);
    };
    this.previewing = { box, raf: requestAnimationFrame(tick) };
  }

  stopPreview(): void {
    if (!this.previewing) return;
    cancelAnimationFrame(this.previewing.raf);
    this.previewing.box.el.remove();
    this.previewing = null;
  }

  /** The panel's buttons (`talk*` commands); every one redraws. */
  click(cmd: string, id: string, el: HTMLElement): Handled {
    const ed = this.ed;
    const [i, j] = lineId(id);
    const scene = () => ed.map.dialogues?.[i];
    switch (cmd) {
      case 'talkOpen':
        this.open = this.open === i ? -1 : i;
        this.facePick = null;
        return 'touch';
      case 'talkAdd':
        ed.edit((m) => {
          (m.dialogues ??= []).push(newScene(this.defaultFace()));
        });
        this.open = (ed.map.dialogues?.length ?? 0) - 1;
        return 'touch';
      case 'talkDel':
        ed.edit((m) => {
          if (!m.dialogues?.[i]) return false;
          m.dialogues.splice(i, 1);
          if (!m.dialogues.length) delete m.dialogues;
        });
        this.open = -1;
        return 'touch';
      case 'talkUp':
      case 'talkDown': {
        const by = cmd === 'talkUp' ? -1 : 1;
        if (ed.edit((m) => !!m.dialogues && moveItem(m.dialogues, i, by))) this.open = i + by;
        this.facePick = null;
        return 'touch';
      }
      case 'talkScene':
        this.preview(i);
        return 'touch';
      case 'talkPlay':
        this.preview(i, j);
        return 'touch';
      case 'talkLineAdd':
        ed.edit(() => {
          const lines = scene()?.lines;
          if (!lines) return false;
          const n = lines.length;
          // Speakers take turns: the line before last's speaker, or the other army's CO facing them.
          const like = n >= 2 ? lines[n - 2] : undefined;
          const last = lines[n - 1];
          lines.push({
            face: like?.face ?? (last ? this.defaultFace(1) : this.defaultFace()),
            ...((like ? like.right : last ? !last.right : false) ? { right: true } : {}),
            text: '',
          });
        });
        this.facePick = null;
        return 'touch';
      case 'talkLineDel':
        ed.edit((m) => {
          const lines = scene()?.lines;
          if (!lines) return false;
          lines.splice(j, 1);
          if (!lines.length && m.dialogues) {
            m.dialogues.splice(i, 1);
            if (!m.dialogues.length) delete m.dialogues;
            // The scene is gone: do not open the one that took its place.
            this.open = -1;
          }
        });
        this.facePick = null;
        return 'touch';
      case 'talkLineUp':
      case 'talkLineDown':
        ed.edit(() => {
          const lines = scene()?.lines;
          return !!lines && moveItem(lines, j, cmd === 'talkLineUp' ? -1 : 1);
        });
        this.facePick = null;
        return 'touch';
      case 'talkSide':
        ed.edit(() => {
          const l = scene()?.lines[j];
          if (!l) return false;
          if (l.right) delete l.right;
          else l.right = true;
        });
        return 'touch';
      case 'talkFace':
        this.facePick = this.facePick === id ? null : id;
        return 'touch';
      case 'talkFaceSet': {
        const face = el.dataset.face ?? '';
        ed.edit(() => {
          const l = scene()?.lines[j];
          if (!l) return false;
          l.face = face;
          const moods = this.portraits()(face)?.moods.length ?? 3;
          if ((l.mood ?? 0) >= Math.max(3, moods)) delete l.mood;
        });
        this.facePick = null;
        return 'touch';
      }
    }
    return null;
  }

  /** The scene fields (`data-talk`) and a line's mood (`data-tl`); false when the field is not the panel's. */
  change(d: DOMStringMap, value: string, checked: boolean): boolean {
    if (d.talk !== undefined && d.tf) {
      const i = Number(d.talk);
      const field = d.tf;
      this.ed.edit((m) => {
        const sc = m.dialogues?.[i];
        return !!sc && setSceneField(sc, m.players.length, field, value, checked);
      });
    } else if (d.tl !== undefined && d.lf === 'mood') {
      const [i, j] = lineId(d.tl);
      this.ed.edit((m) => {
        const l = m.dialogues?.[i]?.lines[j];
        if (!l) return false;
        const v = Number(value);
        if (v > 0) l.mood = v;
        else delete l.mood;
      });
    } else return false;
    return true;
  }

  /** Typing a line: the map follows each key, one undo step per box (see `focus`). */
  input(el: HTMLTextAreaElement): void {
    const [i, j] = lineId(el.dataset.tl ?? '');
    const text = textToLine(el.value);
    this.ed.edit((m) => {
      const l = m.dialogues?.[i]?.lines[j];
      if (!l || l.text === text) return false;
      l.text = text;
    });
  }

  /** A line's box gains or loses the focus: typing in it is one stroke. */
  focus(on: boolean): void {
    if (on) this.ed.strokeStart();
    else this.ed.strokeEnd();
  }
}

/** Sets a scene's moment field from its input (`data-tf`); false when nothing changed. */
export function setSceneField(sc: MapDialogue, players: number, field: string, value: string, checked: boolean): boolean {
  const w = sc.when;
  const v = intOrNull(value);
  if (field === 'type') {
    const type = value as DialogueWhen['type'];
    if (type === w.type) return false;
    sc.when =
      type === 'turn' ? { type, day: 1, player: 0 }
      : type === 'select' ? { type, unit: 'infantry', player: 0 }
      : type === 'end' ? { type, winner: 0 }
      : type === 'start' ? { type }
      : { type, player: 0 };
    if (type === 'start' || type === 'end') delete sc.repeat;
  } else if (field === 'repeat') {
    if (checked) sc.repeat = true;
    else delete sc.repeat;
  } else if (field === 'unit' && w.type === 'select') w.unit = value as UnitTypeId;
  else if (field === 'full' && w.type === 'meter') {
    if (value) w.full = value === 'true';
    else delete w.full;
  } else if (field === 'of' && (w.type === 'meter' || w.type === 'power')) {
    if (v === null || Number.isNaN(v)) delete w.of;
    else w.of = v;
  } else if ((field === 'half' || field === 'onTurn') && (w.type === 'meter' || w.type === 'power' || w.type === 'fuel' || w.type === 'hurt')) {
    if (field === 'half' && w.type === 'fuel') {
      if (checked) w.half = true;
      else {
        delete w.half;
        delete w.unit;
      }
    } else if (field === 'onTurn') {
      if (checked) w.onTurn = true;
      else delete w.onTurn;
    } else return false;
  } else if (field === 'unit' && (w.type === 'build' || w.type === 'hurt' || w.type === 'fuel')) {
    if (value) w.unit = value as UnitTypeId;
    else delete w.unit;
  } else if ((field === 'day' || field === 'player') && w.type !== 'start' && w.type !== 'end') {
    if (v === null || Number.isNaN(v) || v < (field === 'day' ? 1 : 0)) delete w[field];
    else w[field] = Math.min(field === 'day' ? 99 : players - 1, v);
  } else if (field === 'winner' && w.type === 'end') {
    if (v === null || Number.isNaN(v)) delete w.winner;
    else w.winner = v;
  } else return false;
  return true;
}
