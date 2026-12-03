// Stores a problem report the player asked to send ("Report a problem", then "Send"): their short text
// and the document the game made, checked by `checkProblemReport` (packages/online/src/problems.ts).
// Anyone may send, signed in or not: a signed-in sender's reports are kept under their account (and
// erased with it), the others under none. `submit_problem_report` holds the limits and the 90-day
// retention (migration 20261203150000_problem_reports.sql).
import { admin, caller, CHECK_VIOLATION, fail, json, serve, TOO_MANY } from '../_shared/http.ts';
import { checkProblemReport } from '../_shared/awm.js';

serve(async (body, req) => {
  const checked = checkProblemReport(body);
  if (!checked.ok) return fail('invalid', checked.reason);
  const db = admin();
  // A missing, expired or forged token sends the report with no account.
  const me = await caller(req, db);
  const { message, document, appVersion } = checked.value;
  const { data, error } = await db.rpc('submit_problem_report', { p_user: me, p_app_version: appVersion, p_message: message, p_document: document });
  if (error?.code === TOO_MANY) return fail('invalid', error.message === 'problemsFull' ? 'problemsFull' : 'tooMany', 429);
  if (error?.code === CHECK_VIOLATION) return fail('invalid', 'problemSize');
  if (error || data === null) throw error ?? new Error('no report stored');
  return json({ id: String(data) });
});
