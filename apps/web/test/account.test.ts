import { describe, expect, it, vi } from 'vitest';
import { OnlineError, type Profile } from '@awm/online';
import { t } from '../src/i18n/index.js';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Account, type SignInReturn } from '../src/ui/account.js';
import { battlesReturn, onlineReturn, type OnlinePlace } from '../src/ui/online/sign-in-return.js';
import { savePreview } from '../src/ui/options-saves.js';

/** The account over a service that signs in and out in memory. */
function setup(signedIn = false) {
  let me: Profile | null = signedIn ? { id: 'u1', name: 'Ann' } : null;
  const service = {
    remote: true,
    user: () => me,
    requestCode: vi.fn(async () => {}),
    verifyCode: vi.fn(async () => {
      return (me = { id: 'u1', name: 'Ann' });
    }),
    rename: vi.fn(async (name: string) => {
      return (me = { id: 'u1', name });
    }),
    signOut: vi.fn(async () => {
      me = null;
    }),
    deleteAccount: vi.fn(async () => {
      me = null;
    }),
  };
  const host = { redraw: vi.fn(), sound: vi.fn(), privacy: vi.fn() };
  const account = new Account(service, host);
  const cmds = () => account.rows().map((r) => r.cmd);
  return { account, service, host, cmds };
}

const back = (): SignInReturn => ({ done: vi.fn(), cancel: vi.fn() });
/** Lets a call to the service finish. */
const settle = () => new Promise<void>((done) => setTimeout(done, 0));
const signIn = async (account: Account) => {
  account.press('sendCode', { email: ' a@b.c ' });
  await settle();
  account.press('verify', { code: '12345678' });
};

describe('the Account tab', () => {
  it('lists its rows signed out and signed in', () => {
    expect(setup().cmds()).toEqual(['signIn', 'privacy']);
    const { account, cmds } = setup(true);
    expect(cmds()).toEqual(['rename', 'signOut', 'deleteAccount', 'privacy']);
    expect(account.preview(0)).toContain(t('online.signedInAs', { name: 'Ann' }));
    expect(account.preview(2)).toContain(t('account.kept').slice(0, 20));
    expect(account.preview(3)).toContain(t('privacy.hint').slice(0, 20));
  });

  it('opens its windows and closes them on the tab', async () => {
    const { account, host } = setup(true);
    for (const [row, title] of [[0, 'online.rename'], [2, 'account.delete']] as const) {
      account.open(row);
      expect(account.windowSpec()?.title).toBe(t(title));
      account.close();
      expect(account.windowSpec()).toBeNull();
    }
    account.open(3);
    expect(host.privacy).toHaveBeenCalledWith(null);
  });

  it('signs in from the tab and stays there', async () => {
    const { account, service, cmds } = setup();
    account.open(0);
    await signIn(account);
    await settle();
    expect(service.verifyCode).toHaveBeenCalledWith('a@b.c', '12345678');
    expect(account.windowSpec()).toBeNull();
    expect(cmds()).toContain('signOut');
  });

  it('gives the player back to the screen that asked, once signed in', async () => {
    const { account, host } = setup();
    const from = back();
    account.signIn(from);
    account.press('privacy', {});
    expect(host.privacy).toHaveBeenCalledWith(from);
    await signIn(account);
    await settle();
    expect(from.done).toHaveBeenCalledTimes(1);
    expect(from.cancel).not.toHaveBeenCalled();
  });

  it('gives the player back when the window is closed, and only once', async () => {
    const { account } = setup();
    const from = back();
    account.signIn(from);
    account.press('sendCode', { email: 'a@b.c' });
    await settle();
    account.press('verify', { code: '1' });
    // B while the server is still answering.
    account.close();
    await settle();
    expect(from.cancel).toHaveBeenCalledTimes(1);
    expect(from.done).not.toHaveBeenCalled();
  });

  it('keeps the window open on a refused code', async () => {
    const { account, service } = setup();
    service.verifyCode.mockRejectedValueOnce(new OnlineError('badCode'));
    const from = back();
    account.signIn(from);
    await signIn(account);
    await settle();
    expect(account.windowSpec()?.status).toBe(t('online.errors.badCode'));
    expect(from.done).not.toHaveBeenCalled();
  });

  it('says the account is deleted, once the name is typed', async () => {
    const { account, service, cmds } = setup(true);
    account.open(2);
    account.press('deleteAccount', { name: 'no' });
    expect(account.windowSpec()?.status).toBe(t('account.wrongName'));
    account.press('deleteAccount', { name: 'ann' });
    await settle();
    expect(service.deleteAccount).toHaveBeenCalled();
    expect(account.windowSpec()).toBeNull();
    expect(cmds()).toEqual(['signIn', 'privacy']);
    expect(account.preview(0)).toContain(t('account.deletedOk'));
  });
});

describe('the way back from signing in', () => {
  const query = { text: '', sort: 'top', base: '' } as const;
  const ways = (place: OnlinePlace) => {
    const app = { resume: vi.fn(), leave: vi.fn() };
    const r = onlineReturn(place, app);
    return { app, r };
  };

  it('returns to the community maps both ways', () => {
    const place: OnlinePlace = { tab: 'mine', query };
    const { app, r } = ways(place);
    r.done();
    r.cancel();
    expect(app.resume.mock.calls).toEqual([[place], [place]]);
    expect(app.leave).not.toHaveBeenCalled();
  });

  it('leaves when the sign-in of a publication is closed', () => {
    const { app, r } = ways({ tab: 'maps', query, open: { kind: 'publish', map: DEMO_MAPS.island, localId: 'x' } });
    r.cancel();
    expect(app.leave).toHaveBeenCalled();
    expect(app.resume).not.toHaveBeenCalled();
    r.done();
    expect(app.resume).toHaveBeenCalled();
  });

  it('drops the battle link only when the window is closed', () => {
    const app = { resume: vi.fn(), dropLink: vi.fn() };
    const r = battlesReturn('waiting', app);
    r.done();
    expect(app.dropLink).not.toHaveBeenCalled();
    r.cancel();
    expect(app.dropLink).toHaveBeenCalled();
    expect(app.resume.mock.calls).toEqual([['waiting'], ['waiting']]);
  });
});

describe('the cloud save, signed out', () => {
  it('says first that choosing it leads to the sign-in', () => {
    const out = savePreview(0, { status: 'signedOut', message: null });
    expect(out).toContain('Options › Account');
    expect(out).not.toContain(t('saves.retryHint'));
    expect(savePreview(0, { status: 'synced', message: null })).toContain(t('saves.retryHint'));
  });
});
