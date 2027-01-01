// All server-side Sui reads. Plain GraphQL: public fullnodes no longer serve JSON-RPC.
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { PACKAGE_ID } from "@/lib/config";
import { HttpError } from "./http";

const SUI_COIN = /^0x0*2::sui::SUI$/;
export const VOICE_TYPE = `${normalizeSuiAddress(PACKAGE_ID)}::voice_identity::VoiceIdentity`;

export const graphqlUrl = () => process.env.SUI_GRAPHQL_URL || "https://graphql.testnet.sui.io/graphql";

async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const response = await fetch(graphqlUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await response.json().catch(() => null)) as { data?: T; errors?: { message: string }[] } | null;
  if (!response.ok || !body?.data || body.errors?.length) {
    console.error("Sui GraphQL error", response.status, body?.errors);
    throw new HttpError(502, "Could not read from Sui. Try again.");
  }
  return body.data;
}

export interface Voice {
  objectId: string;
  owner: string;
  name: string;
  modelUri: string;
  rights: string;
  priceMist: string;
}

interface ObjectNode {
  address: string;
  owner: { address?: { address: string } } | null;
  asMoveObject: { contents: { type: { repr: string }; json: Record<string, string> } } | null;
}

const OBJECT_FIELDS = `address owner { ... on AddressOwner { address { address } } }
  asMoveObject { contents { type { repr } json } }`;

function toVoice(node: ObjectNode | null): Voice | null {
  const contents = node?.asMoveObject?.contents;
  // The current holder is the creator; the `owner` field inside the object can go stale.
  const owner = node?.owner?.address?.address;
  if (!node || !contents || !owner || contents.type.repr !== VOICE_TYPE) return null;
  const { name, model_uri, rights, price_per_use } = contents.json;
  return { objectId: node.address, owner, name, modelUri: model_uri, rights, priceMist: price_per_use };
}

export async function getVoice(objectId: string): Promise<Voice> {
  const data = await graphql<{ object: ObjectNode | null }>(
    `query ($id: SuiAddress!) { object(address: $id) { ${OBJECT_FIELDS} } }`,
    { id: objectId },
  );
  const voice = toVoice(data.object);
  if (!voice) throw new HttpError(404, "Voice not found on Sui");
  return voice;
}

export async function listVoices(owner?: string): Promise<Voice[]> {
  const voices: Voice[] = [];
  let after: string | null = null;
  for (let page = 0; page < 10; page++) {
    const data: { objects: { nodes: ObjectNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } =
      await graphql(
        `query ($filter: ObjectFilter!, $after: String) {
           objects(filter: $filter, first: 50, after: $after) {
             nodes { ${OBJECT_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
        { filter: owner ? { type: VOICE_TYPE, owner } : { type: VOICE_TYPE }, after },
      );
    for (const node of data.objects.nodes) {
      const voice = toVoice(node);
      if (voice) voices.push(voice);
    }
    if (!data.objects.pageInfo.hasNextPage) break;
    after = data.objects.pageInfo.endCursor;
  }
  return voices;
}

export interface ChainTx {
  sender: string;
  timestamp: number;
  received: (address: string) => bigint;
  calls: string[]; // "package::module::function"
}

export async function getTransaction(digest: string): Promise<ChainTx> {
  const data = await graphql<{
    transaction: null | {
      sender: { address: string } | null;
      effects: {
        status: string;
        timestamp: string;
        balanceChanges: { nodes: { owner: { address: string } | null; amount: string; coinType: { repr: string } }[] };
      } | null;
      kind: { commands?: { nodes: { function?: { name: string; module: { name: string; package: { address: string } } } }[] } } | null;
    };
  }>(
    `query ($digest: String!) { transaction(digest: $digest) {
       sender { address }
       effects { status timestamp balanceChanges { nodes { owner { address } amount coinType { repr } } } }
       kind { ... on ProgrammableTransaction { commands { nodes {
         ... on MoveCallCommand { function { name module { name package { address } } } } } } } } } }`,
    { digest },
  );
  const tx = data.transaction;
  if (!tx?.effects || !tx.sender) {
    throw new HttpError(425, "Transaction is not indexed yet. Retry in a few seconds.");
  }
  if (tx.effects.status !== "SUCCESS") throw new HttpError(402, "Transaction did not succeed");
  const changes = tx.effects.balanceChanges.nodes;
  return {
    sender: tx.sender.address,
    timestamp: Date.parse(tx.effects.timestamp),
    received: (address) =>
      changes
        .filter((c) => c.owner?.address === normalizeSuiAddress(address) && SUI_COIN.test(c.coinType.repr))
        .reduce((sum, c) => sum + BigInt(c.amount), 0n),
    calls: (tx.kind?.commands?.nodes ?? []).flatMap((c) =>
      c.function ? [`${c.function.module.package.address}::${c.function.module.name}::${c.function.name}`] : [],
    ),
  };
}
