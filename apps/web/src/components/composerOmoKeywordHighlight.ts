import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { findReservedKeywordRuns } from "@t3tools/shared/omoReservedKeywords";

interface OmoKeywordState {
  readonly enabled: boolean;
  readonly decorations: DecorationSet;
}

export const composerOmoKeywordKey = new PluginKey<OmoKeywordState>("composerOmoKeywords");

function keywordDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  const codeMark = doc.type.schema.marks.code;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.name === "codeBlock") return false;
    // One character per inline leaf (chips, breaks) keeps text offsets equal to positions.
    const text = node.textBetween(0, node.content.size, undefined, "\uFFFC");
    if (text.length !== node.content.size) return false;
    for (const run of findReservedKeywordRuns(text)) {
      const from = pos + 1 + run.start;
      const to = pos + 1 + run.end;
      if (codeMark && doc.rangeHasMark(from, to, codeMark)) continue;
      decorations.push(Decoration.inline(from, to, { class: "omo-keyword" }));
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

/** Paints the prompt keywords omo arms; off until the composer turns it on for an omo thread. */
export const ComposerOmoKeywordExtension = Extension.create({
  name: "composerOmoKeywords",

  addProseMirrorPlugins() {
    return [
      new Plugin<OmoKeywordState>({
        key: composerOmoKeywordKey,
        state: {
          init: () => ({ enabled: false, decorations: DecorationSet.empty }),
          apply(transaction, value, _oldState, newState) {
            const enabled: boolean = transaction.getMeta(composerOmoKeywordKey) ?? value.enabled;
            if (enabled === value.enabled && !transaction.docChanged) return value;
            return {
              enabled,
              decorations: enabled ? keywordDecorations(newState.doc) : DecorationSet.empty,
            };
          },
        },
        props: {
          decorations: (state) => composerOmoKeywordKey.getState(state)?.decorations,
        },
      }),
    ];
  },
});
