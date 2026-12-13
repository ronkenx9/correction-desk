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

### Render (what the repository is set up for)

1. Sign in at `https://render.com` with the GitHub account that owns this repository.
2. Open `https://render.com/deploy?repo=https://github.com/ronkenx9/correction-desk` and apply the blueprint. It reads `render.yaml`, builds the `Dockerfile` and starts one free web service.
3. Open the `onrender.com` URL Render shows. The server takes its public hostname from Render's `RENDER_EXTERNAL_HOSTNAME`, so nothing needs configuring.

The blueprint sets `autoDeploy: false`: later pushes do not change the running demo until someone redeploys by hand.

What to expect on the free plan (0.1 CPU, 512 MB):

- After 15 idle minutes Render stops the service. The next visit waits about a minute on Render's own loading page.
- The page then opens at once, showing the recorded locator and transaction marked `checking`, with working explorer links.
- The live check then takes about 20 seconds. That figure comes from running this image locally under the same limits (`docker run --read-only --cpus 0.1 --memory 512m`), not from Render itself.

The image reads the stored bytes through a public Walrus aggregator (`WALRUS_READ=aggregator`) and the page says so. Under 0.1 CPU the direct read from storage nodes took three to four minutes and failed three times out of four with "unable to retrieve enough slivers", so it is not used on the hosted copy. Certification and the paid term are still read from Sui either way. On a host with a full CPU, set `WALRUS_READ=storage-nodes` to get the direct read, which is what the local commands do.

### Hugging Face Spaces (not deployed)

The server also runs in a Docker Space: it takes its public hostname from the `SPACE_HOST` variable the platform sets, and in that case alone lets `https://huggingface.co` show the page in a frame. A Space additionally needs a YAML header at the top of `README.md` with `sdk: docker` and `app_port: 10000`. This was tested only in a local container. On 13 December 2026 Hugging Face refused to create a Docker Space on a free account ("requires a PRO subscription"), so no Space exists.

### Any other container host

```bash
docker build -t correction-desk .
docker run --read-only -p 10000:10000 -e DESK_PUBLIC_HOST=desk.example.org correction-desk
```

| Variable | Meaning |
|---|---|
| `DESK_PUBLIC_HOST` | The public hostname; defaults to `SPACE_HOST` or `RENDER_EXTERNAL_HOSTNAME` when the platform sets one. Required when binding beyond loopback. Requests for any other host get 403, and browser actions must come from `https://<that host>` |
| `DESK_BIND` | Listen address. The image sets `0.0.0.0`; the default is `127.0.0.1` |
| `PORT` | Listen port. The image sets 10000 |
| `WALRUS_READ` | `aggregator` (the image's setting) or `storage-nodes` (the default elsewhere) |

The host must terminate TLS. Most pass the public `Host` header through; a proxy that rewrites it to `localhost` also works, because browser actions are accepted from `https://<DESK_PUBLIC_HOST>` either way. The direct read also needs outbound connections on arbitrary ports, because it talks to Walrus storage nodes; aggregator mode needs only HTTPS. `GET /healthz` answers 200 without touching the network. The live checks run one at a time and at most once every ten seconds however many visitors press recheck.

Do not copy wallet state to a host. The read-only view needs none.

## Repeating the testnet writes with fresh wallets

1. In `storage/`: `node cli.mjs keygen` writes a new Sui key to `~/.local/state/correction-desk/testnet.key` and refuses to overwrite one. `node cli.mjs faucet` requests test SUI (or use `https://faucet.sui.io/`). `node cli.mjs get-wal --mist 20000000` exchanges 0.02 SUI for WAL. `node cli.mjs preflight --epochs 53` reports whether the balances cover a publish. These three helper commands were added after the recorded run, which did the same steps by hand; they have unit tests but have not been run against the network.
2. `node arc/cli.mjs wallet` creates a disposable payer and payee under `~/.correction-desk-arc/`. Fund the payer at `https://faucet.circle.com/` (Arc Testnet; 20 test USDC, no account).
3. Use a new, empty `DESK_DIR` and follow the operator flow in the README. `evidence/testnet` is already paid and will refuse.

Keys stay in those two home-directory locations with owner-only permissions. Neither is inside the repository, and `.gitignore` excludes `.desk/`, `*.key` and `.env*` as a second guard.

The keys used for the recorded run lived on temporary machines and were not copied anywhere. Treat that stored blob as unmanageable: it stays until its paid term ends at Walrus epoch 661 or the testnet is reset.
