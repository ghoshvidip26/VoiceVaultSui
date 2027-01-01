// A wallet-standard wallet injected into the page. Keys stay in Node; signatures are real.
import type { BrowserContext, Page } from "@playwright/test";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { fromBase64 } from "@mysten/sui/utils";
import { walletResult, type Fakes } from "../fakes";

export async function walletPage(context: BrowserContext, fakes: Fakes) {
  const keypair = new Ed25519Keypair();
  const address = keypair.toSuiAddress();
  // dApp Kit asks Slush's servers about their web wallet on every load; keep the run off the network.
  await context.route("https://api.slush.app/**", (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: { id: "com.mystenlabs.suiwallet.web", walletName: "Slush", description: "", icon: "data:image/svg+xml;base64,", enabled: false },
    }),
  );
  const page = await context.newPage();
  const signed: string[] = [];

  await page.exposeFunction("__signMessage", async (message: string) => {
    signed.push("message");
    return keypair.signPersonalMessage(fromBase64(message));
  });
  await page.exposeFunction("__execute", async (json: string) => {
    signed.push("transaction");
    return walletResult(fakes.apply(address, json), address);
  });

  await page.addInitScript(
    ({ address, publicKey }) => {
      const w = window as any;
      const account = {
        address,
        publicKey: new Uint8Array(publicKey),
        chains: ["sui:testnet"],
        features: ["sui:signPersonalMessage", "sui:signTransaction", "sui:signAndExecuteTransaction"],
      };
      const wallet = {
        version: "1.0.0",
        name: "E2E Wallet",
        icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=",
        chains: ["sui:testnet"],
        accounts: [account],
        features: {
          "standard:connect": { version: "1.0.0", connect: async () => ({ accounts: [account], supportedIntents: ["CoinWithBalance"] }) },
          "standard:events": { version: "1.0.0", on: () => () => {} },
          "standard:disconnect": { version: "1.0.0", disconnect: async () => {} },
          "sui:signPersonalMessage": {
            version: "1.1.0",
            signPersonalMessage: async ({ message }: { message: Uint8Array }) => {
              const bytes = btoa(String.fromCharCode(...message));
              return w.__signMessage(bytes);
            },
          },
          "sui:signTransaction": { version: "2.0.0", signTransaction: async () => { throw new Error("unused"); } },
          "sui:signAndExecuteTransaction": {
            version: "2.0.0",
            signAndExecuteTransaction: async ({ transaction }: any) => w.__execute(await transaction.toJSON()),
          },
        },
      };
      const register = (api: any) => api.register(wallet);
      window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
      window.addEventListener("wallet-standard:app-ready", (event: any) => register(event.detail));
    },
    { address, publicKey: [...keypair.getPublicKey().toSuiBytes()] },
  );

  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(`${message.text()} ${message.location().url}`));
  return { page, address, errors, signed };
}

export async function connect(page: Page) {
  await page.getByRole("button", { name: /connect wallet/i }).first().click();
  await page.getByRole("button", { name: /E2E Wallet/ }).click();
  await page.getByText("Wallet Connection Required").waitFor({ state: "hidden" });
}
