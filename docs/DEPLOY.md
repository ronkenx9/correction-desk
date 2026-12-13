# Running and deploying

## Local

```bash
npm test
npm start                       # rehearsal, http://127.0.0.1:3817
(cd storage && npm ci) && (cd arc && npm ci)
npm run verify:testnet          # both live records as JSON
npm run start:testnet           # live read-only view of evidence/testnet
```

`PORT` changes the port. `DESK_DIR` changes where records are read from and written to. By default the server binds to 127.0.0.1 and rejects requests whose `Host` header is not loopback.

## Hosting the read-only view

The hosted copy is the testnet view only. It holds no wallet, and every HTTP action except `verify` is refused, so a visitor cannot approve, publish or pay. Rehearsal mode is not for public hosting: it has one shared state and a reset button, and the server refuses a public host or a non-loopback bind outside testnet mode.

### Hugging Face Spaces (what the repository is set up for)

The YAML header at the top of `README.md` configures a Docker Space: `sdk: docker`, `app_port: 7860`. The image listens on 7860.

```bash
hf auth login                                   # a token with the Write role
hf repos create spaces/<user>/correction-desk --space-sdk docker --public --flavor cpu-basic
git archive --format=tar --prefix=space/ HEAD | tar -x -C /tmp
hf upload spaces/<user>/correction-desk /tmp/space .
```

`hf upload` is used instead of `git push` because the Hub refuses binary files (the screenshots and the recording) pushed as plain git objects. The Space builds the `Dockerfile` and serves it at `https://<user>-correction-desk.hf.space`.

Nothing needs configuring. Inside a Space the server takes its public hostname from the `SPACE_HOST` variable the platform sets, and in that case alone it lets `https://huggingface.co` show the page in a frame, which is how the Space page displays an app. Everywhere else framing stays forbidden.

The page opens at once, showing the recorded locator and transaction marked `checking`, with working explorer links, and updates itself when the live check returns.

The image reads the stored bytes through a public Walrus aggregator (`WALRUS_READ=aggregator`) and the page says so. Certification and the paid term are still read from Sui either way. Two reasons: Hugging Face documents that Spaces can only make outbound connections on ports 80, 443 and 8080, while the direct read talks to storage nodes on other ports (the direct read was not tried on a Space); and in a local container limited to 0.1 CPU the direct read took three to four minutes and failed three times out of four with "unable to retrieve enough slivers". On a host with a full CPU and unrestricted outbound ports, set `WALRUS_READ=storage-nodes` to get the direct read, which is what the local commands do.

### Any other container host

```bash
docker build -t correction-desk .
docker run --read-only -p 7860:7860 -e DESK_PUBLIC_HOST=desk.example.org correction-desk
```

| Variable | Meaning |
|---|---|
| `DESK_PUBLIC_HOST` | The public hostname; defaults to `SPACE_HOST` on Hugging Face. Required when binding beyond loopback. Requests for any other host get 403, and browser actions must come from `https://<that host>` |
| `DESK_BIND` | Listen address. The image sets `0.0.0.0`; the default is `127.0.0.1` |
| `PORT` | Listen port. The image sets 7860 |
| `WALRUS_READ` | `aggregator` (the image's setting) or `storage-nodes` (the default elsewhere) |

The host must terminate TLS. Most pass the public `Host` header through; a proxy that rewrites it to `localhost` also works, because browser actions are accepted from `https://<DESK_PUBLIC_HOST>` either way. The direct read also needs outbound connections on arbitrary ports, because it talks to Walrus storage nodes; aggregator mode needs only HTTPS. `GET /healthz` answers 200 without touching the network. The live checks run one at a time and at most once every ten seconds however many visitors press recheck.

Do not copy wallet state to a host. The read-only view needs none.

## Repeating the testnet writes with fresh wallets

1. In `storage/`: `node cli.mjs keygen` writes a new Sui key to `~/.local/state/correction-desk/testnet.key` and refuses to overwrite one. `node cli.mjs faucet` requests test SUI (or use `https://faucet.sui.io/`). `node cli.mjs get-wal --mist 20000000` exchanges 0.02 SUI for WAL. `node cli.mjs preflight --epochs 53` reports whether the balances cover a publish. These three helper commands were added after the recorded run, which did the same steps by hand; they have unit tests but have not been run against the network.
2. `node arc/cli.mjs wallet` creates a disposable payer and payee under `~/.correction-desk-arc/`. Fund the payer at `https://faucet.circle.com/` (Arc Testnet; 20 test USDC, no account).
3. Use a new, empty `DESK_DIR` and follow the operator flow in the README. `evidence/testnet` is already paid and will refuse.

Keys stay in those two home-directory locations with owner-only permissions. Neither is inside the repository, and `.gitignore` excludes `.desk/`, `*.key` and `.env*` as a second guard.

The keys used for the recorded run lived on temporary machines and were not copied anywhere. Treat that stored blob as unmanageable: it stays until its paid term ends at Walrus epoch 661 or the testnet is reset.
