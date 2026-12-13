import {describe, it, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, relative, isAbsolute} from 'node:path';
import {fingerprint, caseId} from '../lib/case.mjs';
import {rehearsal} from '../lib/rehearsal.mjs';
import {liveReader, pin} from '../lib/live.mjs';
import {serve, settings, embedder} from '../server.mjs';
import {request} from 'node:http';

const dirs = [];
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'desk-test-'));
  dirs.push(d);
  return d;
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), {recursive: true, force: true});
});

describe('rehearsal state machine & failure paths', () => {
  it('starts unpaid and pending, requires approval before store, and verified storage before pay', () => {
    const d = rehearsal(tempDir());
    const initial = d.read();
    assert.equal(initial.mode, 'rehearsal');
    assert.equal(initial.caseId, caseId);
    assert.equal(initial.approved, false);
    assert.equal(initial.storage.status, 'pending');
    assert.equal(initial.payment.status, 'unpaid');

    assert.throws(() => d.action({action: 'store', sha256: fingerprint}), /Approve the exact revision/);
    assert.throws(() => d.action({action: 'pay', sha256: fingerprint}), /verified, approved revision/);
    assert.throws(() => d.action({action: 'approve', sha256: '0'.repeat(64)}), /selected revision has changed/);

    const approved = d.action({action: 'approve', sha256: fingerprint});
    assert.equal(approved.approved, true);

    const storeFailed = d.action({action: 'store', sha256: fingerprint, fault: 'storage'});
    assert.equal(storeFailed.storage.status, 'failed');
    assert.equal(storeFailed.payment.status, 'unpaid');
    assert.throws(() => d.action({action: 'pay', sha256: fingerprint}), /verified, approved revision/);

    const stored = d.action({action: 'store', sha256: fingerprint});
    assert.equal(stored.storage.status, 'verified');
    assert.equal(stored.storage.retrieved, true);
    assert.ok(stored.storage.currentEpoch < stored.storage.endEpoch);

    const payFailed = d.action({action: 'pay', sha256: fingerprint, fault: 'payment'});
    assert.equal(payFailed.payment.status, 'failed');

    const paid = d.action({action: 'pay', sha256: fingerprint});
    assert.equal(paid.payment.status, 'paid');
    assert.equal(paid.payment.payouts, 1);

    const paidAgain = d.action({action: 'pay', sha256: fingerprint});
    assert.equal(paidAgain.payment.payouts, 1);

    const reset = d.action({action: 'reset', sha256: fingerprint});
    assert.equal(reset.approved, false);
    assert.equal(reset.storage.status, 'pending');
    assert.equal(reset.payment.status, 'unpaid');
    d.close();
  });
});

describe('liveReader verification & reconciliation', () => {
  const payer = '0x1111111111111111111111111111111111111111';
  const payee = '0x2222222222222222222222222222222222222222';
  const locator = {
    network: 'testnet',
    publicationId: '0xpub',
    collection: 'corrections',
    entryId: 1,
    revision: 0,
    blobObjectId: '0xobj',
    blobId: 'blob-1',
    sha256: fingerprint
  };
  const terms = {jobId: caseId, payer, payee, amountMicroUsdc: '250000'};

  it('surfaces verified storage and paid receipt independently, and blocks mutation via HTTP', async () => {
    const dir = tempDir();
    pin(dir, 'terms', terms);
    pin(dir, 'approval', {sha256: fingerprint, terms, approvedAt: '2026-12-11T00:00:00Z'});
    pin(dir, 'locator', locator);
    pin(dir, 'transaction', {txHash: '0x' + 'ab'.repeat(32)});

    const reader = liveReader(dir, async (which) => {
      if (which === 'storage') {
        return {
          verified: true,
          locator,
          certification: {certifiedEpoch: 100, currentEpoch: 101, endEpoch: 110, deletable: true}
        };
      }
      if (which === 'arc') {
        return {
          status: 'verified',
          txHash: '0x' + 'ab'.repeat(32),
          chainId: 5042002,
          blockNumber: '123',
          memoLogIndex: 0,
          transferLogIndex: 1,
          amountMicroUsdc: '250000'
        };
      }
      throw new Error('unexpected');
    });

    const state = await reader.read();
    assert.equal(state.mode, 'testnet');
    assert.equal(state.approved, true);
    assert.equal(state.storage.status, 'verified');
    assert.equal(state.storage.endEpoch, 110);
    assert.equal(state.payment.status, 'paid');
    assert.equal(state.payment.txHash, '0x' + 'ab'.repeat(32));

    assert.throws(() => reader.action({action: 'pay', sha256: fingerprint}), /read-only/i);
  });

  it('marks storage unavailable if expired or verifier fails, and payment pending if attempt exists without confirmed tx', async () => {
    const dir = tempDir();
    pin(dir, 'terms', terms);
    pin(dir, 'approval', {sha256: fingerprint, terms});
    pin(dir, 'locator', locator);
    pin(dir, 'payment-attempt', {memoId: '0x' + 'cc'.repeat(32)});

    const reader = liveReader(dir, async (which) => {
      if (which === 'storage') {
        return {
          verified: true,
          locator,
          certification: {certifiedEpoch: 100, currentEpoch: 110, endEpoch: 110, deletable: true}
        };
      }
      throw new Error('unexpected');
    });
    const state = await reader.read();
    assert.equal(state.storage.status, 'unavailable');
    assert.equal(state.payment.status, 'pending');
  });
});

describe('first load while the live check runs', () => {
  it('shows the recorded locator and transaction as unverified, then the verified result', async () => {
    const dir = tempDir();
    const terms = {jobId: caseId, payer: '0x1111111111111111111111111111111111111111', payee: '0x2222222222222222222222222222222222222222', amountMicroUsdc: '250000'};
    const locator = {network: 'testnet', publicationId: '0xpub', collection: 'corrections', entryId: 1, revision: 0, blobObjectId: '0xobj', blobId: 'blob-1', sha256: fingerprint};
    const txHash = '0x' + 'ab'.repeat(32);
    pin(dir, 'terms', terms);
    pin(dir, 'approval', {sha256: fingerprint, terms});
    pin(dir, 'locator', locator);
    pin(dir, 'transaction', {txHash});
    let release, calls = 0;
    const gate = new Promise(resolve => {release = resolve;});
    const reader = liveReader(dir, async which => {
      calls++;
      await gate;
      return which === 'storage'
        ? {verified: true, locator, certification: {certifiedEpoch: 1, currentEpoch: 2, endEpoch: 3, deletable: true}}
        : {status: 'verified', txHash};
    });
    const first = reader.peek();
    assert.equal(first.checking, true);
    assert.equal(first.approved, true);
    assert.equal(first.storage.status, 'pending');
    assert.equal(first.storage.blobObjectId, '0xobj');
    assert.equal(first.storage.retrieved, undefined);
    assert.equal(first.storage.endEpoch, undefined);
    assert.equal(first.payment.status, 'pending');
    assert.equal(first.payment.txHash, txHash);
    assert.match(first.payment.detail, /not been re-verified/);
    assert.equal(reader.peek().checking, true);
    assert.equal(calls, 2);
    release();
    const done = await reader.read();
    assert.equal(done.checking, undefined);
    assert.equal(done.storage.status, 'verified');
    assert.equal(done.payment.status, 'paid');
    assert.equal(reader.peek(), done);
    assert.equal(calls, 2);
  });

  it('reports nothing recorded as unpaid, not as checking a payment', () => {
    const state = liveReader(tempDir(), async () => {throw new Error('no network');}).peek();
    assert.equal(state.approved, false);
    assert.equal(state.payment.status, 'unpaid');
    assert.equal(state.storage.blobObjectId, undefined);
  });
});

describe('adapter paths', () => {
  it('passes absolute record paths to adapters when the record directory is relative', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'desk-rel-'));
    dirs.push(dir);
    const terms = {jobId: caseId, payer: '0x1111111111111111111111111111111111111111', payee: '0x2222222222222222222222222222222222222222', amountMicroUsdc: '250000'};
    const locator = {network: 'testnet', publicationId: '0xpub', collection: 'corrections', entryId: 1, revision: 0, blobObjectId: '0xobj', blobId: 'blob-1', sha256: fingerprint};
    pin(dir, 'terms', terms);
    pin(dir, 'approval', {sha256: fingerprint, terms});
    pin(dir, 'locator', locator);
    pin(dir, 'transaction', {txHash: '0x' + 'ab'.repeat(32)});
    const seen = [];
    const reader = liveReader(relative(process.cwd(), dir), async (which, args) => {
      seen.push(...args.filter(a => a.endsWith('.json')));
      return which === 'storage'
        ? {verified: true, locator, certification: {certifiedEpoch: 1, currentEpoch: 2, endEpoch: 3, deletable: true}}
        : {status: 'verified', txHash: '0x' + 'ab'.repeat(32)};
    });
    const state = await reader.read();
    assert.equal(state.storage.status, 'verified');
    assert.equal(state.payment.status, 'paid');
    assert.ok(seen.length >= 4);
    assert.ok(seen.every(isAbsolute), seen.join(','));
  });
});

describe('public read-only hosting', () => {
  it('accepts only the configured public host and its https origin, and rechecks at most once per interval', async () => {
    let checks = 0;
    const reader = liveReader(tempDir(), async () => {checks++; throw new Error('no records');}, 60000);
    const server = serve(reader, 'desk.example.org');
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const call = (method, path, headers, body) => new Promise((resolve, reject) => {
      const req = request({host: '127.0.0.1', port: server.address().port, method, path, headers}, res => {
        let text = '';
        res.on('data', chunk => text += chunk).on('end', () => resolve({status: res.statusCode, json: () => JSON.parse(text)}));
      });
      req.on('error', reject);
      req.end(body);
    });
    const post = (headers, action = 'verify') => call('POST', '/api/action', {'Content-Type': 'application/json', ...headers}, JSON.stringify({action, sha256: fingerprint}));
    const site = {Host: 'desk.example.org', Origin: 'https://desk.example.org'};
    try {
      assert.equal((await call('GET', '/api/case', {Host: 'evil.example.net'})).status, 403);
      assert.equal((await call('GET', '/api/case', {Host: 'desk.example.org'})).status, 200);
      assert.equal((await post({Host: 'desk.example.org', Origin: 'https://evil.example.net'})).status, 403);
      assert.equal((await post({Host: 'desk.example.org', Origin: 'http://desk.example.org'})).status, 403);
      const ok = await post(site);
      assert.equal(ok.status, 200);
      assert.equal((await post(site)).json().checkedAt, ok.json().checkedAt);
      for (const action of ['approve', 'store', 'pay', 'reset']) assert.equal((await post(site, action)).status, 403);
      assert.equal(checks, 0);
      assert.equal((await post({Host: 'localhost:3817', Origin: 'https://desk.example.org'})).status, 200);
      assert.equal((await post({Host: 'localhost:3817', Origin: 'https://evil.example.net'})).status, 403);
      const health = await call('GET', '/healthz', {Host: '10.0.0.7:10000'});
      assert.equal(health.status, 200);
      assert.equal((await call('GET', '/?ref=judge', {Host: 'desk.example.org'})).status, 200);
      assert.equal((await call('GET', '/api/case?x=1', {Host: '10.0.0.7:10000'})).status, 403);
      assert.equal(checks, 0);
    } finally {
      server.close();
    }
  });

  it('allows a public host or a non-loopback bind only in read-only testnet mode', () => {
    assert.deepEqual(settings({}), {mode: 'rehearsal', publicHost: undefined, bind: '127.0.0.1', port: 3817});
    assert.throws(() => settings({DESK_MODE: 'live'}), /rehearsal or testnet/);
    assert.throws(() => settings({DESK_PUBLIC_HOST: 'desk.example.org'}), /only allowed with DESK_MODE=testnet/);
    assert.throws(() => settings({DESK_BIND: '0.0.0.0'}), /only allowed with DESK_MODE=testnet/);
    assert.throws(() => settings({RENDER_EXTERNAL_HOSTNAME: 'desk.onrender.com'}), /only allowed with DESK_MODE=testnet/);
    assert.throws(() => settings({DESK_MODE: 'testnet', DESK_BIND: '0.0.0.0'}), /needs DESK_PUBLIC_HOST/);
    assert.deepEqual(settings({DESK_MODE: 'testnet', DESK_BIND: '0.0.0.0', RENDER_EXTERNAL_HOSTNAME: 'desk.onrender.com', PORT: '10000'}),
      {mode: 'testnet', publicHost: 'desk.onrender.com', bind: '0.0.0.0', port: 10000});
    assert.equal(settings({DESK_MODE: 'testnet', DESK_PUBLIC_HOST: 'a.example', RENDER_EXTERNAL_HOSTNAME: 'b.onrender.com'}).publicHost, 'a.example');
  });

  it('takes its host from a Hugging Face Space and lets only huggingface.co frame it there', async () => {
    const env = {DESK_MODE: 'testnet', DESK_BIND: '0.0.0.0', SPACE_HOST: 'owner-correction-desk.hf.space', PORT: '7860'};
    const {publicHost} = settings(env);
    assert.equal(publicHost, 'owner-correction-desk.hf.space');
    assert.throws(() => settings({SPACE_HOST: 'owner-correction-desk.hf.space'}), /only allowed with DESK_MODE=testnet/);
    assert.equal(embedder(env, publicHost), 'https://huggingface.co');
    assert.equal(embedder({...env, DESK_PUBLIC_HOST: 'a.example'}, 'a.example'), undefined);
    assert.equal(embedder({}, undefined), undefined);
    const csp = async embed => {
      const server = serve({peek: () => ({})}, publicHost, embed);
      await new Promise(r => server.listen(0, '127.0.0.1', r));
      try {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/healthz`);
        return res.headers.get('content-security-policy');
      } finally { await new Promise(r => server.close(r)); }
    };
    assert.match(await csp(embedder(env, publicHost)), /frame-ancestors https:\/\/huggingface\.co;/);
    assert.match(await csp(undefined), /frame-ancestors 'none';/);
  });
});

describe('HTTP server security & API contract', () => {
  it('enforces loopback host, JSON content-type, and case API', async () => {
    const d = rehearsal(tempDir());
    const server = serve(d);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const {port} = server.address();
    try {
      const res1 = await fetch(`http://127.0.0.1:${port}/api/case`);
      assert.equal(res1.status, 200);
      const data = await res1.json();
      assert.equal(data.caseId, caseId);
      assert.equal(data.sha256, fingerprint);

      const resBadType = await fetch(`http://127.0.0.1:${port}/api/action`, {
        method: 'POST',
        headers: {'Content-Type': 'text/plain'},
        body: '{}'
      });
      assert.equal(resBadType.status, 415);

      const resApprove = await fetch(`http://127.0.0.1:${port}/api/action`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({action: 'approve', sha256: fingerprint})
      });
      assert.equal(resApprove.status, 200);
      const approved = await resApprove.json();
      assert.equal(approved.approved, true);
    } finally {
      server.close();
      d.close();
    }
  });
});
