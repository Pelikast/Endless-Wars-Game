/**
 * The player's account (the Account tab of Options): its rows and their previews, and the windows
 * to sign in (also asked from other screens, which get the player back), rename and delete.
 */
import { cleanName, type OnlineService, type Profile } from '@awm/online';
import { t } from '../i18n/index.js';
import { esc } from './dom.js';
import { onlineErrorText } from './online/text.js';
import { formButton, paraLine, type FormLine, type FormSpec } from './widgets/form.js';
import type { ListRow } from './widgets/list.js';

/** Where the sign-in window leads when another screen asked for it: signed in (`done`) or closed (`cancel`). */
export interface SignInReturn {
  done(): void;
  cancel(): void;
}

/** What the account needs from the screen that shows it. */
export interface AccountHost {
  /** Draws the rows, the preview and the window (`windowSpec`) again, opening or closing it. */
  redraw(): void;
  sound(use: string): void;
  /** Opens the privacy and rules page; `back`: the sign-in asked from elsewhere, to take up again after it. */
  privacy(back: SignInReturn | null): void;
}

/** The part of the online service the account calls. */
export type AccountService = Pick<OnlineService, 'remote' | 'user' | 'requestCode' | 'verifyCode' | 'rename' | 'signOut' | 'deleteAccount'>;

type AccountRow = 'signIn' | 'rename' | 'signOut' | 'deleteAccount' | 'privacy';
type Win = { kind: 'signin'; back: SignInReturn | null } | { kind: 'rename' } | { kind: 'delete' };

const ROW_LABELS: Record<AccountRow, string> = { signIn: 'online.signIn', rename: 'online.rename', signOut: 'online.signOut', deleteAccount: 'account.delete', privacy: 'privacy.title' };

export function signInSpec(s: { email: string; codeSent: boolean }, remote: boolean, status: string): FormSpec {
  const lines: FormLine[] = [paraLine(t('online.signInHint'))];
  if (!remote) lines.push(paraLine(t('online.localOnly'), 'ew-ptext ew-dim'));
  lines.push({ kind: 'field', id: 'email', type: 'email', label: t('online.email'), value: s.email, max: 254, submit: 'sendCode' });
  if (s.codeSent) lines.push(paraLine(t('online.codeSent', { email: s.email })), { kind: 'field', id: 'code', type: 'code', label: t('online.code'), value: '', max: 12, submit: 'verify' });
  return {
    title: t('online.signIn'),
    lines,
    buttons: [formButton('sendCode', t('online.sendCode'), !s.codeSent), ...(s.codeSent ? [formButton('verify', t('online.verify'), true)] : []), formButton('privacy', t('privacy.title'))],
    status,
    ...(s.codeSent ? { focus: 'code' } : {}),
  };
}

export function renameSpec(me: Profile, status: string): FormSpec {
  return {
    title: t('online.rename'),
    lines: [paraLine(t('online.newName')), { kind: 'field', id: 'name', label: t('online.name'), value: me.name, max: 24 }],
    buttons: [formButton('rename', t('online.rename'), true)],
    status,
  };
}

/**
 * Deleting the account: what is erased, what stays, and the player's name to
 * type before the button acts (the project has no `confirm()`: typing the name
 * is the deliberate second step).
 */
export function deleteAccountSpec(me: Profile, status: string): FormSpec {
  return {
    title: t('account.delete'),
    lines: [
      paraLine(t('account.erased')),
      paraLine(t('account.kept')),
      paraLine(t('account.device'), 'ew-ptext ew-dim'),
      paraLine(t('account.typeName', { name: me.name })),
      { kind: 'field', id: 'name', label: t('online.name'), value: '', max: 24, submit: 'deleteAccount' },
    ],
    buttons: [formButton('privacy', t('privacy.title')), formButton('deleteAccount', t('account.confirm'))],
    status,
    // The cursor starts away from the field and the deleting button: the window opens on its first lines.
    focus: 'privacy',
  };
}

/** True when the name typed to confirm the deletion is the player's (spaces and letter case aside). */
export const confirmsDeletion = (typed: string, me: Profile): boolean => cleanName(typed)?.toLowerCase() === me.name.toLowerCase();

export class Account {
  private win: Win | null = null;
  private email = '';
  private codeSent = false;
  private status = '';
  private busy = false;

  constructor(
    private service: AccountService,
    private host: AccountHost,
  ) {}

  private entries(): AccountRow[] {
    return this.service.user() ? ['rename', 'signOut', 'deleteAccount', 'privacy'] : ['signIn', 'privacy'];
  }

  rows(): ListRow[] {
    return this.entries().map((cmd) => ({ html: `<span class="ew-name ew-action">${esc(t(ROW_LABELS[cmd]))}</span>`, cmd }));
  }

  preview(i: number): string {
    const row = this.entries()[i];
    const status = this.statusText();
    const head = status ? `<p class="ew-ptext ew-status" role="status">${esc(status)}</p>` : '';
    if (row === 'deleteAccount') return `${head}<p class="ew-ptext">${esc(t('account.erased'))}</p><p class="ew-ptext">${esc(t('account.kept'))}</p>`;
    if (row === 'privacy') return `${head}<p class="ew-ptext">${esc(t('privacy.hint'))}</p>`;
    const me = this.service.user();
    const about = me ? t('online.signedInAs', { name: me.name }) : t('online.signInHint');
    const local = this.service.remote ? '' : `<p class="ew-ptext ew-dim">${esc(t('online.localOnly'))}</p>`;
    return `${head}<p class="ew-ptext">${esc(about)}</p>${local}`;
  }

  /** A on row `i`. */
  open(i: number): void {
    const row = this.entries()[i];
    if (!row || this.busy) return;
    this.host.sound('ui:confirm');
    if (row === 'signIn') this.show({ kind: 'signin', back: null });
    else if (row === 'rename') this.show({ kind: 'rename' });
    else if (row === 'deleteAccount') this.show({ kind: 'delete' });
    else if (row === 'privacy') this.host.privacy(null);
    else void this.run(() => this.service.signOut());
  }

  /** The sign-in window, asked by another screen: both ways out lead back there. */
  signIn(back: SignInReturn): void {
    this.show({ kind: 'signin', back });
  }

  /** The window open over the list, or null. */
  windowSpec(): FormSpec | null {
    const win = this.win;
    const me = this.service.user();
    const status = this.statusText();
    if (win?.kind === 'signin') return signInSpec({ email: this.email, codeSent: this.codeSent }, this.service.remote, status);
    if (win?.kind === 'rename' && me) return renameSpec(me, status);
    if (win?.kind === 'delete' && me) return deleteAccountSpec(me, status);
    return null;
  }

  press(id: string, values: Record<string, string>): void {
    const win = this.win;
    if (this.busy || !win) return;
    if (id === 'privacy') return this.host.privacy(win.kind === 'signin' ? win.back : null);
    if (id === 'deleteAccount') return this.deleteAccount(values.name ?? '');
    if (id === 'sendCode') {
      this.email = values.email?.trim() ?? '';
      void this.run(async () => {
        await this.service.requestCode(this.email);
        this.codeSent = true;
      });
    } else if (id === 'verify' && win.kind === 'signin') {
      void this.run(async () => {
        await this.service.verifyCode(this.email, values.code ?? '');
        this.codeSent = false;
        // Closed or left while the server answered: that way out was already taken.
        if (this.win !== win) return;
        this.win = null;
        win.back?.done();
      });
    } else if (id === 'rename') {
      void this.run(async () => {
        await this.service.rename(values.name ?? '');
        this.win = null;
      });
    }
  }

  /** B in the window. */
  close(): void {
    const win = this.win;
    this.host.sound('ui:close');
    this.status = '';
    this.win = null;
    if (win?.kind === 'signin' && win.back) return win.back.cancel();
    this.host.redraw();
  }

  /** The screen is left: an answer still awaited leads nowhere. */
  leave(): void {
    this.win = null;
  }

  private show(win: Win): void {
    this.win = win;
    this.host.redraw();
  }

  /** Deletes the account once the player typed their name: signed out after, this device's data untouched. */
  private deleteAccount(typed: string): void {
    const me = this.service.user();
    if (!me) return;
    if (!confirmsDeletion(typed, me)) {
      this.status = t('account.wrongName');
      return this.host.redraw();
    }
    void this.run(async () => {
      await this.service.deleteAccount();
      this.win = null;
      this.status = t('account.deletedOk');
    });
  }

  private statusText(): string {
    return this.busy ? t('online.loading') : this.status;
  }

  /** Runs a call to the service: "loading" meanwhile, its error as the status line. */
  private async run(f: () => Promise<void>): Promise<void> {
    this.busy = true;
    this.status = '';
    this.host.redraw();
    try {
      await f();
    } catch (e) {
      this.status = onlineErrorText(e);
    }
    this.busy = false;
    this.host.redraw();
  }
}
