import { HttpError } from "./http";

const publisher = () => (process.env.WALRUS_PUBLISHER_URL || "https://publisher.walrus-testnet.walrus.space").replace(/\/$/, "");
const aggregator = () => (process.env.WALRUS_AGGREGATOR_URL || "https://aggregator.walrus-testnet.walrus.space").replace(/\/$/, "");
// Testnet epochs last one day and 53 is the maximum.
const epochs = () => process.env.WALRUS_EPOCHS || "53";

export async function storeBlob(data: Uint8Array, owner: string): Promise<string> {
  const url = `${publisher()}/v1/blobs?epochs=${epochs()}&deletable=true&send_object_to=${owner}`;
  const response = await fetch(url, { method: "PUT", body: new Uint8Array(data), signal: AbortSignal.timeout(90_000) });
  const body = (await response.json().catch(() => null)) as null | {
    newlyCreated?: { blobObject?: { blobId?: string } };
    alreadyCertified?: { blobId?: string };
  };
  const blobId = body?.newlyCreated?.blobObject?.blobId ?? body?.alreadyCertified?.blobId;
  if (!response.ok || !blobId) {
    console.error("Walrus publish failed", response.status, body);
    throw new HttpError(502, "Walrus upload failed. Try again.");
  }
  return blobId;
}

export async function readBlob(blobId: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(`${aggregator()}/v1/blobs/${encodeURIComponent(blobId)}`, {
    signal: AbortSignal.timeout(60_000),
  });
  if (response.status === 404) throw new HttpError(404, "Voice audio has expired or does not exist on Walrus");
  if (!response.ok) throw new HttpError(502, "Walrus download failed. Try again.");
  return new Uint8Array(await response.arrayBuffer());
}
