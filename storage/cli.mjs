#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  DEFAULT_COLLECTION,
  DEFAULT_EPOCHS,
  DEFAULT_KEY_FILE,
  DEFAULT_PUB_STATE_FILE,
  LocatorError,
} from "./lib/config.mjs";
import { runPreflight } from "./lib/preflight.mjs";
import { publishFixture } from "./lib/publish.mjs";
import { verifyFixture } from "./lib/verify.mjs";
import { exchangeSuiForWal, generateKeyFile, requestTestnetSui } from "./lib/wallet.mjs";

function usage() {
  return [
    "Usage:",
    "  node cli.mjs keygen [--key-file <path>]",
    "  node cli.mjs faucet [--address <0x...>] [--key-file <path>]",
    "  node cli.mjs get-wal --mist <n> [--key-file <path>] [--rpc-url <url>]",
    "  node cli.mjs preflight [--bytes <n>] [--epochs <n>] [--key-file <path>] [--rpc-url <url>]",
    "  node cli.mjs publish <fixture.json> [--collection <name>] [--entry-name <name>] [--epochs <n>]",
    "                       [--publication-id <id>] [--publisher-cap-id <id>] [--slug <slug>]",
    "                       [--new-publication] [--key-file <path>] [--state-file <path>]",
    "                       [--out <locator.json>] [--rpc-url <url>]",
    "  node cli.mjs verify <fixture.json> <locator.json> [--rpc-url <url>]",
  ].join("\n");
}

function fail(code, message) {
  process.stderr.write(JSON.stringify({ verified: false, code, error: message }) + "\n");
  process.exit(1);
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  if (!cmd || cmd === "-h" || cmd === "--help") {
    process.stdout.write(usage() + "\n");
    process.exit(0);
  }

  if (cmd === "keygen") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        "key-file": { type: "string" },
      },
      allowPositionals: false,
    });
    const res = generateKeyFile({
      keyFile: values["key-file"] ?? DEFAULT_KEY_FILE,
    });
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    return;
  }

  if (cmd === "faucet") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        address: { type: "string" },
        "key-file": { type: "string" },
      },
      allowPositionals: false,
    });
    const res = await requestTestnetSui({
      address: values.address,
      keyFile: values["key-file"] ?? DEFAULT_KEY_FILE,
    });
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    return;
  }

  if (cmd === "get-wal") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        mist: { type: "string" },
        "key-file": { type: "string" },
        "rpc-url": { type: "string" },
      },
      allowPositionals: false,
    });
    if (!values.mist || !/^[1-9][0-9]*$/.test(values.mist)) {
      fail("USAGE_ERROR", "Usage: node cli.mjs get-wal --mist <positive-integer>");
    }
    const res = await exchangeSuiForWal({
      mist: BigInt(values.mist),
      keyFile: values["key-file"] ?? DEFAULT_KEY_FILE,
      rpcUrl: values["rpc-url"],
    });
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    return;
  }

  if (cmd === "preflight") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        bytes: { type: "string" },
        epochs: { type: "string" },
        "key-file": { type: "string" },
        "rpc-url": { type: "string" },
      },
      allowPositionals: false,
    });
    const res = await runPreflight({
      bytesLength: values.bytes ? Number(values.bytes) : 1024,
      epochs: values.epochs ? Number(values.epochs) : DEFAULT_EPOCHS,
      keyFile: values["key-file"] ?? DEFAULT_KEY_FILE,
      rpcUrl: values["rpc-url"],
    });
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    return;
  }

  if (cmd === "publish") {
    const { values, positionals } = parseArgs({
      args: argv.slice(1),
      options: {
        collection: { type: "string" },
        "entry-name": { type: "string" },
        epochs: { type: "string" },
        "publication-id": { type: "string" },
        "publisher-cap-id": { type: "string" },
        slug: { type: "string" },
        "new-publication": { type: "boolean", default: false },
        "key-file": { type: "string" },
        "state-file": { type: "string" },
        out: { type: "string" },
        "rpc-url": { type: "string" },
      },
      allowPositionals: true,
    });
    const fixturePath = positionals[0];
    if (!fixturePath) {
      fail("USAGE_ERROR", "Missing <fixture.json> argument");
    }
    const res = await publishFixture({
      fixturePath,
      collection: values.collection ?? DEFAULT_COLLECTION,
      entryName: values["entry-name"],
      epochs: values.epochs ? Number(values.epochs) : DEFAULT_EPOCHS,
      publicationId: values["publication-id"],
      publisherCapId: values["publisher-cap-id"],
      slug: values.slug,
      newPublication: values["new-publication"],
      keyFile: values["key-file"] ?? DEFAULT_KEY_FILE,
      stateFile: values["state-file"] ?? DEFAULT_PUB_STATE_FILE,
      rpcUrl: values["rpc-url"],
    });
    const locatorJson = JSON.stringify(res.locator, null, 2) + "\n";
    if (values.out) {
      writeFileSync(values.out, locatorJson);
    }
    process.stdout.write(locatorJson);
    process.stderr.write(
      JSON.stringify({
        published: true,
        digest: res.digest,
        gasUsedMist: res.gasUsedMist,
        publicationCreated: res.publicationCreated,
        publicHead: res.publicHead,
        draftHead: res.draftHead,
      }) + "\n",
    );
    return;
  }

  if (cmd === "verify") {
    const { values, positionals } = parseArgs({
      args: argv.slice(1),
      options: {
        "rpc-url": { type: "string" },
      },
      allowPositionals: true,
    });
    const [fixturePath, locatorPath] = positionals;
    if (!fixturePath || !locatorPath) {
      fail("USAGE_ERROR", "Usage: node cli.mjs verify <fixture.json> <locator.json>");
    }
    const locator = JSON.parse(readFileSync(locatorPath, "utf8"));
    const res = await verifyFixture({
      fixturePath,
      locator,
      rpcUrl: values["rpc-url"],
    });
    process.stdout.write(JSON.stringify(res, null, 2) + "\n", () => process.exit(0));
    return;
  }

  fail("UNKNOWN_COMMAND", `Unknown command: ${cmd}`);
}

main().catch((err) => {
  const code = err instanceof LocatorError ? err.code : err?.name || "ERROR";
  fail(code, err?.message || String(err));
});
