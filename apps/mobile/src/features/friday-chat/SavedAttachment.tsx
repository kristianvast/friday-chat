import { useAtomValue } from "@effect/atom-react";
import { fromBase64 } from "@exodus/bytes/base64.js";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { Image } from "expo-image";
import { Directory, File, Paths } from "expo-file-system";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, type StyleProp, type ViewStyle } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { getFridayContextClient } from "./fridayChatRuntime";

const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/heic": "heic",
  "image/gif": "gif",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/x-caf": "caf",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "text/plain": "txt",
};

interface CachedFile {
  readonly uri: string;
  readonly mime: string;
}

interface Inline {
  readonly mime: string;
  readonly data: string;
}

const loading = new Map<string, Promise<CachedFile>>();

function mimeOf(name: string): string {
  const ext = name.split(".").at(-1) ?? "";
  return Object.entries(EXTENSIONS).find(([, e]) => e === ext)?.[0] ?? "application/octet-stream";
}

/** Saved originals are content-addressed, so one cached copy per id never goes stale. */
function cachedFile(id: string, inline?: Inline): Promise<CachedFile> {
  let pending = loading.get(id);
  if (!pending) {
    pending = (async () => {
      const key = id.replace(/^file:/, "");
      const dir = new Directory(Paths.cache, "friday-saved");
      dir.create({ idempotent: true, intermediates: true });
      const hit = dir
        .list()
        .find((entry) => entry instanceof File && entry.name.startsWith(`${key}.`));
      if (hit) return { uri: hit.uri, mime: mimeOf(hit.name) };
      const { mime, bytes } = inline
        ? { mime: inline.mime, bytes: fromBase64(inline.data) }
        : await getFridayContextClient().file(id);
      const file = new File(dir, `${key}.${EXTENSIONS[mime] ?? "bin"}`);
      file.write(bytes);
      return { uri: file.uri, mime };
    })();
    loading.set(id, pending);
    pending.catch(() => loading.delete(id));
  }
  return pending;
}

const savedFileAtom = Atom.family((id: string) =>
  Atom.make(Effect.tryPromise({ try: () => cachedFile(id), catch: (error) => error })),
);

function previewOf(file: CachedFile, name: string): FilePreviewSource {
  const kind = file.mime.startsWith("image/")
    ? "image"
    : file.mime === "application/pdf"
      ? "pdf"
      : "document";
  return { kind, uri: file.uri, name, mimeType: file.mime };
}

interface SavedAttachmentProps {
  readonly id: string;
  readonly name: string;
  readonly mime?: string;
  readonly data?: string;
  readonly thumbnail: number;
  readonly chipStyle?: StyleProp<ViewStyle>;
  readonly tint?: string;
  readonly labelColor?: string;
}

export function SavedAttachment(props: SavedAttachmentProps) {
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const [failed, setFailed] = useState(false);
  const inline = props.mime && props.data ? { mime: props.mime, data: props.data } : undefined;
  const open = () => {
    cachedFile(props.id, inline).then(
      (file) => setPreview(previewOf(file, props.name)),
      () => setFailed(true),
    );
  };

  let body;
  if (inline?.mime.startsWith("image/")) {
    body = (
      <Thumbnail
        uri={`data:${inline.mime};base64,${inline.data}`}
        size={props.thumbnail}
        label={props.name}
        onPress={open}
      />
    );
  } else if (props.mime) {
    body = <Chip {...props} failed={failed} onPress={open} />;
  } else {
    body = <LoadedAttachment {...props} failed={failed} onPress={open} />;
  }

  return (
    <>
      {body}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </>
  );
}

function LoadedAttachment(
  props: SavedAttachmentProps & { readonly failed: boolean; readonly onPress: () => void },
) {
  const result = useAtomValue(savedFileAtom(props.id));
  const file = AsyncResult.getOrElse(result, () => null);
  if (file?.mime.startsWith("image/")) {
    return (
      <Thumbnail uri={file.uri} size={props.thumbnail} label={props.name} onPress={props.onPress} />
    );
  }
  return <Chip {...props} failed={props.failed || AsyncResult.isFailure(result)} />;
}

function Thumbnail(props: {
  readonly uri: string;
  readonly size: number;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={props.label}
      onPress={props.onPress}
    >
      <Image
        source={{ uri: props.uri }}
        style={{ width: props.size, height: props.size, borderRadius: 12 }}
      />
    </Pressable>
  );
}

function Chip(
  props: SavedAttachmentProps & { readonly failed: boolean; readonly onPress: () => void },
) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Open {name}", { name: props.name })}
      onPress={props.onPress}
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          alignSelf: "flex-start",
          gap: 6,
          borderRadius: 999,
          paddingHorizontal: 11,
          paddingVertical: 5,
        },
        props.chipStyle,
      ]}
    >
      <SymbolView
        name={props.failed ? "exclamationmark.triangle" : "doc.text"}
        size={11}
        tintColor={props.tint}
      />
      <Text numberOfLines={1} style={{ maxWidth: 200, fontSize: 12, color: props.labelColor }}>
        {props.failed ? gt("Could not open {name}", { name: props.name }) : props.name}
      </Text>
    </Pressable>
  );
}
