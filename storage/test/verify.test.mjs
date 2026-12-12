import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { blobIdToInt } from "@mysten/walrus";
import {
  LocatorError,
  sha256Hex,
  SUI_TESTNET_CHAIN_ID,
  validateLocator,
} from "../lib/config.mjs";
import { verifyFixture } from "../lib/verify.mjs";
import { exchangeSuiForWal, generateKeyFile } from "../lib/wallet.mjs";

const PUB_ID = "0x" + "11".repeat(32);
const BLOB_OBJ_ID = "0x" + "22".repeat(32);
const OTHER_BLOB_OBJ_ID = "0x" + "33".repeat(32);
const AUTHOR = "0x" + "44".repeat(32);
const BLOB_ID = "YJeXxpSrwJqDq7b8UgKQmkunMogn6YyzFTNfVFCZgUM";
const OTHER_BLOB_ID = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

function makeFixtureDir(content = '{"ok":true}\n') {
  const dir = mkdtempSync(join(tmpdir(), "cd-storage-test-"));
  const fixturePath = join(dir, "fixture.json");
  const bytes = Buffer.from(content, "utf8");
  writeFileSync(fixturePath, bytes);
  return { dir, fixturePath, bytes, sha256: sha256Hex(bytes) };
}

function makeLocator(sha256, overrides = {}) {
  return {
    network: "testnet",
    publicationId: PUB_ID,
    collection: "corrections",
    entryId: 0,
    revision: 0,
    blobObjectId: BLOB_OBJ_ID,
    blobId: BLOB_ID,
    sha256,
    ...overrides,
  };
}

function makeMockClients(bytes, overrides = {}) {
  return {
    suiClient: {
      getChainIdentifier: async () => ({
        chainIdentifier: overrides.chainIdentifier ?? SUI_TESTNET_CHAIN_ID,
      }),
    },
    reader: {
      getEntry: async () =>
        overrides.entry ?? {
          id: 0,
          name: "fixture",
          publicHead: 0,
          draftHead: null,
          revisions: [
            {
              id: 0,
              blobRef: { kind: "blob", blobObjectId: BLOB_OBJ_ID },
              contentType: "application/json",
              encrypted: false,
              accessPolicy: "public",
              sealId: null,
              author: AUTHOR,
            },
          ],
        },
    },
    walrusClient: {
      getBlobObject: async () =>
        overrides.blobObj ?? {
          id: BLOB_OBJ_ID,
          blob_id: blobIdToInt(BLOB_ID).toString(),
          certified_epoch: 608,
          storage: { start_epoch: 608, end_epoch: 613 },
          deletable: true,
        },
      systemState: async () => ({
        committee: { epoch: overrides.currentEpoch ?? 608 },
      }),
    },
    walrusRead: {
      readBlobByObjectId: async () => overrides.remoteBytes ?? new Uint8Array(bytes),
    },
  };
}

test("validateLocator accepts valid testnet locator and rejects bad fields", () => {
  const valid = makeLocator("a".repeat(64));
  assert.equal(validateLocator(valid).network, "testnet");

  assert.throws(
    () => validateLocator({ ...valid, network: "mainnet" }),
    (err) => err instanceof LocatorError && err.code === "UNSUPPORTED_NETWORK",
  );
  assert.throws(
    () => validateLocator({ ...valid, sha256: "0x" + "a".repeat(64) }),
    (err) => err instanceof LocatorError && err.code === "INVALID_LOCATOR",
  );
  assert.throws(
    () => validateLocator({ ...valid, entryId: -1 }),
    (err) => err instanceof LocatorError && err.code === "INVALID_LOCATOR",
  );
  assert.throws(
    () => validateLocator({ ...valid, revision: 1.5 }),
    (err) => err instanceof LocatorError && err.code === "INVALID_LOCATOR",
  );
  assert.throws(
    () => validateLocator({ ...valid, collection: "" }),
    (err) => err instanceof LocatorError && err.code === "INVALID_LOCATOR",
  );
});

test("verifyFixture succeeds on valid pinned revision, certification, and bytes", async () => {
  const { dir, fixturePath, bytes, sha256 } = makeFixtureDir();
  try {
    const locator = makeLocator(sha256);
    const res = await verifyFixture({
      fixturePath,
      locator,
      clients: makeMockClients(bytes),
    });
    assert.deepEqual(res, {
      verified: true,
      locator,
      certification: {
        certifiedEpoch: 608,
        currentEpoch: 608,
        endEpoch: 613,
        deletable: true,
      },
      bytes: bytes.length,
      readVia: "storage-nodes",
      author: AUTHOR,
      publicHead: 0,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyFixture verifies pinned older revision even when publicHead advanced", async () => {
  const { dir, fixturePath, bytes, sha256 } = makeFixtureDir();
  try {
    const locator = makeLocator(sha256, { revision: 0 });
    const clients = makeMockClients(bytes, {
      entry: {
        id: 0,
        name: "fixture",
        publicHead: 1,
        draftHead: null,
        revisions: [
          {
            id: 0,
            blobRef: { kind: "blob", blobObjectId: BLOB_OBJ_ID },
            contentType: "application/json",
            encrypted: false,
            accessPolicy: "public",
            sealId: null,
            author: AUTHOR,
          },
          {
            id: 1,
            blobRef: { kind: "blob", blobObjectId: OTHER_BLOB_OBJ_ID },
            contentType: "application/json",
            encrypted: false,
            accessPolicy: "public",
            sealId: null,
            author: AUTHOR,
          },
        ],
      },
    });
    const res = await verifyFixture({ fixturePath, locator, clients });
    assert.equal(res.verified, true);
    assert.equal(res.publicHead, 1);
    assert.equal(res.locator.revision, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyFixture rejects wrong chain, hash mismatch, missing revision, and blob mismatches", async () => {
  const { dir, fixturePath, bytes, sha256 } = makeFixtureDir();
  try {
    await assert.rejects(
      () =>
        verifyFixture({
          fixturePath,
          locator: makeLocator("b".repeat(64)),
          clients: makeMockClients(bytes),
        }),
      (err) => err instanceof LocatorError && err.code === "LOCAL_HASH_MISMATCH",
    );

    await assert.rejects(
      () =>
        verifyFixture({
          fixturePath,
          locator: makeLocator(sha256),
          clients: makeMockClients(bytes, { chainIdentifier: "wrong-chain" }),
        }),
      (err) => err instanceof LocatorError && err.code === "WRONG_CHAIN",
    );

    await assert.rejects(
      () =>
        verifyFixture({
          fixturePath,
          locator: makeLocator(sha256, { revision: 2 }),
          clients: makeMockClients(bytes),
        }),
      (err) => err instanceof LocatorError && err.code === "REVISION_NOT_FOUND",
    );

    await assert.rejects(
      () =>
        verifyFixture({
          fixturePath,
          locator: makeLocator(sha256, { blobObjectId: OTHER_BLOB_OBJ_ID }),
          clients: makeMockClients(bytes),
        }),
      (err) => err instanceof LocatorError && err.code === "BLOB_OBJECT_MISMATCH",
    );

    await assert.rejects(
      () =>
        verifyFixture({
          fixturePath,
          locator: makeLocator(sha256, { blobId: OTHER_BLOB_ID }),
          clients: makeMockClients(bytes),
        }),
      (err) => err instanceof LocatorError && err.code === "BLOB_ID_MISMATCH",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyFixture rejects uncertified, expired, and tampered remote bytes", async () => {
  const { dir, fixturePath, bytes, sha256 } = makeFixtureDir();
  try {
    await assert.rejects(
      () =>
        verifyFixture({
          fixturePath,
          locator: makeLocator(sha256),
          clients: makeMockClients(bytes, {
            blobObj: {
              id: BLOB_OBJ_ID,
              blob_id: blobIdToInt(BLOB_ID).toString(),
              certified_epoch: null,
              storage: { start_epoch: 608, end_epoch: 613 },
              deletable: true,
            },
          }),
        }),
      (err) => err instanceof LocatorError && err.code === "BLOB_UNCERTIFIED",
    );

    await assert.rejects(
      () =>
        verifyFixture({
          fixturePath,
          locator: makeLocator(sha256),
          clients: makeMockClients(bytes, { currentEpoch: 613 }),
        }),
      (err) => err instanceof LocatorError && err.code === "BLOB_EXPIRED",
    );

    await assert.rejects(
      () =>
        verifyFixture({
          fixturePath,
          locator: makeLocator(sha256),
          clients: makeMockClients(bytes, {
            remoteBytes: Buffer.from('{"ok":false}\n', "utf8"),
          }),
        }),
      (err) => err instanceof LocatorError && err.code === "REMOTE_HASH_MISMATCH",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("generateKeyFile writes 0600 Bech32 secret key, refuses overwrite, and never returns secret", () => {
  const dir = mkdtempSync(join(tmpdir(), "cd-keygen-test-"));
  const keyFile = join(dir, "nested", "testnet.key");
  try {
    const res = generateKeyFile({ keyFile });
    assert.equal(res.created, true);
    assert.equal(res.keyFile, keyFile);
    assert.match(res.address, /^0x[0-9a-f]{64}$/);
    assert.equal("secret" in res, false);
    assert.equal("secretKey" in res, false);

    const mode = statSync(keyFile).mode & 0o777;
    assert.equal(mode, 0o600);

    const secret = readFileSync(keyFile, "utf8").trim();
    assert.match(secret, /^suiprivkey1/);
    const loaded = Ed25519Keypair.fromSecretKey(secret);
    assert.equal(loaded.toSuiAddress(), res.address);

    assert.throws(() => generateKeyFile({ keyFile }), { code: "EEXIST" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("exchangeSuiForWal rejects non-positive mist before touching network", async () => {
  await assert.rejects(
    () => exchangeSuiForWal({ mist: 0 }),
    (err) => err instanceof LocatorError && err.code === "INVALID_AMOUNT",
  );
  await assert.rejects(
    () => exchangeSuiForWal({ mist: -100 }),
    (err) => err instanceof LocatorError && err.code === "INVALID_AMOUNT",
  );
});

test("verifyFixture can read bytes through an aggregator and says so", async () => {
  const { dir, fixturePath, bytes, sha256 } = makeFixtureDir();
  try {
    const locator = makeLocator(sha256);
    const direct = () => { throw new Error("storage nodes must not be asked in aggregator mode"); };
    const clients = { ...makeMockClients(bytes), walrusRead: { readBlobByObjectId: direct } };
    const urls = [];
    const serve = (body, status = 200) => async (url) => {
      urls.push(url);
      return { ok: status === 200, status, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
    };
    const res = await verifyFixture({ fixturePath, locator, clients, readVia: "aggregator", aggregatorUrl: "https://agg.example", fetchImpl: serve(bytes) });
    assert.equal(res.verified, true);
    assert.equal(res.readVia, "aggregator");
    assert.deepEqual(urls, [`https://agg.example/v1/blobs/${BLOB_ID}`]);

    await assert.rejects(
      verifyFixture({ fixturePath, locator, clients, readVia: "aggregator", fetchImpl: serve(Buffer.from("tampered")) }),
      (err) => err.code === "REMOTE_HASH_MISMATCH",
    );
    await assert.rejects(
      verifyFixture({ fixturePath, locator, clients, readVia: "aggregator", fetchImpl: serve(bytes, 404) }),
      (err) => err.code === "AGGREGATOR_READ_FAILED",
    );
    await assert.rejects(
      verifyFixture({ fixturePath, locator, clients, readVia: "cache" }),
      (err) => err.code === "INVALID_READ_MODE",
    );
    const plain = await verifyFixture({ fixturePath, locator, clients: makeMockClients(bytes) });
    assert.equal(plain.readVia, "storage-nodes");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
