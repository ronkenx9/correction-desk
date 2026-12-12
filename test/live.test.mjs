import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {fingerprint} from '../lib/case.mjs';
import {adapter, liveReader} from '../lib/live.mjs';
import {operator} from '../lib/operator.mjs';

const evidence = fileURLToPath(new URL('../evidence/testnet', import.meta.url));
const read = name => JSON.parse(readFileSync(join(evidence, name + '.json'), 'utf8'));
const copy = edit => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-live-'));
  cpSync(evidence, dir, {recursive: true});
  edit(dir);
  return dir;
};

describe('recorded testnet run (network; set DESK_LIVE=1)', {skip: process.env.DESK_LIVE !== '1', timeout: 300000}, () => {
  it('verifies the stored revision and the payment from public records alone', async () => {
    const view = await liveReader(evidence).read();
    assert.equal(view.approved, true);
    assert.equal(view.storage.status, 'verified');
    assert.equal(view.storage.sha256, fingerprint);
    assert.equal(view.storage.retrieved, true);
    assert.ok(Number(view.storage.currentEpoch) < Number(view.storage.endEpoch));
    assert.equal(view.payment.status, 'paid');
    assert.equal(view.payment.chainId, 5042002);
    assert.equal(view.payment.amountMicroUsdc, '250000');
    assert.equal(view.payment.txHash, read('transaction').txHash);
    const prepared = await adapter('arc', ['prepare', join(evidence, 'locator.json'), join(evidence, 'terms.json')]);
    assert.equal(view.payment.memoId, prepared.memoId);
    assert.equal(prepared.memoId, read('payment-attempt').memoId);
  });

  it('does not accept the payment for a different stored revision of the same bytes', async () => {
    const dir = copy(d => writeFileSync(join(d, 'locator.json'), JSON.stringify({...read('locator'), entryId: 0, blobObjectId: '0x4b41550c7b2781429fdef57ecfcea55ea32f283bb52102f45fb6acddbbd9978c'})));
    try {
      const view = await liveReader(dir).read();
      assert.notEqual(view.payment.status, 'paid');
    } finally {rmSync(dir, {recursive: true, force: true});}
  });

  it('does not accept the payment for a different contributor', async () => {
    const other = '0x00000000000000000000000000000000000000aa';
    const dir = copy(d => {
      const terms = {...read('terms'), payee: other};
      writeFileSync(join(d, 'terms.json'), JSON.stringify(terms));
      writeFileSync(join(d, 'approval.json'), JSON.stringify({...read('approval'), terms}));
    });
    try {
      const view = await liveReader(dir).read();
      assert.equal(view.storage.status, 'verified');
      assert.notEqual(view.payment.status, 'paid');
    } finally {rmSync(dir, {recursive: true, force: true});}
  });

  it('refuses to pay again for the recorded revision', async () => {
    const dir = copy(() => {});
    try {
      const prepared = await operator(dir).prepare();
      await assert.rejects(operator(dir).pay(prepared.memoId), /already pinned/);
    } finally {rmSync(dir, {recursive: true, force: true});}
  });
});
