import { localJson } from '../storage.js';
import { devMatches } from '../ui/boot.js';

/**
 * Online battles are shown on this device (until version 0.2.0, docs/MATCHES.md): `?dev=matches`,
 * once seen, is kept in `awm-dev-matches`, so the app added to the home screen (which starts at the
 * manifest's address, without it) shows the battles and the notifications' line too.
 */
const remembered = localJson<true>('awm-dev-matches');

export const battlesShown = devMatches(location.search, remembered.load() === true);
if (battlesShown) remembered.save(true);
