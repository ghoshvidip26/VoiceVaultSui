// A paid transaction must not be lost if the tab closes before the server records it.
import { api, ApiError } from "./api";

type Pending = { kind: "purchases" | "passes"; voiceObjectId: string; txDigest: string; buyer: string };
const KEY = "voicevault_pending_payments";

const load = (): Pending[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
};
const drop = (digest: string) =>
  localStorage.setItem(KEY, JSON.stringify(load().filter((p) => p.txDigest !== digest)));

/** Call as soon as the wallet returns a digest, before waiting for anything. */
export const savePayment = (payment: Pending) =>
  localStorage.setItem(KEY, JSON.stringify([...load().filter((p) => p.txDigest !== payment.txDigest), payment]));

export async function redeemPayment(payment: Pending) {
  savePayment(payment);
  for (let attempt = 0; ; attempt++) {
    try {
      await api.redeem(payment.kind, payment.voiceObjectId, payment.txDigest);
      drop(payment.txDigest);
      return;
    } catch (error) {
      // 425: the indexer has not caught up with the transaction yet.
      if (error instanceof ApiError && error.status === 425 && attempt < 8) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        continue;
      }
      // Rejected for good; retrying would never succeed.
      if (error instanceof ApiError && [402, 409].includes(error.status)) drop(payment.txDigest);
      throw error;
    }
  }
}

export async function retryPendingPayments(buyer: string) {
  for (const payment of load().filter((p) => p.buyer === buyer)) {
    await redeemPayment(payment).catch((error) => console.error("Pending payment not redeemed", error));
  }
}

/** Run before asking for money: redeems earlier payments and refuses to charge again while one is outstanding. */
export async function settlePayments(buyer: string, voiceObjectId: string, kind: Pending["kind"]) {
  await retryPendingPayments(buyer);
  if (load().some((p) => p.buyer === buyer && p.voiceObjectId === voiceObjectId && p.kind === kind)) {
    throw new Error("Your earlier payment is not confirmed yet. Try again in a minute; you will not be charged twice.");
  }
}
