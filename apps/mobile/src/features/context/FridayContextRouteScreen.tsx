import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, useRoute } from "@react-navigation/native";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useRef, useState, type ReactNode } from "react";
import { Modal, TextInput, View, type TextInputInstance } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Notice } from "../../components/ui/Notice";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SearchField } from "../../components/ui/SearchField";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Sheet } from "../../components/ui/Sheet";
import { Toolbar } from "../../components/ui/Toolbar";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useDebouncedValue } from "../../state/queries";
import { useFridayCloudAccount } from "../cloud/fridayCloudAccount";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { SavedAttachment } from "../friday-chat/SavedAttachment";
import {
  chronicleAtom,
  contextFailureOf,
  coreMemoryAtom,
  mapContextFailure,
  memoryNotesAtom,
  rememberContextNote,
  todayItemsAtom,
  type ChroniclePeriod,
  type ChronicleSummary,
  type ContextFailure,
  type ContextTab,
  type MemoryKind,
} from "./contextService";

export interface FridayContextRouteParams {
  readonly tab?: string;
}

const SEARCH_DEBOUNCE_MS = 200;

function normalizeInitialTab(raw?: string): ContextTab {
  switch (raw?.toLowerCase()) {
    case "memory":
    case "memories":
      return "memories";
    case "people":
      return "people";
    case "days":
    case "chronicle":
      return "chronicle";
    default:
      return "today";
  }
}

const KIND_BADGE_CLASSES: Readonly<Record<string, string>> = {
  person: "bg-warning/20 text-warning-foreground",
  preference: "bg-primary/15 text-primary-text",
  fact: "bg-subtle text-foreground-muted",
  procedure: "bg-subtle-strong text-foreground",
};

function ContextFailureView(props: {
  readonly failure: ContextFailure;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  return (
    <View className="flex-1 items-center justify-center px-8 py-12">
      <EmptyState
        variant="plain"
        title={
          props.failure.kind === "cloudOff"
            ? gt("Cloud Context Is Off")
            : gt("Couldn't Load Context")
        }
        detail={
          props.failure.kind === "cloudOff"
            ? gt("Turn on Cloud Context in Friday on your Mac to view your memory here.")
            : props.failure.message
        }
        actionLabel={gt("Try Again")}
        onAction={props.onRetry}
      />
    </View>
  );
}

function Loading() {
  return (
    <View className="items-center py-12">
      <AppActivityIndicator colorClassName="accent-foreground-muted" />
    </View>
  );
}

function ContextScroll(props: {
  readonly header: ReactNode;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly children: ReactNode;
}) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      className="flex-1 bg-screen"
      contentContainerClassName="gap-4 px-4 pt-3 pb-10"
      refreshControl={<RefreshControl refreshing={props.refreshing} onRefresh={props.onRefresh} />}
    >
      {props.header}
      {props.children}
    </ScrollView>
  );
}

function formatChronicleHeading(entry: ChronicleSummary, period: ChroniclePeriod): string | null {
  if (entry.dateMs === null) return null;
  const date = new Date(entry.dateMs);
  if (entry.level === "hour") {
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  if (entry.level === "day" && (period === "this week" || period === "last week")) {
    return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  }
  return null;
}

function TodayTab(props: { readonly header: ReactNode }) {
  const gt = useGT();
  const result = useAtomValue(todayItemsAtom);
  const refresh = useAtomRefresh(todayItemsAtom);
  const items = AsyncResult.getOrElse(result, () => null);
  const failure = contextFailureOf(result);
  return (
    <ContextScroll
      header={props.header}
      refreshing={result.waiting && items !== null}
      onRefresh={refresh}
    >
      {items === null ? (
        failure ? (
          <ContextFailureView failure={failure} onRetry={refresh} />
        ) : (
          <Loading />
        )
      ) : items.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt("Nothing on Today")}
          detail={gt("Items from your conversations and Mac activity appear here.")}
        />
      ) : (
        <View className="overflow-hidden rounded-2xl border border-border bg-grouped-card">
          {items.map((item, idx) => (
            <View
              key={item.id}
              className={
                idx > 0
                  ? "flex-row items-start gap-3 border-t border-border px-4 py-3.5"
                  : "flex-row items-start gap-3 px-4 py-3.5"
              }
            >
              <View className="pt-0.5">
                <SymbolView
                  name={item.done ? "checkmark.circle.fill" : "circle"}
                  size={18}
                  tintColorClassName={item.done ? "accent-primary-text" : "accent-foreground-muted"}
                />
              </View>
              <Text
                className={
                  item.done
                    ? "flex-1 text-base text-foreground-muted line-through"
                    : "flex-1 text-base text-foreground"
                }
              >
                {item.text}
              </Text>
            </View>
          ))}
        </View>
      )}
    </ContextScroll>
  );
}

function MemoriesTab(props: {
  readonly header: ReactNode;
  readonly savedNotice: boolean;
  readonly onDismissNotice: () => void;
}) {
  const gt = useGT();
  const markdownStyles = useMarkdownPreviewStyles();
  const searchRef = useRef<TextInputInstance | null>(null);
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search.trim(), SEARCH_DEBOUNCE_MS);
  const coreResult = useAtomValue(coreMemoryAtom);
  const notesResult = useAtomValue(memoryNotesAtom(query));
  const refreshCore = useAtomRefresh(coreMemoryAtom);
  const refreshNotes = useAtomRefresh(memoryNotesAtom(query));
  const coreMemory = AsyncResult.getOrElse(coreResult, () => null);
  const notes = AsyncResult.getOrElse(notesResult, () => null);
  const failure = contextFailureOf(notesResult) ?? contextFailureOf(coreResult);
  const refresh = () => {
    refreshCore();
    refreshNotes();
  };

  return (
    <ContextScroll
      header={props.header}
      refreshing={(coreResult.waiting || notesResult.waiting) && notes !== null}
      onRefresh={refresh}
    >
      <SearchField
        inputRef={searchRef}
        autoFocus={false}
        accessibilityLabel={gt("Search memories")}
        clearAccessibilityLabel={gt("Clear search")}
        placeholder={gt("Search memories")}
        value={search}
        onChangeText={setSearch}
      />

      {props.savedNotice ? (
        <Notice
          icon="checkmark.circle.fill"
          message={gt("Note saved. It will appear once your Mac has picked it up.")}
          onDismiss={props.onDismissNotice}
        />
      ) : null}

      {notes === null || coreMemory === null ? (
        failure ? (
          <ContextFailureView failure={failure} onRetry={refresh} />
        ) : (
          <Loading />
        )
      ) : (
        <>
          {coreMemory.length > 0 ? (
            <View className="gap-2">
              <Text className="px-1 text-xs font-t3-medium uppercase tracking-wider text-foreground-muted">
                {gt("Core")}
              </Text>
              <View className="rounded-2xl border border-border bg-grouped-card p-4">
                <SelectableMarkdownText
                  markdown={coreMemory}
                  textStyle={markdownStyles.nativeTextStyle}
                  onLinkPress={(href) => void tryOpenWebLink(href)}
                />
              </View>
            </View>
          ) : null}

          <View className="gap-2">
            <Text className="px-1 text-xs font-t3-medium uppercase tracking-wider text-foreground-muted">
              {gt("Saved Notes")}
            </Text>
            {notes.length === 0 ? (
              <EmptyState
                variant="plain"
                title={
                  query.length > 0
                    ? gt('No notes match "{query}".', { query })
                    : gt("No saved notes yet")
                }
                detail={gt("Add a note or ask Friday to remember something.")}
              />
            ) : (
              <View className="gap-2.5">
                {notes.map((note) => (
                  <View
                    key={note.id}
                    className="gap-1.5 rounded-2xl border border-border bg-grouped-card p-4"
                  >
                    {note.title ? (
                      <Text className="text-base font-t3-bold text-foreground">{note.title}</Text>
                    ) : null}
                    <Text className="text-sm leading-5 text-foreground" selectable>
                      {note.text}
                    </Text>
                    {note.file ? (
                      <SavedAttachment
                        id={note.file}
                        name={note.title || note.collection || gt("Saved file")}
                        thumbnail={96}
                      />
                    ) : null}
                    {/^https?:\/\//.test(note.source) ? (
                      <Text
                        numberOfLines={1}
                        className="text-xs text-primary-text"
                        onPress={() => void tryOpenWebLink(note.source)}
                      >
                        {note.source}
                      </Text>
                    ) : null}
                    <View className="mt-1 flex-row gap-1.5">
                      <View
                        className={`rounded-full px-2.5 py-0.5 ${KIND_BADGE_CLASSES[note.kind.toLowerCase()] ?? "bg-subtle text-foreground-muted"}`}
                      >
                        <Text className="text-xs font-t3-medium capitalize text-foreground-muted">
                          {note.kind}
                        </Text>
                      </View>
                      {note.collection ? (
                        <View className="rounded-full bg-subtle px-2.5 py-0.5">
                          <Text className="text-xs font-t3-medium text-foreground-muted">
                            {note.collection}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        </>
      )}
    </ContextScroll>
  );
}

function PeopleTab(props: { readonly header: ReactNode; readonly onAddPerson: () => void }) {
  const gt = useGT();
  const result = useAtomValue(memoryNotesAtom(""));
  const refresh = useAtomRefresh(memoryNotesAtom(""));
  const notes = AsyncResult.getOrElse(result, () => null);
  const people = notes?.filter((note) => note.kind.toLowerCase() === "person") ?? null;
  const failure = contextFailureOf(result);
  return (
    <ContextScroll
      header={props.header}
      refreshing={result.waiting && people !== null}
      onRefresh={refresh}
    >
      {people === null ? (
        failure ? (
          <ContextFailureView failure={failure} onRetry={refresh} />
        ) : (
          <Loading />
        )
      ) : people.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt("No people yet")}
          detail={gt("People Friday remembers about your work and life appear here.")}
          actionLabel={gt("Add person")}
          onAction={props.onAddPerson}
        />
      ) : (
        <View className="gap-2.5">
          {people.map((person) => (
            <View
              key={person.id}
              className="flex-row items-start gap-3 rounded-2xl border border-border bg-grouped-card p-4"
            >
              <View className="mt-0.5 size-9 items-center justify-center rounded-full bg-subtle">
                <SymbolView
                  name="person.crop.circle"
                  size={16}
                  tintColorClassName="accent-primary-text"
                />
              </View>
              <View className="min-w-0 flex-1 gap-1">
                <Text className="text-base font-t3-bold text-foreground">
                  {person.title || gt("Person")}
                </Text>
                <Text className="text-sm leading-5 text-foreground-muted" selectable>
                  {person.text}
                </Text>
              </View>
            </View>
          ))}
        </View>
      )}
    </ContextScroll>
  );
}

function ChronicleTab(props: { readonly header: ReactNode }) {
  const gt = useGT();
  const markdownStyles = useMarkdownPreviewStyles();
  const [period, setPeriod] = useState<ChroniclePeriod>("today");
  const result = useAtomValue(chronicleAtom(period));
  const refresh = useAtomRefresh(chronicleAtom(period));
  const summaries = AsyncResult.getOrElse(result, () => null);
  const failure = contextFailureOf(result);
  return (
    <ContextScroll
      header={props.header}
      refreshing={result.waiting && summaries !== null}
      onRefresh={refresh}
    >
      <SegmentedControl
        size="compact"
        selected={period}
        onSelect={setPeriod}
        options={[
          { value: "today", label: gt("Today") },
          { value: "yesterday", label: gt("Yesterday") },
          { value: "this week", label: gt("This week") },
          { value: "last week", label: gt("Last week") },
        ]}
      />

      {summaries === null ? (
        failure ? (
          <ContextFailureView failure={failure} onRetry={refresh} />
        ) : (
          <Loading />
        )
      ) : summaries.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt("Nothing Recorded")}
          detail={gt("No summaries for this period yet.")}
        />
      ) : (
        <View className="gap-3">
          {summaries.map((entry) => {
            const heading = formatChronicleHeading(entry, period);
            return (
              <View
                key={entry.id}
                className="gap-1.5 rounded-2xl border border-border bg-grouped-card p-4"
              >
                {heading ? (
                  <Text className="text-xs font-t3-medium text-foreground-muted">{heading}</Text>
                ) : null}
                <SelectableMarkdownText
                  markdown={entry.text}
                  textStyle={markdownStyles.nativeTextStyle}
                  onLinkPress={(href) => void tryOpenWebLink(href)}
                />
              </View>
            );
          })}
        </View>
      )}
    </ContextScroll>
  );
}

function AddNoteForm(props: {
  readonly initialKind: MemoryKind;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const [text, setText] = useState("");
  const [kind, setKind] = useState<MemoryKind>(props.initialKind);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    const trimmed = text.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setError(null);
    try {
      await rememberContextNote(trimmed, kind);
      props.onSaved();
    } catch (cause) {
      const mapped = mapContextFailure(cause);
      setError(
        mapped.kind === "cloudOff"
          ? gt("Turn on Cloud Context in Friday on your Mac before adding notes.")
          : mapped.message,
      );
      setSaving(false);
    }
  };

  return (
    <Sheet title={gt("Add Note")} onClose={props.onClose} dismissDisabled={saving}>
      <View className="flex-1 gap-4 bg-screen px-5 pt-4">
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={gt("What should Friday remember?")}
          multiline
          autoFocus
          className="min-h-[120px] rounded-2xl border border-input-border bg-input p-3.5 text-base text-foreground"
          textAlignVertical="top"
        />
        <SegmentedControl
          selected={kind}
          onSelect={setKind}
          options={[
            { value: "fact", label: gt("Fact") },
            { value: "preference", label: gt("Preference") },
            { value: "procedure", label: gt("Procedure") },
            { value: "person", label: gt("Person") },
          ]}
        />
        <Text className="text-xs text-foreground-muted">
          {gt("It will appear once Friday on your Mac has picked it up.")}
        </Text>
        {error ? <Notice tone="danger" icon="exclamationmark.triangle" message={error} /> : null}
        <Button
          label={gt("Save")}
          tone="primary"
          fullWidth
          loading={saving}
          disabled={text.trim().length === 0}
          onPress={() => void handleSave()}
        />
      </View>
    </Sheet>
  );
}

export function FridayContextRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const route = useRoute();
  const params = route.params as FridayContextRouteParams | undefined;
  const account = useFridayCloudAccount();
  const [tab, setTab] = useState<ContextTab>(() => normalizeInitialTab(params?.tab));
  const [addingKind, setAddingKind] = useState<MemoryKind | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const header = (
    <SegmentedControl
      selected={tab}
      onSelect={setTab}
      options={[
        { value: "today", label: gt("Today") },
        { value: "memories", label: gt("Memories") },
        { value: "people", label: gt("People") },
        { value: "chronicle", label: gt("Chronicle") },
      ]}
    />
  );

  return (
    <View className="flex-1 bg-screen">
      <NativeStackScreenOptions options={{ title: gt("Context"), headerShown: true }} />
      {account.signedIn && (tab === "memories" || tab === "people") ? (
        <Toolbar placement="right">
          <Toolbar.Button
            accessibilityLabel={gt("Add note")}
            icon="plus"
            onPress={() => setAddingKind(tab === "people" ? "person" : "fact")}
          />
        </Toolbar>
      ) : null}

      {!account.signedIn ? (
        <View className="flex-1 items-center justify-center px-8">
          <EmptyState
            variant="plain"
            title={gt("Sign in to Friday Cloud")}
            detail={gt("Sign in to view your Today list, memories, people, and daily summaries.")}
            actionLabel={gt("Sign in")}
            onAction={() => navigation.navigate("SettingsFridayAccount")}
          />
        </View>
      ) : tab === "today" ? (
        <TodayTab header={header} />
      ) : tab === "memories" ? (
        <MemoriesTab
          header={header}
          savedNotice={savedNotice}
          onDismissNotice={() => setSavedNotice(false)}
        />
      ) : tab === "people" ? (
        <PeopleTab header={header} onAddPerson={() => setAddingKind("person")} />
      ) : (
        <ChronicleTab header={header} />
      )}

      <Modal
        visible={addingKind !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setAddingKind(null)}
      >
        {addingKind ? (
          <AddNoteForm
            initialKind={addingKind}
            onClose={() => setAddingKind(null)}
            onSaved={() => {
              setAddingKind(null);
              setSavedNotice(true);
            }}
          />
        ) : null}
      </Modal>
    </View>
  );
}
