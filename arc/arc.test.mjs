import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import { Interface, Wallet, getAddress, hexlify, keccak256, toUtf8Bytes } from 'ethers';
import { journal } from './state.mjs';
import {
  ARC_CHAIN_ID,
  ERC20_ABI,
  MEMO_ABI,
  MEMO_CONTRACT,
  USDC_CONTRACT,
  executePay,
  preparePayment,
  reconcileAttempt,
  validateLocator,
  validateTerms,
  verifyExternal,
  verifyReceiptAgainstPrepared
} from './lib.mjs';

const memoIface = new Interface(MEMO_ABI);
const erc20Iface = new Interface(ERC20_ABI);

const sampleLocator = {
  network: 'testnet',
  publicationId: '0xpub123',
  collection: 'corrections',
  entryId: 1,
  revision: 0,
  blobObjectId: '0xblobobj456',
  blobId: 'blob_abc_789',
  sha256: 'a'.repeat(64)
};

function makeTerms(payer, payee, overrides = {}) {
  return {
    jobId: 'TG-103',
    payer,
    payee,
    amountMicroUsdc: '250000',
    ...overrides
  };
}

function makeReceiptLogs(prepared, { includeNativeSystemLog = true, tamperAmount, tamperMemoId, duplicateTransfer = false } = {}) {
  const logs = [];
  const beforeTopic = memoIface.getEvent('BeforeMemo').topicHash;
  logs.push({
    address: MEMO_CONTRACT,
    topics: [beforeTopic, '0x' + '0'.repeat(63) + '1'],
    data: '0x',
    index: 0
  });

  const memoLog = memoIface.encodeEventLog('Memo', [
    prepared.payer,
    USDC_CONTRACT,
    prepared.callDataHash,
    tamperMemoId || prepared.memoId,
    prepared.memoData,
    1n
  ]);
  logs.push({
    address: MEMO_CONTRACT,
    topics: memoLog.topics,
    data: memoLog.data,
    index: 1
  });

  const transferLog = erc20Iface.encodeEventLog('Transfer', [
    prepared.payer,
    prepared.payee,
    tamperAmount ?? BigInt(prepared.amountMicroUsdc)
  ]);
  logs.push({
    address: USDC_CONTRACT,
    topics: transferLog.topics,
    data: transferLog.data,
    index: 2
  });

  if (duplicateTransfer) {
    logs.push({
      address: USDC_CONTRACT,
      topics: transferLog.topics,
      data: transferLog.data,
      index: 3
    });
  }

  if (includeNativeSystemLog) {
    // Arc native-system 18-decimal Transfer event from a non-USDC system address
    const nativeLog = erc20Iface.encodeEventLog('Transfer', [
      prepared.payer,
      prepared.payee,
      BigInt(prepared.amountMicroUsdc) * 10n ** 12n
    ]);
    logs.push({
      address: '0x0000000000000000000000000000000000000800',
      topics: nativeLog.topics,
      data: nativeLog.data,
      index: 4
    });
  }
  return logs;
}

function makeMockProvider({
  chainId = ARC_CHAIN_ID,
  balanceNative = 20_000_000_000_000_000_000n,
  balanceUsdc = 20_000_000n,
  nonce = 0,
  receiptStatus = 1,
  dropTx = false,
  pendingOnly = false,
  preparedForLogs
} = {}) {
  let broadcastCount = 0;
  let lastBroadcastHash = null;
  let storedTx = null;
  let storedReceipt = null;

  return {
    get broadcastCount() {
      return broadcastCount;
    },
    async send(method) {
      if (method === 'eth_chainId') return '0x' + chainId.toString(16);
      throw new Error(`Unexpected RPC method: ${method}`);
    },
    async getBlockNumber() {
      return 123456;
    },
    async getCode() {
      return '0x6001';
    },
    async getBalance() {
      return balanceNative;
    },
    async call() {
      // balanceOf(address) returns uint256 ABI-encoded
      return '0x' + balanceUsdc.toString(16).padStart(64, '0');
    },
    async getFeeData() {
      return {
        gasPrice: 25_000_000_000n,
        maxFeePerGas: 45_000_000_000n,
        maxPriorityFeePerGas: 5_000_000_000n
      };
    },
    async estimateGas() {
      return 90_000n;
    },
    async getTransactionCount() {
      return nonce;
    },
    async broadcastTransaction(signedTx) {
      broadcastCount += 1;
      lastBroadcastHash = keccak256(signedTx);
      if (!dropTx) {
        storedTx = { hash: lastBroadcastHash, to: MEMO_CONTRACT, from: preparedForLogs.payer };
      }
      if (!dropTx && !pendingOnly) {
        storedReceipt = {
          hash: lastBroadcastHash,
          status: receiptStatus,
          blockNumber: 123457,
          blockHash: '0x' + 'b'.repeat(64),
          from: preparedForLogs.payer,
          to: MEMO_CONTRACT,
          gasUsed: 80_000n,
          gasPrice: 25_000_000_000n,
          logs: receiptStatus === 1 ? makeReceiptLogs(preparedForLogs) : []
        };
      }
      return {
        hash: lastBroadcastHash,
        to: MEMO_CONTRACT,
        async wait() {
          return storedReceipt;
        }
      };
    },
    async getTransaction(hash) {
      return storedTx && storedTx.hash === hash ? storedTx : null;
    },
    async getTransactionReceipt(hash) {
      return storedReceipt && storedReceipt.hash === hash ? storedReceipt : null;
    }
  };
}

test('validateLocator and preparePayment produce deterministic canonical memoId regardless of key order', () => {
  const reordered = {
    sha256: sampleLocator.sha256,
    blobId: sampleLocator.blobId,
    revision: 0,
    entryId: 1,
    collection: 'corrections',
    publicationId: '0xpub123',
    blobObjectId: '0xblobobj456',
    network: 'testnet'
  };
  const payer = Wallet.createRandom().address;
  const payee = Wallet.createRandom().address;
  const terms = makeTerms(payer, payee);

  const a = preparePayment(sampleLocator, terms);
  const b = preparePayment(reordered, terms);
  assert.equal(a.memoId, b.memoId);
  assert.equal(a.memoData, b.memoData);
  assert.equal(a.callDataHash, b.callDataHash);
  assert.equal(Buffer.from(a.memoData.slice(2), 'hex').toString('utf8'), JSON.stringify(validateLocator(sampleLocator)));
});

test('validateLocator and validateTerms reject malformed inputs', () => {
  const payer = Wallet.createRandom().address;
  const payee = Wallet.createRandom().address;
  assert.throws(() => validateLocator({ ...sampleLocator, network: 'mainnet' }), /network/);
  assert.throws(() => validateLocator({ ...sampleLocator, entryId: -1 }), /entryId/);
  assert.throws(() => validateLocator({ ...sampleLocator, revision: 1.5 }), /revision/);
  assert.throws(() => validateLocator({ ...sampleLocator, sha256: '0x' + 'a'.repeat(64) }), /sha256/);
  assert.throws(() => validateLocator({ ...sampleLocator, sha256: 'A'.repeat(64) }), /sha256/);
  assert.throws(() => validateTerms({ ...makeTerms(payer, payee), amountMicroUsdc: '0' }), /amountMicroUsdc/);
  assert.throws(() => validateTerms({ ...makeTerms(payer, payee), payer: 'not-an-address' }), /payer/);
});

test('verifyReceiptAgainstPrepared accepts valid receipt with native-system log and rejects tampered receipts', () => {
  const payer = Wallet.createRandom().address;
  const payee = Wallet.createRandom().address;
  const prepared = preparePayment(sampleLocator, makeTerms(payer, payee));
  const baseReceipt = {
    hash: '0x' + '1'.repeat(64),
    status: 1,
    blockNumber: 555,
    blockHash: '0x' + '2'.repeat(64),
    from: payer,
    to: MEMO_CONTRACT,
    gasUsed: 50_000n,
    gasPrice: 25_000_000_000n,
    logs: makeReceiptLogs(prepared, { includeNativeSystemLog: true })
  };

  const verified = verifyReceiptAgainstPrepared(prepared, baseReceipt, { to: MEMO_CONTRACT });
  assert.equal(verified.status, 'verified');
  assert.equal(verified.blockNumber, '555');
  assert.equal(verified.memoLogIndex, 1);
  assert.equal(verified.transferLogIndex, 2);
  assert.equal(verified.feeNativeWei, String(50_000n * 25_000_000_000n));

  assert.throws(
    () => verifyReceiptAgainstPrepared(prepared, { ...baseReceipt, status: 0 }),
    /status 0/
  );
  assert.throws(
    () => verifyReceiptAgainstPrepared(prepared, { ...baseReceipt, logs: makeReceiptLogs(prepared, { tamperAmount: 1n }) }),
    /Transfer/
  );
  assert.throws(
    () => verifyReceiptAgainstPrepared(prepared, { ...baseReceipt, logs: makeReceiptLogs(prepared, { tamperMemoId: '0x' + '9'.repeat(64) }) }),
    /Memo/
  );
  assert.throws(
    () => verifyReceiptAgainstPrepared(prepared, { ...baseReceipt, logs: makeReceiptLogs(prepared, { duplicateTransfer: true }) }),
    /expected exactly 1|Expected exactly 1/i
  );
});

test('executePay enforces approval, durable idempotency, conflict refusal, and reconcile states', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arc-desk-test-'));
  const store = journal(dir);
  try {
    const payer = store.wallet('payer').address;
    const payee = store.wallet('payee').address;
    const terms = makeTerms(payer, payee);
    const prepared = preparePayment(sampleLocator, terms);

    const unpaid = await reconcileAttempt(makeMockProvider({ preparedForLogs: prepared }), store, sampleLocator, terms);
    assert.equal(unpaid.status, 'unpaid');

    await assert.rejects(
      () => executePay(makeMockProvider({ preparedForLogs: prepared }), store, sampleLocator, terms, '0x' + '0'.repeat(64)),
      /Approval mismatch/
    );

    const provider = makeMockProvider({ preparedForLogs: prepared });
    const paid = await executePay(provider, store, sampleLocator, terms, prepared.memoId);
    assert.equal(paid.status, 'paid');
    assert.equal(provider.broadcastCount, 1);

    const second = await executePay(provider, store, sampleLocator, terms, prepared.memoId);
    assert.equal(second.status, 'already_paid');
    assert.equal(second.txHash, paid.txHash);
    assert.equal(provider.broadcastCount, 1);

    const changedTerms = makeTerms(payer, payee, { amountMicroUsdc: '300000' });
    const changedPrepared = preparePayment(sampleLocator, changedTerms);
    await assert.rejects(
      () => executePay(provider, store, sampleLocator, changedTerms, changedPrepared.memoId),
      /different terms or locator/
    );
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reconcileAttempt handles pending, dropped, and failed_on_chain states', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arc-desk-reconcile-'));
  const store = journal(dir);
  try {
    const payer = store.wallet('payer').address;
    const payee = store.wallet('payee').address;
    const terms = makeTerms(payer, payee, { jobId: 'TG-PENDING' });
    const prepared = preparePayment(sampleLocator, terms);

    const pendingProvider = makeMockProvider({ preparedForLogs: prepared, pendingOnly: true });
    const payRes = await executePay(pendingProvider, store, sampleLocator, terms, prepared.memoId);
    assert.equal(payRes.status, 'pending');
    const recRes = await reconcileAttempt(pendingProvider, store, sampleLocator, terms);
    assert.equal(recRes.status, 'pending');

    const droppedTerms = makeTerms(payer, payee, { jobId: 'TG-DROPPED' });
    const droppedPrepared = preparePayment(sampleLocator, droppedTerms);
    const dropProvider = makeMockProvider({ preparedForLogs: droppedPrepared, dropTx: true, nonce: 1 });
    await executePay(dropProvider, store, sampleLocator, droppedTerms, droppedPrepared.memoId);
    const recDropped = await reconcileAttempt(dropProvider, store, sampleLocator, droppedTerms);
    assert.equal(recDropped.status, 'unknown_or_dropped');

    const failTerms = makeTerms(payer, payee, { jobId: 'TG-FAIL' });
    const failPrepared = preparePayment(sampleLocator, failTerms);
    const failProvider = makeMockProvider({ preparedForLogs: failPrepared, receiptStatus: 0, nonce: 2 });
    const failPay = await executePay(failProvider, store, sampleLocator, failTerms, failPrepared.memoId);
    assert.equal(failPay.status, 'failed_on_chain');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('verifyExternal rejects wrong chainId', async () => {
  const payer = Wallet.createRandom().address;
  const payee = Wallet.createRandom().address;
  const wrongChainProvider = makeMockProvider({ chainId: 1 });
  await assert.rejects(
    () => verifyExternal(wrongChainProvider, sampleLocator, makeTerms(payer, payee), '0x' + '1'.repeat(64)),
    /Unexpected chainId 1/
  );
});

test('CLI verify runs externally without creating or reading wallet files', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'arc-cli-verify-'));
  const fakeHome = join(tmp, 'no-wallet-home');
  const payer = Wallet.createRandom().address;
  const payee = Wallet.createRandom().address;
  const terms = makeTerms(payer, payee);
  const prepared = preparePayment(sampleLocator, terms);
  const txHash = '0x' + '5'.repeat(64);
  const locatorFile = join(tmp, 'locator.json');
  const termsFile = join(tmp, 'terms.json');
  writeFileSync(locatorFile, JSON.stringify(sampleLocator));
  writeFileSync(termsFile, JSON.stringify(terms));

  const server = createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      const { id, method } = JSON.parse(body);
      let result = null;
      if (method === 'eth_chainId') result = '0x4cef52';
      else if (method === 'eth_getTransactionReceipt') {
        result = {
          transactionHash: txHash,
          transactionIndex: '0x0',
          status: '0x1',
          blockNumber: '0x2a',
          blockHash: '0x' + '6'.repeat(64),
          from: payer,
          to: MEMO_CONTRACT,
          cumulativeGasUsed: '0xc350',
          gasUsed: '0xc350',
          effectiveGasPrice: '0x5d21dba00',
          logsBloom: '0x' + '0'.repeat(512),
          logs: makeReceiptLogs(prepared).map(l => ({
            address: l.address,
            topics: l.topics,
            data: l.data,
            logIndex: '0x' + l.index.toString(16),
            transactionIndex: '0x0',
            transactionHash: txHash,
            blockNumber: '0x2a',
            blockHash: '0x' + '6'.repeat(64)
          }))
        };
      } else if (method === 'eth_getTransactionByHash') {
        result = { type: '0x2', chainId: '0x4cef52', hash: txHash, blockNumber: '0x2a', blockHash: '0x' + '6'.repeat(64), transactionIndex: '0x0', from: payer, to: MEMO_CONTRACT, nonce: '0x0', gas: '0x15f90', maxFeePerGas: '0xa7a358200', maxPriorityFeePerGas: '0x12a05f200', gasPrice: '0x5d21dba00', input: '0x', value: '0x0', r: '0x' + '1'.repeat(64), s: '0x' + '2'.repeat(64), v: '0x0' };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const { stdout } = await execFileAsync('node', ['cli.mjs', 'verify', locatorFile, termsFile, txHash], {
      cwd: import.meta.dirname,
      env: { ...process.env, HOME: fakeHome, ARC_RPC_URL: `http://127.0.0.1:${port}` },
      encoding: 'utf8'
    });
    const out = JSON.parse(stdout);
    assert.equal(out.status, 'verified');
    assert.equal(out.txHash, txHash);
    assert.equal(out.memoId, prepared.memoId);
    assert.equal(existsSync(join(fakeHome, '.correction-desk-arc')), false);
  } finally {
    server.closeAllConnections?.();
    server.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
