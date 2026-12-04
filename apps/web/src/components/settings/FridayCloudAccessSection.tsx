import { useEffect, useState } from "react";
import { T, useGT } from "gt-react";
import { CheckIcon, CopyIcon, QrCodeIcon, RefreshCwIcon } from "lucide-react";

import {
  fridayApi,
  type FridayCloudPairingResult,
  type FridayCloudRelayStatus,
} from "../../lib/fridayApi";
import { Button } from "../ui/button";
import { QRCodeSvg } from "../ui/qr-code";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function FridayCloudAccessSection() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const [status, setStatus] = useState<FridayCloudRelayStatus | null>(null);
  const [pairing, setPairing] = useState<FridayCloudPairingResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads initial relay status from the local Mac server when settings opens
  useEffect(() => {
    let active = true;
    void fridayApi
      .getCloudRelayStatus()
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const description = (() => {
    if (!status) {
      return gt("Connect from your phone over an end-to-end encrypted Friday Cloud relay.");
    }
    if (!status.accountSignedIn) {
      return gt(
        "Sign in to Friday Cloud in the Friday Mac app to connect from outside your local network.",
      );
    }
    const account = status.accountEmail
      ? gt("Signed in as {email}", { email: status.accountEmail })
      : gt("Friday Cloud ready");
    if (!status.enabled) {
      return gt("{account}. Direct LAN/Tailscale pairing stays available either way.", { account });
    }
    if (status.state === "error" && status.error) {
      return `${account} · ${status.error}`;
    }
    if (status.state === "connected") {
      return status.activeSessions > 0
        ? gt(
            "{account} · {count, plural, one {{count} phone session} other {{count} phone sessions}}",
            {
              account,
              count: status.activeSessions,
            },
          )
        : gt("{account} · Connected", { account });
    }
    return gt("{account} · Connecting…", { account });
  })();

  const showError = (title: string, error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: error instanceof Error ? error.message : gt("Request failed."),
      }),
    );
  };

  const handleToggle = async (enabled: boolean) => {
    setBusy(true);
    try {
      const next = await fridayApi.setCloudRelayEnabled(enabled);
      setStatus(next);
      if (!enabled) setPairing(null);
    } catch (error) {
      showError(gt("Could not update Friday Cloud access"), error);
    } finally {
      setBusy(false);
    }
  };

  const handlePair = async () => {
    setBusy(true);
    setCopied(false);
    try {
      const next = await fridayApi.createCloudRelayPairing();
      setPairing(next);
    } catch (error) {
      showError(gt("Could not create Friday Cloud pairing code"), error);
    } finally {
      setBusy(false);
    }
  };

  const handleRotate = async () => {
    setBusy(true);
    setPairing(null);
    try {
      setStatus(await fridayApi.rotateCloudRelayKey());
    } catch (error) {
      showError(gt("Could not reset Friday Cloud pairing key"), error);
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing.pairingUri);
      setCopied(true);
    } catch {}
  };

  return (
    <SettingsSection id="remote-access" title={gt("Remote access")}>
      <SettingsRow
        {...setting("friday-cloud-access")}
        title={gt("Friday Cloud access")}
        description={description}
        control={
          <Switch
            checked={status?.enabled ?? false}
            disabled={busy || status === null}
            onCheckedChange={(checked) => void handleToggle(checked)}
            aria-label={gt("Friday Cloud access")}
          />
        }
      />
      {status?.enabled ? (
        <SettingsRow
          title={gt("Pair a phone via Friday Cloud")}
          description={gt(
            "Scan once from the mobile app under Add environment → Friday Cloud. Keys stay on your Mac and phone.",
          )}
          control={
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void handlePair()}>
                <QrCodeIcon className="size-3.5" />
                {pairing ? gt("New pairing code") : gt("Pair phone")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void handleRotate()}
                title={gt("Generate a new encryption key and disconnect paired phones")}
              >
                <RefreshCwIcon className="size-3.5" />
                <T>Reset key</T>
              </Button>
            </div>
          }
        />
      ) : null}
      {pairing ? (
        <div className="flex flex-col items-center gap-3 px-4 py-4 sm:flex-row sm:items-start">
          <div className="shrink-0 rounded-lg bg-white p-2">
            <QRCodeSvg
              value={pairing.pairingUri}
              size={148}
              level="M"
              marginSize={1}
              title={gt("Friday Cloud pairing QR code")}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <p className="text-xs text-muted-foreground">
              <T>
                In the mobile app, tap Add environment → Friday Cloud, then scan this QR code or
                paste the pairing string below.
              </T>
            </p>
            <code className="block max-w-full overflow-x-auto rounded-md bg-muted px-2.5 py-2 text-2xs break-all">
              {pairing.pairingUri}
            </code>
            <div className="flex items-center gap-2">
              <Button size="xs" variant="outline" onClick={() => void handleCopy()}>
                {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
                {copied ? gt("Copied") : gt("Copy pairing code")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </SettingsSection>
  );
}
