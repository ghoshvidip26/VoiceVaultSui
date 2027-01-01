// One local server standing in for Sui (GraphQL + gRPC-web), Walrus and ElevenLabs, so the
// real application code runs unchanged in tests.
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { WebSocketServer } from "ws";
import { bcs } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import { fromBase64, normalizeSuiAddress, toBase58, toBase64 } from "@mysten/sui/utils";
import { GetFunctionRequest, GetFunctionResponse } from "../node_modules/@mysten/sui/dist/grpc/proto/sui/rpc/v2/move_package_service.mjs";
import { GetBalanceResponse } from "../node_modules/@mysten/sui/dist/grpc/proto/sui/rpc/v2/state_service.mjs";
import { GetTransactionRequest, GetTransactionResponse } from "../node_modules/@mysten/sui/dist/grpc/proto/sui/rpc/v2/ledger_service.mjs";
import { PACKAGE_ID, PLATFORM_ADDRESS, splitPayment } from "../src/lib/config";

const SUI = "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI";
const randomId = () => "0x" + randomBytes(32).toString("hex");
export const randomDigest = () => toBase58(randomBytes(32));

interface FakeTx {
  sender: string;
  status: "SUCCESS" | "FAILURE";
  timestamp: string;
  changes: { address: string; amount: bigint }[];
  calls: { module: string; function: string }[];
}

export interface Fakes {
  url: string;
  voices: Map<string, Record<string, string>>;
  txs: Map<string, FakeTx>;
  elevenVoices: Set<string>;
  agents: Map<string, any>;
  log: string[];
  failSpeech: boolean;
  addVoice(owner: string, modelUri: string, name?: string, priceMist?: bigint): string;
  addPayment(sender: string, creator: string, totalMist: bigint, options?: Partial<FakeTx>): string;
  addTransfer(sender: string, recipient: string, amountMist: bigint, options?: Partial<FakeTx>): string;
  /** Applies the JSON form of a dApp Kit transaction, as a wallet and chain would. */
  apply(sender: string, transactionJson: string): string;
  reset(): void;
  close(): Promise<void>;
}

export async function startFakes(port = 0): Promise<Fakes> {
  const blobs = new Map<string, Buffer>();
  const pay = (sender: string, creator: string, total: bigint) => {
    const parts = splitPayment(total);
    return [
      { address: sender, amount: -total - 1_000_000n },
      { address: creator, amount: parts.creator + parts.royalty },
      { address: PLATFORM_ADDRESS, amount: parts.platformFee },
    ];
  };
  const record = (tx: FakeTx) => {
    const digest = randomDigest();
    fakes.txs.set(digest, tx);
    return digest;
  };
  const base = (sender: string): FakeTx => ({ sender, status: "SUCCESS", timestamp: new Date().toISOString(), changes: [], calls: [] });

  const fakes: Fakes = {
    url: "",
    voices: new Map(),
    txs: new Map(),
    elevenVoices: new Set(),
    agents: new Map(),
    log: [],
    failSpeech: false,
    addVoice(owner, modelUri, name = "Test voice", priceMist = 100_000_000n) {
      const id = randomId();
      fakes.voices.set(id, { id, owner, name, model_uri: modelUri, rights: "commercial", price_per_use: String(priceMist), created_at: "0" });
      return id;
    },
    addPayment(sender, creator, total, options) {
      return record({ ...base(sender), changes: pay(sender, creator, total), calls: [{ module: "payment", function: "pay_with_royalty_split" }], ...options });
    },
    addTransfer(sender, recipient, amount, options) {
      return record({ ...base(sender), changes: [{ address: sender, amount: -amount }, { address: recipient, amount }], ...options });
    },
    apply(sender, json) {
      const data = JSON.parse(json);
      const pure = (arg: any) => fromBase64(data.inputs[arg.Input].Pure.bytes);
      const text = (arg: any) => bcs.string().parse(pure(arg));
      const address = (arg: any) => normalizeSuiAddress(bcs.Address.parse(pure(arg)));
      const intent = data.commands.find((c: any) => c.$Intent?.name === "CoinWithBalance");
      const move = data.commands.find((c: any) => c.MoveCall)?.MoveCall;
      if (!move) {
        const transfer = data.commands.find((c: any) => c.TransferObjects).TransferObjects;
        return fakes.addTransfer(sender, address(transfer.address), BigInt(intent.$Intent.data.balance));
      }
      if (normalizeSuiAddress(move.package) !== normalizeSuiAddress(PACKAGE_ID)) throw new Error("Unexpected package");
      const args = move.arguments;
      const tx = { ...base(sender), calls: [{ module: move.module, function: move.function }] };
      if (move.function === "register_voice") {
        fakes.addVoice(sender, text(args[1]), text(args[0]), BigInt(bcs.u64().parse(pure(args[3]))));
      } else if (move.function === "delete_voice") {
        fakes.voices.delete(normalizeSuiAddress(data.inputs[args[0].Input].UnresolvedObject.objectId));
      } else if (move.function === "pay_with_royalty_split") {
        if (address(args[2]) !== normalizeSuiAddress(PLATFORM_ADDRESS)) throw new Error("Wrong platform address");
        tx.changes = pay(sender, address(args[1]), BigInt(intent.$Intent.data.balance));
      }
      return record(tx);
    },
    reset() {
      blobs.clear();
      fakes.voices.clear();
      fakes.txs.clear();
      fakes.elevenVoices.clear();
      fakes.agents.clear();
      fakes.log.length = 0;
      fakes.failSpeech = false;
    },
    close: () =>
      new Promise((resolve) => {
        sockets.close();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };

  const voiceNode = (v: Record<string, string>) => ({
    address: v.id,
    owner: { address: { address: v.owner } },
    asMoveObject: { contents: { type: { repr: `${normalizeSuiAddress(PACKAGE_ID)}::voice_identity::VoiceIdentity` }, json: v } },
  });

  function graphql({ query, variables }: { query: string; variables: any }) {
    if (query.includes("objects(filter")) {
      const nodes = [...fakes.voices.values()].filter((v) => !variables.filter.owner || v.owner === variables.filter.owner);
      return { objects: { nodes: nodes.map(voiceNode), pageInfo: { hasNextPage: false, endCursor: null } } };
    }
    if (query.includes("object(address")) {
      const voice = fakes.voices.get(normalizeSuiAddress(variables.id));
      return { object: voice ? voiceNode(voice) : null };
    }
    const tx = fakes.txs.get(variables.digest);
    return {
      transaction: tx && {
        sender: { address: tx.sender },
        effects: {
          status: tx.status,
          timestamp: tx.timestamp,
          balanceChanges: {
            nodes: tx.changes.map((c) => ({ owner: { address: normalizeSuiAddress(c.address) }, amount: String(c.amount), coinType: { repr: SUI } })),
          },
        },
        kind: {
          commands: {
            nodes: tx.calls.map((c) => ({ function: { name: c.function, module: { name: c.module, package: { address: normalizeSuiAddress(PACKAGE_ID) } } } })),
          },
        },
      },
    };
  }

  function grpc(path: string, body: Buffer): Uint8Array | null {
    const message = body.subarray(5);
    if (path.endsWith("/GetFunction")) {
      const { name } = GetFunctionRequest.fromBinary(message);
      // Parameter counts of the package deployed on testnet, TxContext included.
      const count = { register_voice: 5, delete_voice: 2, pay_with_royalty_split: 5 }[name!] ?? 0;
      return GetFunctionResponse.toBinary({
        function: { name, typeParameters: [], returns: [], parameters: Array.from({ length: count }, () => ({ body: { type: 1, typeParameterInstantiation: [] } })) },
      } as any);
    }
    if (path.endsWith("/GetBalance")) {
      return GetBalanceResponse.toBinary({ balance: { coinType: SUI, balance: 5_000_000_000n } } as any);
    }
    if (path.endsWith("/GetTransaction")) {
      const { digest } = GetTransactionRequest.fromBinary(message);
      const tx = fakes.txs.get(digest!);
      if (!tx) return null;
      return GetTransactionResponse.toBinary(GetTransactionResponse.create({
        transaction: { digest, transaction: { sender: tx.sender }, effects: { status: { success: true } } },
      }));
    }
    return null;
  }

  const send = (res: ServerResponse, status: number, body: unknown, type = "application/json") => {
    res.writeHead(status, { "content-type": type });
    res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "*");
    res.setHeader("access-control-allow-methods", "*");
    res.setHeader("access-control-expose-headers", "*");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    const url = new URL(req.url!, "http://fake");
    const path = url.pathname;
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    fakes.log.push(`${req.method} ${path}`);

    if (path === "/graphql") return send(res, 200, { data: graphql(JSON.parse(body.toString())) });
    if (path.startsWith("/sui.rpc.")) {
      const result = grpc(path, body);
      const frame = (flag: number, data: Uint8Array) => {
        const header = Buffer.alloc(5);
        header[0] = flag;
        header.writeUInt32BE(data.length, 1);
        return Buffer.concat([header, data]);
      };
      const trailer = frame(0x80, Buffer.from(`grpc-status:${result ? 0 : 12}\r\n`));
      return send(res, 200, result ? Buffer.concat([frame(0, result), trailer]) : trailer, "application/grpc-web+proto");
    }

    // Walrus
    if (req.method === "PUT" && path === "/v1/blobs") {
      const blobId = createHash("sha256").update(body).digest("base64url");
      blobs.set(blobId, body);
      return send(res, 200, { newlyCreated: { blobObject: { blobId } } });
    }
    if (path.startsWith("/v1/blobs/")) {
      const blob = blobs.get(decodeURIComponent(path.slice("/v1/blobs/".length)));
      return blob ? send(res, 200, blob, "application/octet-stream") : send(res, 404, {});
    }

    // ElevenLabs
    if (req.headers["xi-api-key"] !== "test-key") return send(res, 401, { detail: "bad key" });
    if (req.method === "POST" && path === "/v1/voices/add") {
      if (!body.includes("RIFF")) return send(res, 422, { detail: "no audio" });
      const id = "el_voice_" + randomBytes(4).toString("hex");
      fakes.elevenVoices.add(id);
      return send(res, 200, { voice_id: id });
    }
    if (req.method === "DELETE" && path.startsWith("/v1/voices/")) {
      fakes.elevenVoices.delete(path.split("/").pop()!);
      return send(res, 200, { status: "ok" });
    }
    if (path.startsWith("/v1/text-to-speech/")) {
      if (fakes.failSpeech) return send(res, 500, { detail: "boom" });
      if (!fakes.elevenVoices.has(path.split("/").pop()!)) return send(res, 404, { detail: "no voice" });
      return send(res, 200, Buffer.from("ID3" + JSON.parse(body.toString()).text), "audio/mpeg");
    }
    if (path === "/v1/convai/agents/create") {
      const id = "el_agent_" + randomBytes(4).toString("hex");
      fakes.agents.set(id, JSON.parse(body.toString()));
      return send(res, 200, { agent_id: id });
    }
    if (req.method === "DELETE" && path.startsWith("/v1/convai/agents/")) {
      fakes.agents.delete(path.split("/").pop()!);
      return send(res, 200, {});
    }
    if (path === "/v1/convai/conversation/get-signed-url") {
      return send(res, 200, { signed_url: `${fakes.url.replace("http", "ws")}/call?agent_id=${url.searchParams.get("agent_id")}` });
    }
    send(res, 404, { detail: "not found" });
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error("fake server error", req.url, error);
      send(res, 500, { detail: String(error) });
    });
  });
  const sockets = new WebSocketServer({ server, handleProtocols: (protocols) => [...protocols][0] });
  sockets.on("connection", (socket) => {
    fakes.log.push("WS connected");
    socket.send(JSON.stringify({
      type: "conversation_initiation_metadata",
      conversation_initiation_metadata_event: { conversation_id: "conv_test", agent_output_audio_format: "pcm_16000", user_input_audio_format: "pcm_16000" },
    }));
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  fakes.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return fakes;
}

/** Bytes a wallet would return after executing; dApp Kit only needs them to parse. */
export async function walletResult(digest: string, sender: string) {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.setGasPrice(1000);
  tx.setGasBudget(10_000_000);
  tx.setGasPayment([{ objectId: randomId(), version: "1", digest: randomDigest() }]);
  const effects = bcs.TransactionEffects.serialize({
    V2: {
      status: { Success: true },
      executedEpoch: "0",
      gasUsed: { computationCost: "0", storageCost: "0", storageRebate: "0", nonRefundableStorageFee: "0" },
      transactionDigest: digest,
      gasObjectIndex: null,
      eventsDigest: null,
      dependencies: [],
      lamportVersion: "1",
      changedObjects: [],
      unchangedConsensusObjects: [],
      auxDataDigest: null,
    },
  }).toBytes();
  return { digest, bytes: toBase64(await tx.build()), effects: toBase64(effects), signature: toBase64(new Uint8Array(97)) };
}
