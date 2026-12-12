import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {initial, checkFingerprint, DeskError, fingerprint} from './case.mjs';

export function rehearsal(dir) {
  mkdirSync(dir, {recursive: true, mode: 0o700});
  const db = new DatabaseSync(join(dir, 'rehearsal.sqlite'));
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS desk (digest TEXT PRIMARY KEY, state TEXT NOT NULL)');
  const get = db.prepare('SELECT state FROM desk WHERE digest=?');
  const put = db.prepare('INSERT OR REPLACE INTO desk VALUES (?,?)');
  const read = () => ({...initial('rehearsal'), ...JSON.parse(get.get(fingerprint)?.state ?? '{}')});
  function action({action,sha256,fault}) {
    checkFingerprint(sha256);
    if (fault && !((action === 'pay' && fault === 'payment') || (action === 'store' && fault === 'storage'))) throw new DeskError('Unknown rehearsal fault.', 400);
    db.exec('BEGIN IMMEDIATE');
    try {
      let s = read();
      switch (action) {
      case 'reset': s = initial('rehearsal'); break;
      case 'approve': s.approved = true; break;
      case 'store':
        if (!s.approved) throw new DeskError('Approve the exact revision before storing it.');
        if (s.storage.status !== 'verified') s.storage = fault ?
          {status:'failed', detail:'Simulated storage outage. No revision was verified and nothing was paid.'} :
          {status:'verified', detail:'Rehearsal only: fixture bytes match. Certification and retention below are simulated.', certifiedEpoch:480, currentEpoch:481, endEpoch:494, retrieved:true, deletable:true};
        break;
      case 'pay':
        if (!s.approved || s.storage.status !== 'verified') throw new DeskError('A verified, approved revision is required before payment.');
        if (s.payment.status !== 'paid') s.payment = fault ?
          {status:'failed', detail:'Simulated signer rejection before broadcast. No funds moved.'} :
          {status:'paid', detail:'Local rehearsal receipt only. No USDC moved and no Arc transaction exists.', payouts:1};
        break;
      case 'verify': break;
      default: throw new DeskError('Unknown action.',400);
      }
      const {approved,storage,payment} = s;
      put.run(fingerprint, JSON.stringify({approved,storage,payment}));
      db.exec('COMMIT');
      return s;
    } catch (err) {db.exec('ROLLBACK'); throw err;}
  }
  return {read,action,close:()=>db.close()};
}
