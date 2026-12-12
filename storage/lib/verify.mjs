import { readFileSync } from "node:fs";
import { toBlobObjectId, toWalrusBlobId } from "@arcadiasystems/morse-sdk";
import { blobIdFromInt } from "@mysten/walrus";
import {
  assertTestnetChain,
  createReadClients,
  LocatorError,
  sha256Hex,
  validateLocator,
} from "./config.mjs";

export async function verifyFixture({
  fixturePath,
  locator: rawLocator,
  rpcUrl,
  clients,
  readVia = process.env.WALRUS_READ || "storage-nodes",
  aggregatorUrl = process.env.WALRUS_AGGREGATOR || "https://aggregator.walrus-testnet.walrus.space",
  fetchImpl = fetch,
}) {
  if (readVia !== "storage-nodes" && readVia !== "aggregator") {
    throw new LocatorError("INVALID_READ_MODE", `WALRUS_READ must be "storage-nodes" or "aggregator", got ${JSON.stringify(readVia)}`);
  }
  const locator = validateLocator(rawLocator);
  const fixtureBytes = readFileSync(fixturePath);
  const localSha256 = sha256Hex(fixtureBytes);
  if (localSha256 !== locator.sha256) {
    throw new LocatorError(
      "LOCAL_HASH_MISMATCH",
      `Local fixture sha256 (${localSha256}) does not match locator.sha256 (${locator.sha256})`,
    );
  }

  const { suiClient, walrusClient, reader, walrusRead } =
    clients ?? createReadClients({ rpcUrl });

  await assertTestnetChain(suiClient);

  const entry = await reader.getEntry(
    locator.publicationId,
    locator.collection,
    locator.entryId,
  );
  const rev = entry.revisions[locator.revision];
  if (!rev) {
    throw new LocatorError(
      "REVISION_NOT_FOUND",
      `Entry ${locator.entryId} in collection ${locator.collection} has no revision ${locator.revision}`,
    );
  }
  if (rev.encrypted) {
    throw new LocatorError(
      "ENCRYPTED_REVISION",
      `Revision ${locator.revision} is encrypted; public verification requires an unencrypted revision`,
    );
  }
  if (rev.blobRef?.kind !== "blob") {
    throw new LocatorError(
      "UNSUPPORTED_BLOB_REF",
      `Revision ${locator.revision} uses unsupported blobRef kind ${rev.blobRef?.kind}`,
    );
  }

  const onChainBlobObjectId = toBlobObjectId(rev.blobRef.blobObjectId);
  if (onChainBlobObjectId !== locator.blobObjectId) {
    throw new LocatorError(
      "BLOB_OBJECT_MISMATCH",
      `Revision ${locator.revision} points to blobObjectId ${onChainBlobObjectId}, expected ${locator.blobObjectId}`,
    );
  }

  const [blobObj, sysState] = await Promise.all([
    walrusClient.getBlobObject(locator.blobObjectId),
    walrusClient.systemState(),
  ]);

  const currentEpoch = sysState.committee.epoch;
  const onChainBlobId = toWalrusBlobId(blobIdFromInt(BigInt(blobObj.blob_id)));
  if (onChainBlobId !== locator.blobId) {
    throw new LocatorError(
      "BLOB_ID_MISMATCH",
      `On-chain blob_id (${onChainBlobId}) does not match locator.blobId (${locator.blobId})`,
    );
  }

  const certifiedEpoch = blobObj.certified_epoch ?? null;
  const endEpoch = blobObj.storage.end_epoch;
  const deletable = Boolean(blobObj.deletable);

  if (certifiedEpoch === null) {
    throw new LocatorError(
      "BLOB_UNCERTIFIED",
      `Walrus blob ${locator.blobId} (${locator.blobObjectId}) is not certified`,
    );
  }
  if (endEpoch <= currentEpoch) {
    throw new LocatorError(
      "BLOB_EXPIRED",
      `Walrus blob ${locator.blobId} expired at epoch ${endEpoch} (current epoch ${currentEpoch})`,
    );
  }

  let remoteBytes;
  if (readVia === "aggregator") {
    const res = await fetchImpl(`${aggregatorUrl}/v1/blobs/${locator.blobId}`, {
      signal: AbortSignal.timeout(60_000),
      cache: "no-store",
    });
    if (!res.ok) {
      throw new LocatorError("AGGREGATOR_READ_FAILED", `Aggregator returned HTTP ${res.status} for blob ${locator.blobId}`);
    }
    remoteBytes = new Uint8Array(await res.arrayBuffer());
  } else {
    remoteBytes = await walrusRead.readBlobByObjectId(locator.blobObjectId);
  }
  const remoteSha256 = sha256Hex(remoteBytes);
  if (remoteSha256 !== locator.sha256 || !Buffer.from(remoteBytes).equals(fixtureBytes)) {
    throw new LocatorError(
      "REMOTE_HASH_MISMATCH",
      `Walrus bytes sha256 (${remoteSha256}) do not match locator.sha256 (${locator.sha256})`,
    );
  }

  return {
    verified: true,
    locator,
    certification: {
      certifiedEpoch,
      currentEpoch,
      endEpoch,
      deletable,
    },
    bytes: remoteBytes.length,
    readVia,
    author: rev.author,
    publicHead: entry.publicHead,
  };
}
