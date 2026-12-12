import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Wallet } from 'ethers';

export function journal(path = join(homedir(), '.correction-desk-arc')) {
  process.umask(0o077);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw Error('Private directory required');
  const db = new DatabaseSync(join(path, 'desk.sqlite'));
  db.exec(`PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS wallets(role TEXT PRIMARY KEY, secret TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS attempts(job TEXT PRIMARY KEY, intent TEXT NOT NULL, hash TEXT UNIQUE NOT NULL, nonce INTEGER UNIQUE NOT NULL)`);
  const get = job => db.prepare('SELECT * FROM attempts WHERE job=?').get(job);
  return {
    close: () => db.close(),
    wallet(role) {
      if (!['payer', 'payee'].includes(role)) throw Error('Invalid wallet role');
      const select = () => db.prepare('SELECT secret FROM wallets WHERE role=?').get(role);
      let row = select();
      if (!row) {
        db.prepare('INSERT OR IGNORE INTO wallets VALUES (?,?)').run(role, Wallet.createRandom().privateKey);
        row = select();
      }
      return new Wallet(row.secret);
    },
    get,
    claim(job, intent, hash, nonce) {
      const result = db.prepare('INSERT OR IGNORE INTO attempts VALUES (?,?,?,?)').run(job, intent, hash, nonce);
      if (result.changes !== 1 && !get(job)) throw Error('This nonce is reserved; reconcile the earlier attempt');
      return result.changes === 1;
    }
  };
}
