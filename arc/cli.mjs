import { readFileSync } from 'node:fs';
import { journal } from './state.mjs';
import {
  DEFAULT_RPC_URL,
  executePay,
  makeProvider,
  preflightNetwork,
  preparePayment,
  reconcileAttempt,
  verifyExternal
} from './lib.mjs';

function readJsonFile(filePath, label) {
  if (!filePath) {
    throw new Error(`Missing ${label} file path`);
  }
  let raw;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (err) {
    throw new Error(`Cannot read ${label} file ${filePath}: ${err.message}`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${label} file ${filePath}: ${err.message}`);
  }
}

function parseApproveFlag(args) {
  const idx = args.indexOf('--approve');
  if (idx === -1 || idx + 1 >= args.length) {
    throw new Error('Missing required --approve <MEMOID> flag');
  }
  return args[idx + 1];
}

function sanitizeError(err) {
  const msg = err && typeof err.message === 'string' ? err.message : String(err);
  return msg.replace(/0x[0-9a-fA-F]{64}/g, m => m); // txHashes/memoIds are public; private keys are never placed in errors
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.error(
      'Usage: node cli.mjs <wallet|preflight|prepare|pay|reconcile|verify> ...'
    );
    process.exit(cmd ? 0 : 1);
  }

  const stateDir = process.env.ARC_STATE_DIR || undefined;
  const rpcUrl = process.env.ARC_RPC_URL || DEFAULT_RPC_URL;

  if (cmd === 'wallet') {
    const store = journal(stateDir);
    try {
      const payer = store.wallet('payer').address;
      const payee = store.wallet('payee').address;
      console.log(JSON.stringify({ payer, payee }));
      return;
    } finally {
      store.close();
    }
  }

  if (cmd === 'prepare') {
    const [locatorPath, termsPath] = rest;
    const locator = readJsonFile(locatorPath, 'LOCATOR');
    const terms = readJsonFile(termsPath, 'TERMS');
    const prepared = preparePayment(locator, terms);
    console.log(
      JSON.stringify({
        chainId: prepared.chainId,
        jobId: prepared.jobId,
        payer: prepared.payer,
        payee: prepared.payee,
        amountMicroUsdc: prepared.amountMicroUsdc,
        memoContract: prepared.memoContract,
        usdcContract: prepared.usdcContract,
        memoId: prepared.memoId,
        memoData: prepared.memoData,
        callDataHash: prepared.callDataHash,
        intentHash: prepared.intentHash
      })
    );
    return;
  }

  if (cmd === 'verify') {
    const [locatorPath, termsPath, txHash] = rest;
    const locator = readJsonFile(locatorPath, 'LOCATOR');
    const terms = readJsonFile(termsPath, 'TERMS');
    const provider = makeProvider(rpcUrl);
    try {
      const out = await verifyExternal(provider, locator, terms, txHash);
      console.log(JSON.stringify(out));
      return;
    } finally {
      provider.destroy();
    }
  }

  if (cmd === 'preflight') {
    const store = journal(stateDir);
    const provider = makeProvider(rpcUrl);
    try {
      const payer = store.wallet('payer').address;
      const payee = store.wallet('payee').address;
      const out = await preflightNetwork(provider, payer, payee, rpcUrl);
      console.log(JSON.stringify(out));
      return;
    } finally {
      provider.destroy();
      store.close();
    }
  }

  if (cmd === 'reconcile') {
    const [locatorPath, termsPath] = rest;
    const locator = readJsonFile(locatorPath, 'LOCATOR');
    const terms = readJsonFile(termsPath, 'TERMS');
    const store = journal(stateDir);
    const provider = makeProvider(rpcUrl);
    try {
      const out = await reconcileAttempt(provider, store, locator, terms);
      console.log(JSON.stringify(out));
      return;
    } finally {
      provider.destroy();
      store.close();
    }
  }

  if (cmd === 'pay') {
    const [locatorPath, termsPath, ...flags] = rest;
    const approveMemoId = parseApproveFlag(flags);
    const locator = readJsonFile(locatorPath, 'LOCATOR');
    const terms = readJsonFile(termsPath, 'TERMS');
    const store = journal(stateDir);
    const provider = makeProvider(rpcUrl);
    try {
      const out = await executePay(provider, store, locator, terms, approveMemoId);
      console.log(JSON.stringify(out));
      return;
    } finally {
      provider.destroy();
      store.close();
    }
  }

  throw new Error(`Unknown command: ${cmd}`);
}

main().catch(err => {
  console.error(JSON.stringify({ error: sanitizeError(err) }));
  process.exit(1);
});
