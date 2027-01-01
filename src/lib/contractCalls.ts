// Builds transactions for both the package on testnet today and the newer source in contracts/,
// which adds a shared VoiceRegistry argument and a voice_id on payments.
import { coinWithBalance, Transaction } from "@mysten/sui/transactions";
import { dAppKit } from "./dapp-kit";
import { PACKAGE_ID, PLATFORM_ADDRESS, suiToMist } from "./config";

async function parameterCount(moduleName: string, name: string) {
  const { function: fn } = await dAppKit.getClient().core.getMoveFunction({ packageId: PACKAGE_ID, moduleName, name });
  return fn.parameters.length;
}

function registry(tx: Transaction) {
  const id = process.env.NEXT_PUBLIC_SUI_VOICE_REGISTRY_ID;
  if (!id) throw new Error("NEXT_PUBLIC_SUI_VOICE_REGISTRY_ID is not set");
  return tx.object(id);
}

export async function registerVoiceTx(sender: string, v: { name: string; modelUri: string; rights: string; price: number }) {
  const tx = new Transaction();
  const args = [tx.pure.string(v.name), tx.pure.string(v.modelUri), tx.pure.string(v.rights), tx.pure.u64(suiToMist(v.price))];
  const needsRegistry = (await parameterCount("voice_identity", "register_voice")) === 6;
  const voice = tx.moveCall({
    target: `${PACKAGE_ID}::voice_identity::register_voice`,
    arguments: needsRegistry ? [registry(tx), ...args] : args,
  });
  tx.transferObjects([voice], sender);
  return tx;
}

export async function deleteVoiceTx(voiceObjectId: string) {
  const tx = new Transaction();
  const needsRegistry = (await parameterCount("voice_identity", "delete_voice")) === 3;
  tx.moveCall({
    target: `${PACKAGE_ID}::voice_identity::delete_voice`,
    arguments: needsRegistry ? [registry(tx), tx.object(voiceObjectId)] : [tx.object(voiceObjectId)],
  });
  return tx;
}

export async function buyLicenseTx(voiceObjectId: string, creator: string, priceMist: string) {
  const tx = new Transaction();
  const takesVoiceId = (await parameterCount("payment", "pay_with_royalty_split")) === 6;
  tx.moveCall({
    target: `${PACKAGE_ID}::payment::pay_with_royalty_split`,
    typeArguments: ["0x2::sui::SUI"],
    arguments: [
      coinWithBalance({ balance: BigInt(priceMist) }),
      ...(takesVoiceId ? [tx.pure.address(voiceObjectId)] : []),
      tx.pure.address(creator),
      tx.pure.address(PLATFORM_ADDRESS),
      tx.pure.address(creator), // royalty recipient
    ],
  });
  return tx;
}

export function transferTx(recipient: string, amountMist: bigint) {
  const tx = new Transaction();
  tx.transferObjects([coinWithBalance({ balance: amountMist })], recipient);
  return tx;
}

/** Signs, submits and waits. Returns the digest of a successful transaction. */
export async function execute(tx: Transaction, onSubmitted?: (digest: string) => void): Promise<string> {
  const result = await dAppKit.signAndExecuteTransaction({ transaction: tx });
  if (result.$kind === "FailedTransaction") {
    throw new Error(result.FailedTransaction.status.error?.message || "Transaction failed");
  }
  const digest = result.Transaction.digest;
  onSubmitted?.(digest);
  await dAppKit.getClient().core.waitForTransaction({ digest }).catch(() => {});
  return digest;
}
