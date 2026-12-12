import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { getFaucetHost, requestSuiFromFaucetV3 } from "@mysten/sui/faucet";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { TESTNET_WALRUS_PACKAGE_CONFIG } from "@mysten/walrus";
import {
  assertTestnetChain,
  createWriteClients,
  DEFAULT_KEY_FILE,
  LocatorError,
} from "./config.mjs";

export const WAL_EXCHANGE_PACKAGE_ID =
  "0x82593828ed3fcb8c6a235eac9abd0adbe9c5f9bbffa9b1e7a45cdd884481ef9f";

export function generateKeyFile({ keyFile = DEFAULT_KEY_FILE } = {}) {
  const dir = dirname(keyFile);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keypair = Ed25519Keypair.generate();
  const secret = keypair.getSecretKey();
  writeFileSync(keyFile, secret + "\n", { mode: 0o600, flag: "wx" });
  return {
    address: keypair.toSuiAddress(),
    keyFile,
    created: true,
  };
}

export async function requestTestnetSui({
  address,
  keyFile = DEFAULT_KEY_FILE,
  timeoutMs = 60_000,
} = {}) {
  let recipient = address;
  if (!recipient) {
    const { adapter } = createWriteClients({ keyFile });
    recipient = adapter.address;
  }
  const host = getFaucetHost("testnet");
  const res = await requestSuiFromFaucetV3({
    host,
    recipient,
    timeout: timeoutMs,
  });
  return {
    network: "testnet",
    host,
    address: recipient,
    status: res.status,
    amountMist: res.amountMist,
    digest: res.digest,
  };
}

export async function exchangeSuiForWal({
  mist,
  keyFile = DEFAULT_KEY_FILE,
  rpcUrl,
} = {}) {
  const amountMist = typeof mist === "bigint" ? mist : BigInt(mist);
  if (amountMist <= 0n) {
    throw new LocatorError("INVALID_AMOUNT", "--mist must be a positive integer amount in MIST");
  }

  const { suiClient, adapter } = createWriteClients({ rpcUrl, keyFile });
  await assertTestnetChain(suiClient);

  const tx = new Transaction();
  const [coin] = tx.splitCoins(tx.gas, [amountMist]);
  const wal = tx.moveCall({
    target: `${WAL_EXCHANGE_PACKAGE_ID}::wal_exchange::exchange_all_for_wal`,
    arguments: [tx.object(TESTNET_WALRUS_PACKAGE_CONFIG.exchangeIds[0]), coin],
  });
  tx.transferObjects([wal], adapter.address);

  const receipt = await adapter.signAndExecuteTransaction(tx);
  return {
    network: "testnet",
    address: adapter.address,
    exchangedMist: amountMist.toString(),
    digest: receipt.digest,
    gasUsedMist: receipt.gasUsedMist.toString(),
  };
}
