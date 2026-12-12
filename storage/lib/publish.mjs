import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import {
  addEntryFromBytes,
  createCollection,
  createPublication,
  StorageMode,
  toPublicationId,
  toPublisherCapId,
} from "@arcadiasystems/morse-sdk";
import {
  assertTestnetChain,
  createWriteClients,
  DEFAULT_COLLECTION,
  DEFAULT_EPOCHS,
  DEFAULT_KEY_FILE,
  DEFAULT_PUB_STATE_FILE,
  sha256Hex,
} from "./config.mjs";

export async function publishFixture({
  fixturePath,
  keyFile = DEFAULT_KEY_FILE,
  stateFile = DEFAULT_PUB_STATE_FILE,
  publicationId: argPublicationId,
  publisherCapId: argPublisherCapId,
  collection = DEFAULT_COLLECTION,
  entryName,
  epochs = DEFAULT_EPOCHS,
  slug,
  newPublication = false,
  rpcUrl,
}) {
  const bytes = readFileSync(fixturePath);
  const sha256 = sha256Hex(bytes);
  const resolvedEntryName = entryName ?? basename(fixturePath, ".json");

  const { config, suiClient, walrusWrite, adapter, reader } = createWriteClients({
    rpcUrl,
    keyFile,
  });

  await assertTestnetChain(suiClient);

  let publicationId = argPublicationId ? toPublicationId(argPublicationId) : null;
  let publisherCapId = argPublisherCapId ? toPublisherCapId(argPublisherCapId) : null;
  let publicationCreated = false;

  if ((!publicationId || !publisherCapId) && !newPublication && existsSync(stateFile)) {
    const saved = JSON.parse(readFileSync(stateFile, "utf8"));
    if (saved.publicationId && saved.publisherCapId && (!saved.collection || saved.collection === collection)) {
      publicationId = toPublicationId(saved.publicationId);
      publisherCapId = toPublisherCapId(saved.publisherCapId);
    }
  }

  if (!publicationId || !publisherCapId) {
    const pubSlug = slug ?? `correction-desk-${Date.now().toString(36)}`;
    const pubRes = await createPublication(adapter, config, {
      name: "Correction Desk",
      slug: pubSlug,
    });
    publicationId = pubRes.publicationId;
    publisherCapId = pubRes.publisherCapId;
    publicationCreated = true;

    await createCollection(adapter, config, {
      publicationId,
      publisherCapId,
      name: collection,
      storageMode: StorageMode.Blob,
    });

    mkdirSync(dirname(stateFile), { recursive: true, mode: 0o700 });
    writeFileSync(
      stateFile,
      JSON.stringify(
        {
          network: "testnet",
          publicationId,
          ownerCapId: pubRes.ownerCapId,
          publisherCapId,
          collection,
          slug: pubSlug,
        },
        null,
        2,
      ) + "\n",
      { mode: 0o600 },
    );
  }

  const res = await addEntryFromBytes(adapter, config, {
    walrus: walrusWrite,
    publicationId,
    publisherCapId,
    collectionName: collection,
    name: resolvedEntryName,
    bytes,
    contentType: "application/json",
    upload: {
      epochs,
      deletable: true,
    },
  });

  // Confirm authoritative entryId/revision from on-chain reader
  const entry = await reader.getEntry(publicationId, collection, res.entryId);

  const locator = {
    network: "testnet",
    publicationId,
    collection,
    entryId: entry.id,
    revision: res.revisionId,
    blobObjectId: res.blobObjectId,
    blobId: res.blobId,
    sha256,
  };

  return {
    locator,
    digest: res.digest,
    gasUsedMist: res.gasUsedMist.toString(),
    publicationCreated,
    publicHead: entry.publicHead,
    draftHead: entry.draftHead,
  };
}
