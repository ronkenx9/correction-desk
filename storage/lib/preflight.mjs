import {
  assertTestnetChain,
  createWriteClients,
  DEFAULT_EPOCHS,
  DEFAULT_KEY_FILE,
  WAL_COIN_TYPE,
} from "./config.mjs";

export async function runPreflight({
  keyFile = DEFAULT_KEY_FILE,
  bytesLength = 1024,
  epochs = DEFAULT_EPOCHS,
  rpcUrl,
} = {}) {
  const { suiClient, walrusClient, adapter } = createWriteClients({ rpcUrl, keyFile });
  const chainIdentifier = await assertTestnetChain(suiClient);
  const address = adapter.address;

  const [suiBal, walBal, cost, sysState] = await Promise.all([
    suiClient.getBalance({ owner: address }),
    suiClient.getBalance({ owner: address, coinType: WAL_COIN_TYPE }),
    walrusClient.storageCost(bytesLength, epochs),
    walrusClient.systemState(),
  ]);

  const suiMist = BigInt(suiBal.balance.balance);
  const walFrost = BigInt(walBal.balance.balance);
  const totalWalCost = BigInt(cost.totalCost);

  return {
    network: "testnet",
    chainIdentifier,
    address,
    currentEpoch: sysState.committee.epoch,
    epochs,
    bytesLength,
    balances: {
      suiMist: suiMist.toString(),
      walFrost: walFrost.toString(),
    },
    estimatedStorageCost: {
      storageCostFrost: cost.storageCost.toString(),
      writeCostFrost: cost.writeCost.toString(),
      totalCostFrost: totalWalCost.toString(),
    },
    ready: suiMist > 50_000_000n && walFrost >= totalWalCost,
  };
}
