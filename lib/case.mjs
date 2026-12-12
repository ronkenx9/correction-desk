import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

export const correctedFile = new URL('../fixtures/tideglass-v2.json', import.meta.url);
export const correctedBytes = readFileSync(correctedFile);
export const fingerprint = createHash('sha256').update(correctedBytes).digest('hex');
export const caseId = 'TG-103';
export const base = {
  title: 'Tideglass Ferry · TG-103 arrival correction',
  description: 'A contributor says the published morning timetable shows the wrong arrival for one crossing. Synthetic dataset; no real operator or passenger data.',
  caseId,
  source: JSON.parse(readFileSync(new URL('../fixtures/tideglass-v1.json', import.meta.url))),
  corrected: JSON.parse(correctedBytes),
  note: 'Trip TG-103 departs at 09:40. An 18-minute crossing puts arrival at 09:58, not 10:58. The other three rows are unchanged.',
  sha256: fingerprint,
  amount: '0.25'
};

export function initial(mode) {
  return {...base, mode, approved: false,
    storage: {status: 'pending', detail: 'No pinned revision has been verified.'},
    payment: {status: 'unpaid', detail: 'No payment has been recorded.'}};
}

export class DeskError extends Error {
  constructor(message, status = 409) { super(message); this.status = status; }
}

export function checkFingerprint(sha256) {
  if (sha256 !== fingerprint) throw new DeskError('The selected revision has changed. Reload and review the exact bytes.');
}
