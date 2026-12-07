import { FRIDAY_RELAY_PAIR_PATH, relayOrigin } from "@t3tools/shared/fridayRelay";
import { expect, it } from "vite-plus/test";

import { linkMacThroughFridayCloud, type MacLinkDeps } from "./fridayCloudAutoConnect";
import { createMemoryFridayRelayPairingStore } from "./fridayRelayTransport";

const mac = "ab".repeat(16);
const secret = "cd".repeat(32);

function setup(options: {
  readonly link?: Response;
  readonly code?: Response;
  readonly saved?: ReadonlyArray<string>;
  readonly gatewayURL?: string;
}) {
  const pairings = createMemoryFridayRelayPairingStore();
  const contextCalls: Array<{ readonly url: string; readonly authorization: string | null }> = [];
  const relayCalls: Array<{ readonly url: string; readonly method: string | undefined }> = [];
  const paired: Array<string> = [];
  const deps: MacLinkDeps = {
    contextURL: "https://context.example/",
    gatewayURL: options.gatewayURL ?? "https://gateway.friday.vastveit.dev",
    getIdToken: async () => "id-token",
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      contextCalls.push({
        url: String(input),
        authorization: new Headers(init?.headers).get("authorization"),
      });
      return options.link ?? Response.json({ mac, secret });
    }) as typeof globalThis.fetch,
    relayFetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      relayCalls.push({ url: String(input), method: init?.method });
      return options.code ?? Response.json({ credential: "PAIR-123", expiresAt: "soon" });
    }) as typeof globalThis.fetch,
    pairings,
    savedOrigins: () => options.saved ?? [],
    pair: async (pairingUrl) => {
      paired.push(pairingUrl);
      return { ok: true };
    },
  };
  return { deps, pairings, contextCalls, relayCalls, paired };
}

it("links the Mac from the vault's link key and a code issued over the relay, with no QR", async () => {
  const { deps, pairings, contextCalls, relayCalls, paired } = setup({});

  expect(await linkMacThroughFridayCloud(deps)).toBe("linked");

  expect(contextCalls).toEqual([
    { url: "https://context.example/v1/context/relay", authorization: "Bearer id-token" },
  ]);
  expect(await pairings.get(mac)).toEqual({ mac, secret });
  expect(relayCalls).toEqual([
    { url: `${relayOrigin(mac)}${FRIDAY_RELAY_PAIR_PATH}`, method: "POST" },
  ]);
  expect(paired).toEqual([`${relayOrigin(mac)}/#token=PAIR-123`]);
});

it("keeps an already saved Mac and only refreshes its link key", async () => {
  const { deps, pairings, relayCalls, paired } = setup({ saved: [relayOrigin(mac)] });
  await pairings.put({ mac, secret: "00".repeat(32) });

  expect(await linkMacThroughFridayCloud(deps)).toBe("kept");

  expect((await pairings.get(mac))?.secret).toBe(secret);
  expect(relayCalls).toEqual([]);
  expect(paired).toEqual([]);
});

it("does nothing when the vault holds no link key or a malformed one", async () => {
  const missing = setup({ link: new Response("{}", { status: 404 }) });
  expect(await linkMacThroughFridayCloud(missing.deps)).toBe("none");
  expect(missing.relayCalls).toEqual([]);

  const malformed = setup({ link: Response.json({ mac: "nope", secret }) });
  expect(await linkMacThroughFridayCloud(malformed.deps)).toBe("none");
  expect(await malformed.pairings.get("nope")).toBeNull();
});

it("reports a failure and pairs nothing when the Mac issues no code", async () => {
  const { deps, paired } = setup({ code: new Response("{}", { status: 500 }) });

  expect(await linkMacThroughFridayCloud(deps)).toBe("failed");
  expect(paired).toEqual([]);
});

it("pins a non-default gateway on the stored link", async () => {
  const { deps, pairings } = setup({ gatewayURL: "http://127.0.0.1:8911" });

  await linkMacThroughFridayCloud(deps);

  expect(await pairings.get(mac)).toEqual({ mac, secret, gateway: "http://127.0.0.1:8911" });
});
