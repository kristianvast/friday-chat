import { msg, T, useGT, useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { fridayApi, type FridayCustomServer } from "../../../lib/fridayApi";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { errorMessage } from "./fridayShared";

export type CustomApiType = FridayCustomServer["api"];

export const CUSTOM_API_LABELS = {
  "openai-compatible": msg("OpenAI-compatible"),
  "anthropic-compatible": msg("Anthropic-compatible"),
  ollama: msg("Ollama"),
} as const satisfies Readonly<Record<CustomApiType, ReturnType<typeof msg>>>;

export function AddCustomServerForm({ onSaved }: { readonly onSaved: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [api, setApi] = useState<CustomApiType>("openai-compatible");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!id.trim() || !baseUrl.trim()) {
      toastManager.add({
        type: "warning",
        title: gt("Server ID and Base URL are required."),
      });
      return;
    }
    setSaving(true);
    try {
      await fridayApi.upsertCustomServer({
        id: id.trim(),
        ...(name.trim() ? { name: name.trim() } : {}),
        baseUrl: baseUrl.trim(),
        api,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setId("");
      setName("");
      setBaseUrl("");
      setApiKey("");
      toastManager.add({ type: "success", title: gt("Custom server saved.") });
      onSaved();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not save custom server"),
        description: errorMessage(error, gt("Check the server ID and URL.")),
      });
    }
    setSaving(false);
  };

  return (
    <div className="space-y-3 px-3 py-3 sm:px-4">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Input
          size="compact"
          font="mono"
          value={id}
          placeholder={gt("Server ID (e.g. local-mlx)")}
          onChange={(event) => setId(event.target.value)}
          aria-label={gt("Custom server ID")}
        />
        <Input
          size="compact"
          value={name}
          placeholder={gt("Display name (optional)")}
          onChange={(event) => setName(event.target.value)}
          aria-label={gt("Custom server name")}
        />
        <Input
          size="compact"
          font="mono"
          value={baseUrl}
          placeholder={gt("Base URL (https://... or http://127.0.0.1:11434)")}
          onChange={(event) => setBaseUrl(event.target.value)}
          aria-label={gt("Custom server base URL")}
        />
        <Select
          value={api}
          onValueChange={(value) => {
            if (value) setApi(value as CustomApiType);
          }}
        >
          <SelectTrigger size="compact" aria-label={gt("Custom server API type")}>
            <SelectValue>{m(CUSTOM_API_LABELS[api])}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="openai-compatible">
              <T>OpenAI-compatible</T>
            </SelectItem>
            <SelectItem value="anthropic-compatible">
              <T>Anthropic-compatible</T>
            </SelectItem>
            <SelectItem value="ollama">
              <T>Ollama</T>
            </SelectItem>
          </SelectPopup>
        </Select>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          size="compact"
          font="mono"
          type="password"
          value={apiKey}
          placeholder={gt("Optional API key")}
          onChange={(event) => setApiKey(event.target.value)}
          className="sm:flex-1"
          aria-label={gt("Custom server API key")}
        />
        <Button size="compact" disabled={saving} onClick={() => void submit()}>
          {saving ? <Spinner size="xs" /> : <PlusIcon className="size-3.5" aria-hidden />}
          <T>Save server</T>
        </Button>
      </div>
    </div>
  );
}
