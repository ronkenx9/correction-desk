import { Contract, Interface, JsonRpcProvider, getAddress, hexlify, isAddress, keccak256, toUtf8Bytes } from 'ethers';

export const ARC_CHAIN_ID = 5042002;
export const DEFAULT_RPC_URL = 'https://rpc.testnet.arc.io';
export const MEMO_CONTRACT = '0x5294E9927c3306DcBaDb03fe70b92e01cCede505';
export const USDC_CONTRACT = '0x3600000000000000000000000000000000000000';
export const FAUCET_URL = 'https://faucet.circle.com/';
export const MIN_MAX_FEE_PER_GAS = 20_000_000_000n;

export const MEMO_ABI = [
  'function memo(address target, bytes data, bytes32 memoId, bytes memoData)',
  'event BeforeMemo(uint256 indexed memoIndex)',
  'event Memo(address indexed sender, address indexed target, bytes32 callDataHash, bytes32 indexed memoId, bytes memo, uint256 memoIndex)'
];

export const ERC20_ABI = [
  'function transfer(address to, uint256 amount) returns (bool)',
  'function balanceOf(address account) view returns (uint256)',
  'event Transfer(address indexed from, address indexed to, uint256 value)'
];

const memoIface = new Interface(MEMO_ABI);
const erc20Iface = new Interface(ERC20_ABI);

export function makeProvider(rpcUrl = process.env.ARC_RPC_URL || DEFAULT_RPC_URL) {
  return new JsonRpcProvider(rpcUrl, undefined, { batchMaxCount: 1 });
}

export async function assertArcChain(provider) {
  const hexChainId = await provider.send('eth_chainId', []);
  const chainId = Number(BigInt(hexChainId));
  if (chainId !== ARC_CHAIN_ID) {
    throw new Error(`Unexpected chainId ${chainId}; expected Arc Testnet (${ARC_CHAIN_ID})`);
  }
  return chainId;
}

export function validateLocator(locator) {
  if (!locator || typeof locator !== 'object' || Array.isArray(locator)) {
    throw new Error('Locator must be a JSON object');
  }
  if (locator.network !== 'testnet') {
    throw new Error('Locator network must be "testnet"');
  }
  if (typeof locator.publicationId !== 'string' || locator.publicationId.length === 0) {
    throw new Error('Locator publicationId must be a non-empty string');
  }
  if (typeof locator.collection !== 'string' || locator.collection.length === 0) {
    throw new Error('Locator collection must be a non-empty string');
  }
  if (!Number.isInteger(locator.entryId) || locator.entryId < 0) {
    throw new Error('Locator entryId must be a nonnegative integer');
  }
  if (!Number.isInteger(locator.revision) || locator.revision < 0) {
    throw new Error('Locator revision must be a nonnegative integer');
  }
  if (typeof locator.blobObjectId !== 'string' || locator.blobObjectId.length === 0) {
    throw new Error('Locator blobObjectId must be a non-empty string');
  }
  if (typeof locator.blobId !== 'string' || locator.blobId.length === 0) {
    throw new Error('Locator blobId must be a non-empty string');
  }
  if (typeof locator.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(locator.sha256)) {
    throw new Error('Locator sha256 must be 64 lowercase hex characters without 0x');
  }
  return {
    network: locator.network,
    publicationId: locator.publicationId,
    collection: locator.collection,
    entryId: locator.entryId,
    revision: locator.revision,
    blobObjectId: locator.blobObjectId,
    blobId: locator.blobId,
    sha256: locator.sha256
  };
}

export function validateTerms(terms) {
  if (!terms || typeof terms !== 'object' || Array.isArray(terms)) {
    throw new Error('Terms must be a JSON object');
  }
  if (typeof terms.jobId !== 'string' || terms.jobId.length === 0) {
    throw new Error('Terms jobId must be a non-empty string');
  }
  if (typeof terms.payer !== 'string' || !isAddress(terms.payer)) {
    throw new Error('Terms payer must be a valid EVM address');
  }
  if (typeof terms.payee !== 'string' || !isAddress(terms.payee)) {
    throw new Error('Terms payee must be a valid EVM address');
  }
  if (typeof terms.amountMicroUsdc !== 'string' || !/^[1-9][0-9]*$/.test(terms.amountMicroUsdc)) {
    throw new Error('Terms amountMicroUsdc must be a positive integer string');
  }
  return {
    jobId: terms.jobId,
    payer: getAddress(terms.payer),
    payee: getAddress(terms.payee),
    amountMicroUsdc: terms.amountMicroUsdc
  };
}

export function preparePayment(rawLocator, rawTerms) {
  const canonical = validateLocator(rawLocator);
  const terms = validateTerms(rawTerms);
  const memoText = JSON.stringify(canonical);
  const memoBytes = toUtf8Bytes(memoText);
  const memoData = hexlify(memoBytes);
  const memoId = keccak256(memoBytes);
  const transferData = erc20Iface.encodeFunctionData('transfer', [terms.payee, BigInt(terms.amountMicroUsdc)]);
  const callDataHash = keccak256(transferData);
  const intentObj = {
    chainId: ARC_CHAIN_ID,
    jobId: terms.jobId,
    payer: terms.payer,
    payee: terms.payee,
    amountMicroUsdc: terms.amountMicroUsdc,
    memoId
  };
  const intent = JSON.stringify(intentObj);
  const intentHash = keccak256(toUtf8Bytes(intent));
  return {
    chainId: ARC_CHAIN_ID,
    jobId: terms.jobId,
    payer: terms.payer,
    payee: terms.payee,
    amountMicroUsdc: terms.amountMicroUsdc,
    memoContract: MEMO_CONTRACT,
    usdcContract: USDC_CONTRACT,
    memoId,
    memoData,
    transferData,
    callDataHash,
    intent,
    intentHash
  };
}

export async function preflightNetwork(provider, payerAddress, payeeAddress, rpcUrl = DEFAULT_RPC_URL) {
  const chainId = await assertArcChain(provider);
  const usdc = new Contract(USDC_CONTRACT, ERC20_ABI, provider);
  const [blockNumber, memoCode, usdcCode, balanceNativeWei, balanceMicroUsdc, feeData] = await Promise.all([
    provider.getBlockNumber(),
    provider.getCode(MEMO_CONTRACT),
    provider.getCode(USDC_CONTRACT),
    provider.getBalance(payerAddress),
    usdc.balanceOf(payerAddress),
    provider.getFeeData()
  ]);
  if (!memoCode || memoCode === '0x') {
    throw new Error(`Memo contract ${MEMO_CONTRACT} has no code on Arc Testnet`);
  }
  if (!usdcCode || usdcCode === '0x') {
    throw new Error(`USDC contract ${USDC_CONTRACT} has no code on Arc Testnet`);
  }
  return {
    chainId,
    blockNumber: String(blockNumber),
    rpcUrl,
    memoContract: MEMO_CONTRACT,
    usdcContract: USDC_CONTRACT,
    payer: getAddress(payerAddress),
    payee: getAddress(payeeAddress),
    balanceNativeWei: String(balanceNativeWei),
    balanceMicroUsdc: String(balanceMicroUsdc),
    gasPriceWei: feeData.gasPrice != null ? String(feeData.gasPrice) : null,
    maxFeePerGasWei: feeData.maxFeePerGas != null ? String(feeData.maxFeePerGas) : null,
    maxPriorityFeePerGasWei: feeData.maxPriorityFeePerGas != null ? String(feeData.maxPriorityFeePerGas) : null,
    faucet: {
      url: FAUCET_URL,
      noSignup: true,
      funded: balanceNativeWei > 0n
    }
  };
}

export function verifyReceiptAgainstPrepared(prepared, receipt, tx) {
  if (!receipt) {
    throw new Error('Transaction receipt not found');
  }
  if (Number(receipt.status) !== 1) {
    throw new Error(`Transaction failed on-chain with status ${receipt.status}`);
  }
  if (!receipt.to || getAddress(receipt.to) !== MEMO_CONTRACT) {
    throw new Error(`Receipt target ${receipt.to} does not match Memo contract ${MEMO_CONTRACT}`);
  }
  if (!receipt.from || getAddress(receipt.from) !== prepared.payer) {
    throw new Error(`Receipt sender ${receipt.from} does not match expected payer ${prepared.payer}`);
  }
  if (tx && tx.to && getAddress(tx.to) !== MEMO_CONTRACT) {
    throw new Error(`Transaction target ${tx.to} does not match Memo contract ${MEMO_CONTRACT}`);
  }

  const matchingMemos = [];
  const matchingTransfers = [];

  for (const log of receipt.logs || []) {
    const addr = getAddress(log.address);
    if (addr === MEMO_CONTRACT) {
      try {
        const parsed = memoIface.parseLog({ topics: log.topics, data: log.data });
        if (parsed && parsed.name === 'Memo') {
          const sender = getAddress(parsed.args.sender);
          const target = getAddress(parsed.args.target);
          const callDataHash = parsed.args.callDataHash.toLowerCase();
          const memoId = parsed.args.memoId.toLowerCase();
          const memo = hexlify(parsed.args.memo).toLowerCase();
          if (
            sender === prepared.payer &&
            target === USDC_CONTRACT &&
            callDataHash === prepared.callDataHash.toLowerCase() &&
            memoId === prepared.memoId.toLowerCase() &&
            memo === prepared.memoData.toLowerCase()
          ) {
            matchingMemos.push(log.index ?? log.logIndex);
          }
        }
      } catch {
        // ignore unrelated logs
      }
    } else if (addr === USDC_CONTRACT) {
      try {
        const parsed = erc20Iface.parseLog({ topics: log.topics, data: log.data });
        if (parsed && parsed.name === 'Transfer') {
          const from = getAddress(parsed.args.from);
          const to = getAddress(parsed.args.to);
          const value = BigInt(parsed.args.value);
          if (from === prepared.payer && to === prepared.payee && value === BigInt(prepared.amountMicroUsdc)) {
            matchingTransfers.push(log.index ?? log.logIndex);
          }
        }
      } catch {
        // ignore unrelated logs
      }
    }
  }

  if (matchingMemos.length !== 1) {
    throw new Error(`Expected exactly 1 matching Memo event, found ${matchingMemos.length}`);
  }
  if (matchingTransfers.length !== 1) {
    throw new Error(`Expected exactly 1 matching USDC ERC-20 Transfer event, found ${matchingTransfers.length}`);
  }

  const gasUsed = BigInt(receipt.gasUsed);
  const effPrice = BigInt(receipt.gasPrice ?? receipt.effectiveGasPrice ?? 0n);
  const feeNativeWei = String(gasUsed * effPrice);

  return {
    status: 'verified',
    txHash: receipt.hash,
    chainId: ARC_CHAIN_ID,
    blockNumber: String(receipt.blockNumber),
    blockHash: receipt.blockHash,
    memoLogIndex: Number(matchingMemos[0]),
    transferLogIndex: Number(matchingTransfers[0]),
    logIndex: Number(matchingTransfers[0]),
    memoId: prepared.memoId,
    payer: prepared.payer,
    payee: prepared.payee,
    amountMicroUsdc: prepared.amountMicroUsdc,
    feeNativeWei
  };
}

export async function verifyExternal(provider, rawLocator, rawTerms, txHash) {
  if (typeof txHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new Error('txHash must be a 0x-prefixed 32-byte hex string');
  }
  const prepared = preparePayment(rawLocator, rawTerms);
  await assertArcChain(provider);
  const [receipt, tx] = await Promise.all([
    provider.getTransactionReceipt(txHash),
    provider.getTransaction(txHash)
  ]);
  return verifyReceiptAgainstPrepared(prepared, receipt, tx);
}

export async function reconcileAttempt(provider, store, rawLocator, rawTerms) {
  const prepared = preparePayment(rawLocator, rawTerms);
  await assertArcChain(provider);
  const existing = store.get(prepared.jobId);
  if (!existing) {
    return {
      status: 'unpaid',
      jobId: prepared.jobId,
      memoId: prepared.memoId
    };
  }
  if (existing.intent !== prepared.intent) {
    throw new Error(
      `Job ${prepared.jobId} already has recorded attempt ${existing.hash} with different terms or locator`
    );
  }
  const [receipt, tx] = await Promise.all([
    provider.getTransactionReceipt(existing.hash),
    provider.getTransaction(existing.hash)
  ]);
  if (receipt) {
    if (Number(receipt.status) !== 1) {
      return {
        status: 'failed_on_chain',
        jobId: prepared.jobId,
        txHash: existing.hash,
        blockNumber: String(receipt.blockNumber),
        memoId: prepared.memoId
      };
    }
    const verified = verifyReceiptAgainstPrepared(prepared, receipt, tx);
    return {
      ...verified,
      status: 'paid',
      jobId: prepared.jobId
    };
  }
  if (tx) {
    return {
      status: 'pending',
      jobId: prepared.jobId,
      txHash: existing.hash,
      nonce: existing.nonce,
      memoId: prepared.memoId
    };
  }
  const latestNonce = await provider.getTransactionCount(prepared.payer, 'latest');
  return {
    status: 'unknown_or_dropped',
    jobId: prepared.jobId,
    txHash: existing.hash,
    nonce: existing.nonce,
    latestNonce,
    memoId: prepared.memoId
  };
}

export async function executePay(provider, store, rawLocator, rawTerms, approveMemoId) {
  const prepared = preparePayment(rawLocator, rawTerms);
  if (typeof approveMemoId !== 'string' || approveMemoId.toLowerCase() !== prepared.memoId.toLowerCase()) {
    throw new Error(`Approval mismatch: pass --approve ${prepared.memoId} to authorize payment`);
  }
  await assertArcChain(provider);

  const existing = store.get(prepared.jobId);
  if (existing) {
    const rec = await reconcileAttempt(provider, store, rawLocator, rawTerms);
    if (rec.status === 'paid') {
      return { ...rec, status: 'already_paid' };
    }
    return rec;
  }

  const signer = store.wallet('payer').connect(provider);
  if (getAddress(signer.address) !== prepared.payer) {
    throw new Error(`Configured payer ${prepared.payer} does not match local disposable payer ${signer.address}`);
  }

  const usdc = new Contract(USDC_CONTRACT, ERC20_ABI, provider);
  const memoWriteData = memoIface.encodeFunctionData('memo', [
    USDC_CONTRACT,
    prepared.transferData,
    prepared.memoId,
    prepared.memoData
  ]);

  const [nonce, feeData, nativeBalance, usdcBalance, estimatedGas] = await Promise.all([
    provider.getTransactionCount(prepared.payer, 'pending'),
    provider.getFeeData(),
    provider.getBalance(prepared.payer),
    usdc.balanceOf(prepared.payer),
    provider.estimateGas({
      from: prepared.payer,
      to: MEMO_CONTRACT,
      data: memoWriteData
    })
  ]);

  if (BigInt(usdcBalance) < BigInt(prepared.amountMicroUsdc)) {
    throw new Error(`Insufficient USDC balance: have ${usdcBalance} micro-USDC, need ${prepared.amountMicroUsdc}`);
  }

  const maxPriorityFeePerGas = feeData.maxPriorityFeePerGas ?? 1_000_000_000n;
  const rawMaxFee = feeData.maxFeePerGas ?? MIN_MAX_FEE_PER_GAS;
  const maxFeePerGas = rawMaxFee < MIN_MAX_FEE_PER_GAS ? MIN_MAX_FEE_PER_GAS : rawMaxFee;
  const gasLimit = (BigInt(estimatedGas) * 120n) / 100n;
  const maxGasCostWei = gasLimit * maxFeePerGas;

  if (BigInt(nativeBalance) < maxGasCostWei) {
    throw new Error(`Insufficient native USDC for gas: have ${nativeBalance} wei, need up to ${maxGasCostWei} wei`);
  }

  const txRequest = {
    type: 2,
    chainId: ARC_CHAIN_ID,
    to: MEMO_CONTRACT,
    data: memoWriteData,
    nonce,
    gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas,
    value: 0n
  };

  const signedTx = await signer.signTransaction(txRequest);
  const txHash = keccak256(signedTx);

  const claimed = store.claim(prepared.jobId, prepared.intent, txHash, nonce);
  if (!claimed) {
    const rec = await reconcileAttempt(provider, store, rawLocator, rawTerms);
    if (rec.status === 'paid') {
      return { ...rec, status: 'already_paid' };
    }
    return rec;
  }

  const txResponse = await provider.broadcastTransaction(signedTx);
  const receipt = await txResponse.wait(1, 30_000);
  if (!receipt) {
    return {
      status: 'pending',
      jobId: prepared.jobId,
      txHash,
      nonce,
      memoId: prepared.memoId
    };
  }
  if (Number(receipt.status) !== 1) {
    return {
      status: 'failed_on_chain',
      jobId: prepared.jobId,
      txHash: receipt.hash,
      blockNumber: String(receipt.blockNumber),
      memoId: prepared.memoId
    };
  }
  const verified = verifyReceiptAgainstPrepared(prepared, receipt, txResponse);
  return {
    ...verified,
    status: 'paid',
    jobId: prepared.jobId
  };
}
