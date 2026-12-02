import { T, useGT } from "gt-react";
import { StarIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { SettingsRow } from "../settingsLayout";

export function FavoriteModelsRow({
  favorites,
  modelOptions,
  onToggle,
}: {
  readonly favorites: readonly string[];
  readonly modelOptions: readonly string[];
  readonly onToggle: (modelId: string) => void;
}) {
  const gt = useGT();
  const [filter, setFilter] = useState("");

  const q = filter.trim().toLowerCase();
  const base = Array.from(new Set([...favorites, ...modelOptions]));
  const visible = (q ? base.filter((m) => m.toLowerCase().includes(q)) : base).slice(0, 32);

  return (
    <SettingsRow
      title={
        <span className="flex items-center gap-2">
          <span>
            <T>Favorite models</T>
          </span>
          <Badge variant="secondary" size="sm">
            {favorites.length}
          </Badge>
        </span>
      }
      description={gt("Pin models for quick selection across chats.")}
    >
      <div className="mt-2 mb-2 space-y-2">
        <Input
          size="compact"
          value={filter}
          placeholder={gt("Filter models...")}
          onChange={(event) => setFilter(event.target.value)}
          aria-label={gt("Filter favorite models")}
        />
        <div className="flex flex-wrap gap-1.5">
          {visible.map((modelId) => {
            const active = favorites.includes(modelId);
            return (
              <Button
                key={modelId}
                size="xs"
                variant={active ? "secondary" : "outline"}
                onClick={() => onToggle(modelId)}
              >
                <StarIcon className={active ? "size-3 fill-current" : "size-3"} aria-hidden />
                <span className="max-w-52 truncate font-mono text-2xs">{modelId}</span>
              </Button>
            );
          })}
        </div>
      </div>
    </SettingsRow>
  );
}
