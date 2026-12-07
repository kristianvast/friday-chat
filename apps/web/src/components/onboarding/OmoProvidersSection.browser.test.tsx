import { expect, it } from "vite-plus/test";

import "~/index.css";
import type { FridayAuthProvider } from "../../lib/fridayApi";
import { act, render } from "../../../test/render";
import { OmoProvidersSection, type OmoProvidersState } from "./OmoProvidersSection";

const baseProviders: readonly FridayAuthProvider[] = [
  {
    id: "anthropic-subscription",
    label: "Claude Subscription",
    connected: false,
    authType: "oauth",
    accountLabel: null,
    maskedKey: null,
  },
  {
    id: "openai",
    label: "OpenAI",
    connected: false,
    authType: "api_key",
    accountLabel: null,
    maskedKey: null,
  },
  {
    id: "ollama",
    label: "Ollama",
    connected: true,
    authType: "custom",
    accountLabel: null,
    maskedKey: null,
  },
];

function stateWith(providers: readonly FridayAuthProvider[]): OmoProvidersState {
  return {
    providers,
    loading: false,
    error: null,
    refresh: () => undefined,
  };
}

it("shows Friday Cloud connected on top and excludes it from the API key / custom rows", async () => {
  const providers: readonly FridayAuthProvider[] = [
    ...baseProviders,
    {
      id: "friday-cloud",
      label: "Friday Cloud",
      connected: true,
      authType: "custom",
      accountLabel: null,
      maskedKey: null,
    },
  ];
  await using screen = await render(<OmoProvidersSection state={stateWith(providers)} />, {
    router: false, // OmoProvidersSection uses no router hooks.
  });

  const bodyText = document.body.textContent ?? "";
  expect(bodyText.indexOf("Friday Cloud")).toBeGreaterThanOrEqual(0);
  expect(bodyText.indexOf("Friday Cloud")).toBeLessThan(bodyText.indexOf("Claude Subscription"));
  expect(bodyText).toContain("Connected");
  expect(bodyText).not.toContain("Sign in to Friday to use it.");

  const apiKeysTrigger = screen.getByRole("button", { name: "Use an API key" });
  await act(async () => apiKeysTrigger.click());
  const matches = (document.body.textContent ?? "").match(/Friday Cloud/g) ?? [];
  expect(matches).toHaveLength(1);
});

it("shows the Friday Cloud card with sign-in guidance when friday-cloud is absent", async () => {
  await using _screen = await render(<OmoProvidersSection state={stateWith(baseProviders)} />, {
    router: false, // OmoProvidersSection uses no router hooks.
  });

  const bodyText = document.body.textContent ?? "";
  expect(bodyText.indexOf("Friday Cloud")).toBeGreaterThanOrEqual(0);
  expect(bodyText.indexOf("Friday Cloud")).toBeLessThan(bodyText.indexOf("Claude Subscription"));
  expect(bodyText).toContain("Sign in to Friday to use it.");
  expect(bodyText).not.toContain("Connected");
});
