import { expect, test, type Page } from "@playwright/test";
import { encodeWav } from "../../src/lib/audio";
import { startFakes, type Fakes } from "../fakes";
import { connect, walletPage } from "./wallet";

let fakes: Fakes;
test.beforeAll(async () => {
  fakes = await startFakes(4599);
});
test.afterAll(() => fakes.close());

const sample = async () => ({
  name: "me.wav",
  mimeType: "audio/wav",
  buffer: Buffer.from(await encodeWav(Float32Array.from({ length: 44_100 * 2 }, (_, i) => Math.sin(i / 20) / 2), 44_100).arrayBuffer()),
});

const card = (page: Page, title: string) =>
  page.locator("div.rounded-lg.border").filter({ has: page.getByRole("heading", { name: title }) }).first();

test("public pages render without errors and protected pages ask for a wallet", async ({ context }) => {
  const { page, errors } = await walletPage(context, fakes);
  for (const path of ["/", "/docs"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
  }
  for (const path of ["/marketplace", "/dashboard", "/upload", "/deploy"]) {
    await page.goto(path);
    await expect(page.getByText("Wallet Connection Required")).toBeVisible();
  }
  const missing = await page.goto("/nope");
  expect(missing?.status()).toBe(404);
  expect(errors.filter((e) => !e.includes("/nope"))).toEqual([]);
});

test("creator publishes a voice and deploys an agent; buyer tries it, buys it and uses it", async ({ browser }) => {
  test.setTimeout(180_000);
  const creator = await walletPage(await browser.newContext({ permissions: ["microphone"] }), fakes);
  const c = creator.page;

  await test.step("upload and register", async () => {
    await c.goto("/upload");
    await connect(c);
    await c.locator("#publish-audio").setInputFiles(await sample());
    await c.getByLabel("Voice Name").first().fill("Alice Voice");
    await c.getByRole("button", { name: "Upload to Walrus" }).click();
    await expect(c.getByText(/Walrus URI: walrus:\/\//)).toBeVisible();
    await c.getByRole("button", { name: "Register Voice on Blockchain" }).click();
    await expect(c.getByText("Voice Already Registered")).toBeVisible();
    expect(fakes.voices.size).toBe(1);
  });

  await test.step("generate speech with own voice", async () => {
    await c.getByRole("button", { name: "Load my voices" }).click();
    await c.getByLabel("Enter Text").fill("hello from the creator");
    await c.getByRole("button", { name: "Generate Speech" }).click();
    await expect(c.getByRole("link", { name: "Download Audio" })).toBeVisible();
    // One signature for the whole session.
    expect(creator.signed.filter((s) => s === "message")).toHaveLength(1);
  });

  await test.step("record a sample and clone it", async () => {
    const quick = card(c, "🎤 Clone Your Voice");
    await quick.getByRole("button", { name: "Start Recording" }).click();
    await c.waitForTimeout(1500);
    await quick.getByRole("button", { name: "Stop Recording" }).click();
    await quick.getByLabel("Text to Speak").fill("recorded clone");
    const voicesBefore = fakes.elevenVoices.size;
    await quick.getByRole("button", { name: "Clone Voice" }).click();
    await expect(quick.getByRole("link", { name: "Download Audio" })).toBeVisible();
    expect(fakes.elevenVoices.size).toBe(voicesBefore);
  });

  await test.step("deploy an agent, call it, pause it", async () => {
    await c.goto("/deploy");
    await c.getByRole("button", { name: "Use This Voice →" }).click();
    await c.getByRole("button", { name: /Support Agent/ }).click();
    await c.getByRole("button", { name: "Review & Deploy →" }).click();
    await c.getByRole("button", { name: "Deploy Agent" }).last().click();
    await expect(c.getByText("Agent Live!")).toBeVisible();
    await c.getByRole("button", { name: "Talk to it" }).click();
    await c.getByRole("button", { name: "Start call" }).click();
    await expect(c.getByRole("status").filter({ hasText: /Listening|Speaking/ })).toBeVisible();
    await c.getByRole("button", { name: "Hang up" }).click();
    await expect(c.getByText("📞 0 calls").or(c.getByText("📞 1 calls"))).toBeVisible();
    await c.getByRole("button", { name: "Pause" }).click();
    await expect(c.getByText("⏸ Paused")).toBeVisible();
    await expect(c.getByRole("button", { name: "Talk", exact: true })).toBeDisabled();
  });

  await test.step("dashboard shows the voice", async () => {
    await c.goto("/dashboard");
    await expect(c.getByRole("heading", { name: "Alice Voice" })).toBeVisible();
    await expect(c.getByText("5.000 SUI").first()).toBeVisible();
  });

  const buyer = await walletPage(await browser.newContext(), fakes);
  const b = buyer.page;

  await test.step("pay per use: two generations per payment", async () => {
    await b.goto("/marketplace");
    await connect(b);
    const listing = b.getByTestId("voice-card");
    await expect(listing).toContainText("Alice Voice");
    const previewStatus = await b.request.get((await listing.locator("audio").getAttribute("src"))!);
    expect(previewStatus.headers()["content-type"]).toBe("audio/wav");
    await listing.getByRole("button", { name: /Try/ }).click();
    const dialog = b.getByRole("dialog");
    const transactions = () => buyer.signed.filter((s) => s === "transaction").length;
    for (const [i, expected] of [1, 1, 2].entries()) {
      await dialog.getByRole("textbox").fill(`try ${i}`);
      const done = b.waitForResponse((r) => r.url().endsWith("/api/tts/generate") && r.status() === 200);
      await dialog.getByRole("button", { name: "Generate" }).click();
      await done;
      expect(transactions()).toBe(expected);
    }
    await b.keyboard.press("Escape");
  });

  await test.step("buy a license and use it", async () => {
    await b.getByRole("button", { name: "Buy Voice" }).click();
    await b.getByRole("button", { name: "Confirm Payment" }).click();
    await expect(b.getByTestId("voice-card").getByText("Purchased")).toBeVisible();
    await b.getByRole("link", { name: "Use in Create Voice" }).click();
    await b.getByLabel("Enter Text").fill("bought voice");
    await b.getByRole("button", { name: "Generate Speech" }).click();
    await expect(b.getByRole("link", { name: "Download Audio" })).toBeVisible();
    expect(await b.evaluate(() => localStorage.getItem("voicevault_pending_payments"))).toBe("[]");
  });

  await test.step("creator deletes the voice", async () => {
    await c.goto("/upload");
    c.on("dialog", (dialog) => dialog.accept());
    await c.getByRole("button", { name: "Delete Voice" }).click();
    await expect(c.getByText("Voice deleted successfully!")).toBeVisible();
    await b.goto("/marketplace");
    await expect(b.getByText("No voices registered on-chain yet.")).toBeVisible();
    expect(fakes.voices.size).toBe(0);
  });

  await test.step("mobile layout has no horizontal scroll", async () => {
    await c.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/", "/upload", "/marketplace", "/deploy", "/dashboard", "/docs"]) {
      await c.goto(path);
      await expect(c.locator("nav")).toBeVisible();
      const overflow = await c.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, path).toBeLessThanOrEqual(1);
    }
  });

  expect(creator.errors).toEqual([]);
  // The 402 that prompts payment is expected and shows up as a failed resource load.
  expect(buyer.errors.filter((e) => !e.includes("402"))).toEqual([]);
});
