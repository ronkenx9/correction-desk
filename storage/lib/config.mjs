import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { WalrusClient } from "@mysten/walrus";
import {
  DefaultWalrusReadAdapter,
  DefaultWalrusWriteAdapter,
  KeypairAdapter,
  morseConfig,
  Network,
  RpcPublicationReader,
  toBlobObjectId,
  toPublicationId,
  toWalrusBlobId,
} from "@arcadiasystems/morse-sdk";

export const SUI_TESTNET_CHAIN_ID = "69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD";
export const DEFAULT_COLLECTION = "corrections";
export const DEFAULT_EPOCHS = 5;
export const DEFAULT_STATE_DIR = join(homedir(), ".local", "state", "correction-desk");
export const DEFAULT_KEY_FILE = join(DEFAULT_STATE_DIR, "testnet.key");
export const DEFAULT_PUB_STATE_FILE = join(DEFAULT_STATE_DIR, "testnet-publication.json");

export const WAL_COIN_TYPE =
  "0x8270feb7375eee355e64fdb69c50abb6b5f9393a722883c1cf45f8e26048810a::wal::WAL";

export function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function validateLocator(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new LocatorError("INVALID_LOCATOR", "Locator must be a JSON object");
  }
  if (raw.network !== "testnet") {
    throw new LocatorError(
      "UNSUPPORTED_NETWORK",
      `Locator network must be "testnet", got ${JSON.stringify(raw.network)}`,
    );
  }
  if (typeof raw.collection !== "string" || raw.collection.length === 0) {
    throw new LocatorError("INVALID_LOCATOR", "Locator collection must be a non-empty string");
  }
  if (!Number.isInteger(raw.entryId) || raw.entryId < 0) {
    throw new LocatorError("INVALID_LOCATOR", "Locator entryId must be a non-negative integer");
  }
  if (!Number.isInteger(raw.revision) || raw.revision < 0) {
    throw new LocatorError("INVALID_LOCATOR", "Locator revision must be a non-negative integer");
  }
  if (typeof raw.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(raw.sha256)) {
    throw new LocatorError(
      "INVALID_LOCATOR",
      "Locator sha256 must be a 64-char lowercase hex string without 0x",
    );
  }

  let publicationId;
  let blobObjectId;
  let blobId;
  try {
    publicationId = toPublicationId(raw.publicationId);
  } catch (err) {
    throw new LocatorError("INVALID_LOCATOR", `Invalid publicationId: ${err.message}`);
  }
  try {
    blobObjectId = toBlobObjectId(raw.blobObjectId);
  } catch (err) {
    throw new LocatorError("INVALID_LOCATOR", `Invalid blobObjectId: ${err.message}`);
  }
  try {
    blobId = toWalrusBlobId(raw.blobId);
  } catch (err) {
    throw new LocatorError("INVALID_LOCATOR", `Invalid blobId: ${err.message}`);
  }

  return {
    network: "testnet",
    publicationId,
    collection: raw.collection,
    entryId: raw.entryId,
    revision: raw.revision,
    blobObjectId,
    blobId,
    sha256: raw.sha256,
  };
}

export class LocatorError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "LocatorError";
    this.code = code;
  }
}

export function createReadClients({ rpcUrl } = {}) {
  const config = morseConfig({
    network: Network.Testnet,
    ...(rpcUrl ? { rpcUrl } : {}),
  });
  const suiClient = new SuiGrpcClient({
    network: "testnet",
    baseUrl: config.rpcUrl,
  });
  const walrusClient = new WalrusClient({
    network: "testnet",
    suiClient,
    storageNodeClientOptions: { timeout: Number(process.env.WALRUS_NODE_TIMEOUT_MS) || 30_000 },
  });
  const reader = new RpcPublicationReader(
    suiClient,
    config.originalPackageId ?? config.packageId,
  );
  const walrusRead = new DefaultWalrusReadAdapter({ client: walrusClient });
  return { config, suiClient, walrusClient, reader, walrusRead };
}

export function loadSecretKey({ keyFile = DEFAULT_KEY_FILE } = {}) {
  const envKey = process.env.MORSE_PRIVATE_KEY?.trim();
  if (envKey) {
    return envKey;
  }
  return readFileSync(keyFile, "utf8").trim();
}

export const DEFAULT_TESTNET_UPLOAD_RELAY = "https://upload-relay.testnet.walrus.space";

export function createWriteClients({ rpcUrl, keyFile, uploadRelayHost = process.env.WALRUS_UPLOAD_RELAY ?? DEFAULT_TESTNET_UPLOAD_RELAY } = {}) {
  const base = createReadClients({ rpcUrl });
  const secretKey = loadSecretKey({ keyFile });
  const adapter = KeypairAdapter.fromSecretKey(secretKey, base.suiClient);
  const writeWalrusClient = new WalrusClient({
    network: "testnet",
    suiClient: base.suiClient,
    ...(uploadRelayHost
      ? {
          uploadRelay: {
            host: uploadRelayHost,
            sendTip: { max: 1_000_000 },
          },
        }
      : {}),
  });
  const walrusWrite = new DefaultWalrusWriteAdapter({
    client: writeWalrusClient,
    signer: adapter.signer,
  });
  return { ...base, adapter, walrusWrite };
}

export async function assertTestnetChain(suiClient) {
  const { chainIdentifier } = await suiClient.getChainIdentifier();
  if (chainIdentifier !== SUI_TESTNET_CHAIN_ID) {
    throw new LocatorError(
      "WRONG_CHAIN",
      `Expected Sui testnet chain ${SUI_TESTNET_CHAIN_ID}, got ${chainIdentifier}`,
    );
  }
  return chainIdentifier;
}
