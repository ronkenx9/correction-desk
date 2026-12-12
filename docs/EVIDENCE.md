# Testnet evidence

Recorded 11 December 2026. Every value below is public testnet data about a synthetic fixture. The JSON files in `evidence/testnet/` hold the same values in the form the verifiers read. No file here contains a key.

## The revision

| | |
|---|---|
| Fixture | `fixtures/tideglass-v2.json`, 321 bytes |
| SHA-256 | `a3a76ab3f99faeddfc3ad12b39ad9da4de7466c78f0c70be83647ab52cf15d15` |
| Network | Sui testnet, Walrus testnet |
| Morse publication | `0x93752accfcbb0285338d4b3de2308bebf37faee757453aba1883cf821d4bf0b3` |
| Collection / entry / revision | `corrections` / 1 / 0 |
| Sui blob object | `0xc93317cc952148f835bb4d25afc07e01f236c13595f839c5670f520b4a134c0c` |
| Walrus blob ID | `YJeXxpSrwJqDq7b8UgKQmkunMogn6YyzFTNfVFCZgUM` |
| Publish transaction (Sui) | `FvUYy5UFARv744cqS8FR9zTj6wcQyoEYubX62KkUnqx5` |
| Revision author (Sui) | `0xb03316a67f16d98ea699c168139f5ca6a4546a5c42310cf7892e005f90f9fc77` |
| Certified at / paid until | Walrus epoch 608 / epoch 661 (read at epoch 608) |
| Deletable | Yes. Morse's standard entry path requires a deletable blob |

Walrus testnet epochs last about a day, so the paid term runs to roughly early February 2027 unless the blob is deleted or the testnet is reset.

Entry 0 in the same collection holds the same bytes with a five-epoch term (blob object `0x4b41550c7b2781429fdef57ecfcea55ea32f283bb52102f45fb6acddbbd9978c`, publish transaction `GvFgzcVUar2W5UK37DJS9WLSNJeVB5hrDWp1vASqvJmB`). It was the first write. It was republished as entry 1 with a longer term before any payment, because the payment memo fixes the locator. Entry 0 was not paid for.

## The payment

| | |
|---|---|
| Network | Arc Testnet, chain ID 5042002 |
| Transaction | `0xe493a434bd8d32fd20bd740ee7284d94a17caa39b54e8d5a0f075196e094ac86` |
| Block | 76777889 |
| From (editor's disposable wallet) | `0xd75B276783f1bED75043abc9f529a899860600bE` |
| To | Memo contract `0x5294E9927c3306DcBaDb03fe70b92e01cCede505` |
| USDC transfer, log 6 | emitter `0x3600000000000000000000000000000000000000`, to `0xe4e8536D6d0eEe899640Fa4ACa86e16018fF5701`, value 250000 (0.25 USDC at 6 decimals) |
| Memo event, log 7 | memo ID `0x0a0b0dfa0cf3288110ac4bbeb91d7ac239acb96a9f69ae77f1518d99247288ab` |
| Gas | 101247 at 25 gwei = 0.002531175 USDC, separate from the payout |

Log 5 in the same receipt is Arc's native-system record of the same transfer at 18 decimals. It is not a second payment and the verifier does not count it.

Both wallets are disposable keys generated for this demo. The "contributor" address belongs to the demo, not to a person.

## How the two are tied

The memo data is the UTF-8 JSON of the locator with keys in this order: `network, publicationId, collection, entryId, revision, blobObjectId, blobId, sha256`, with no whitespace. The memo ID is the keccak256 of those bytes. Anyone can recompute it from `evidence/testnet/locator.json`:

```bash
cd arc && npm ci
node cli.mjs prepare ../evidence/testnet/locator.json ../evidence/testnet/terms.json
```

## Check it yourself

With this repository (reads only; no wallet is created or needed):

```bash
(cd storage && npm ci) && (cd arc && npm ci)
npm run verify:testnet
```

Without this repository:

```bash
# bytes
curl -s https://aggregator.walrus-testnet.walrus.space/v1/blobs/YJeXxpSrwJqDq7b8UgKQmkunMogn6YyzFTNfVFCZgUM | sha256sum

# receipt
curl -s -X POST https://rpc.testnet.arc.io -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getTransactionReceipt","params":["0xe493a434bd8d32fd20bd740ee7284d94a17caa39b54e8d5a0f075196e094ac86"]}'
```

In the receipt, look for `status: 0x1`, log 6 from the USDC contract with value `0x3d090`, and log 7 from the Memo contract whose fourth topic is the memo ID. Explorers: `https://explorer.testnet.arc.io/tx/<hash>` and `https://suiscan.xyz/testnet/object/<blob object>`.

An aggregator response shows the bytes can be fetched now. Certification and the paid term come from the Sui blob object, which `storage/cli.mjs verify` reads directly.

## What was checked, and from where

- The publish and the payment were signed on two separate machines, each holding only its own disposable key.
- `npm run verify:testnet` was then run on a third machine with no keys and `HOME` pointed at a nonexistent directory. It reported storage verified and payment paid.
- The receipt was also read with plain `curl` against the Arc RPC, without this project's code. Status, sender, target, both transfer logs and the memo topic matched.
- After the payment, the payee's native balance read 0.25 USDC and the payer's read 19.747468825 (20 from the faucet, minus 0.25, minus gas).
- A second `desk.mjs pay` with the same memo ID was refused. Calling `arc/cli.mjs pay` directly, bypassing the desk, returned `already_paid` with the same transaction hash and sent nothing.
