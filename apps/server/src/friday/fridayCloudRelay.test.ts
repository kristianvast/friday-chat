// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { it } from "@effect/vitest";
import {
  encryptedChannel,
  parseFridayCloudPairingUri,
  type RelaySocketLike,
  type TunnelFrame,
} from "@t3tools/shared/fridayRelay";
import * as Effect from "effect/Effect";
import { afterEach, expect } from "vite-plus/test";

import { createFridayCloudAccount } from "./fridayCloudAccount.ts";
import { createFridayCloudRelayRuntime } from "./fridayCloudRelay.ts";

const tempDirs: Array<string> = [];
function makeTempDir() {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "friday-relay-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

function createSocketPair(): [RelaySocketLike, RelaySocketLike, Array<Uint8Array | string>] {
  const observed: Array<Uint8Array | string> = [];
  const makeSide = (other: () => RelaySocketLike): RelaySocketLike => {
    const side: RelaySocketLike = {
      binaryType: "arraybuffer",
      bufferedAmount: 0,
      onmessage: null,
      onerror: null,
      onclose: null,
      send(data) {
        if (typeof data === "string") {
          observed.push(data);
          queueMicrotask(() => other().onmessage?.({ data }));
          return;
        }
        const bytes =
          data instanceof ArrayBuffer
            ? new Uint8Array(data).slice()
            : new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
        observed.push(bytes);
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        queueMicrotask(() => other().onmessage?.({ data: ab }));
      },
      close() {
        queueMicrotask(() => {
          side.onclose?.({});
          other().onclose?.({});
        });
      },
    };
    return side;
  };
  let b!: RelaySocketLike;
  const a = makeSide(() => b);
  b = makeSide(() => a);
  return [a, b, observed];
}

it("reads Friday account.json, refreshes id token via securetoken, and persists rotated refresh token", async () => {
  const dir = makeTempDir();
  const accountFile = NodePath.join(dir, "account.json");
  NodeFS.writeFileSync(
    accountFile,
    JSON.stringify({ refreshToken: "rt-1", email: "user@example.com" }),
    { mode: 0o600 },
  );

  let calls = 0;
  const account = createFridayCloudAccount({
    accountFilePath: accountFile,
    env: {},
    fetchFn: (async () => {
      calls += 1;
      return new Response(
        JSON.stringify({ id_token: "id-tok-1", refresh_token: "rt-2", expires_in: "3600" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch,
  });

  expect(account.readInfo().signedIn).toBe(true);
  expect(account.readInfo().email).toBe("user@example.com");
  expect(await account.getIdToken()).toBe("id-tok-1");
  expect(await account.getIdToken()).toBe("id-tok-1");
  expect(calls).toBe(1);

  const updated = JSON.parse(NodeFS.readFileSync(accountFile, "utf8")) as { refreshToken: string };
  expect(updated.refreshToken).toBe("rt-2");
});

it.live(
  "toggles relay access, rotates keys, issues pairing URIs, and bridges encrypted HTTP with preserved virtual host",
  () =>
    Effect.gen(function* () {
      const dir = makeTempDir();
      const received: Array<{
        host?: string | undefined;
        proto?: string | undefined;
        url?: string | undefined;
      }> = [];
      const localServer = NodeHttp.createServer((req, res) => {
        received.push({
          host: req.headers.host,
          proto: String(req.headers["x-forwarded-proto"] ?? ""),
          url: req.url,
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, secretEcho: "sensitive-project-name" }));
      });
      yield* Effect.promise(
        () => new Promise<void>((resolve) => localServer.listen(0, "127.0.0.1", resolve)),
      );
      const localPort = (localServer.address() as { port: number }).port;

      const firstStandby = Promise.withResolvers<{
        mac: RelaySocketLike;
        phone: RelaySocketLike;
        observed: Array<Uint8Array | string>;
      }>();
      let opened = false;
      const runtime = createFridayCloudRelayRuntime({
        stateDir: dir,
        env: {
          FRIDAY_CLOUD_ID_TOKEN: "test-id-token",
          FRIDAY_GATEWAY_URL: "http://127.0.0.1:8080",
        },
        openSocket: () => {
          const [mac, phone, observed] = createSocketPair();
          if (!opened) {
            opened = true;
            firstStandby.resolve({ mac, phone, observed });
          }
          return mac;
        },
        issuePairingCode: () =>
          Effect.succeed({ credential: "PAIR-999", expiresAt: "2026-12-05T00:00:00.000Z" }),
      });

      yield* Effect.ensuring(
        Effect.gen(function* () {
          runtime.attachLocalServer({ host: "127.0.0.1", port: localPort });
          expect(runtime.getStatus().enabled).toBe(false);

          const enabled = runtime.setEnabled(true);
          expect(enabled.enabled).toBe(true);
          expect(enabled.mac).toMatch(/^[a-f0-9]{32}$/);

          const pairing = yield* runtime.createPairing();
          const parsed = parseFridayCloudPairingUri(pairing.pairingUri);
          expect(parsed).not.toBeNull();
          expect(parsed!.code).toBe("PAIR-999");

          const { mac, phone, observed } = yield* Effect.promise(() => firstStandby.promise);
          const firstReply = Promise.withResolvers<TunnelFrame>();
          const ch = encryptedChannel(
            phone,
            { mac: parsed!.mac, secret: parsed!.secret },
            {
              role: "phone",
              privateKey: crypto.getRandomValues(new Uint8Array(32)),
              ready: () => {
                ch.send({
                  t: "http_req",
                  id: 1,
                  method: "GET",
                  path: "/.well-known/t3/environment",
                  headers: {},
                });
              },
              message: (frame) => firstReply.resolve(frame),
              closed: () => {},
            },
          );

          mac.onmessage?.({ data: "paired" });
          phone.onmessage?.({ data: "paired" });

          const reply = yield* Effect.promise(() => firstReply.promise);
          expect(reply.header).toMatchObject({ t: "http_res", id: 1, status: 200 });
          expect(new TextDecoder().decode(reply.body)).toContain("sensitive-project-name");
          expect(received[0]).toEqual({
            host: `${parsed!.mac}.friday.invalid`,
            proto: "https",
            url: "/.well-known/t3/environment",
          });

          const wireText = observed
            .map((item) => (typeof item === "string" ? item : new TextDecoder().decode(item)))
            .join("\n");
          expect(wireText).not.toContain("sensitive-project-name");
          expect(wireText).not.toContain(".well-known");

          const rotated = runtime.rotateKey();
          expect(rotated.mac).not.toBe(enabled.mac);
          expect(runtime.setEnabled(false).state).toBe("off");
        }),
        Effect.sync(() => {
          runtime.dispose();
          localServer.close();
        }),
      );
    }),
);
