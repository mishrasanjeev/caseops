import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Keyboard, RefreshControl, ScrollView, Text, View } from "react-native";
import { NativeButton } from "../../components/NativeControls";
import { Empty, RecordRow, ResourceView } from "../../components/Content";
import {
  ActionChip,
  FilterChipRow,
  FloatingActionButton,
  RegisterHeader,
  StatusMarker,
} from "../../components/BoundRegister";
import { colors, styles } from "../../components/theme";
import { StableTextInput } from "../../components/StableTextInput";
import { displayDay } from "../../domain/contracts";
import type { MatterRef } from "../../domain/contracts";
import {
  advanceCursorHistory,
  continuationCursor,
} from "../../domain/cursor-history";
import { readFailure } from "../../domain/repository";
import type { ReadFailure, Repository } from "../../domain/repository";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import { useResource } from "../useResource";
import { CreateMatterModal } from "./MatterExtendedTabs";

type MatterVisit = {
  query: string;
  status: string;
  history: readonly (string | null)[];
  firstPage: number;
  version: number;
  active: boolean;
};

export function MattersScreen({
  repository,
  parity,
  canWrite,
  active,
  openMatter,
  createTrigger,
}: {
  repository: Repository;
  parity?: WorkspaceParityRepository;
  canWrite?: boolean;
  active: boolean;
  openMatter: (matter: MatterRef) => void;
  createTrigger?: number;
}) {
  const [input, setInput] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const lastCreateTrigger = useRef(createTrigger ?? 0);
  useEffect(() => {
    if (
      createTrigger &&
      createTrigger !== lastCreateTrigger.current &&
      parity &&
      canWrite
    ) {
      lastCreateTrigger.current = createTrigger;
      setCreateOpen(true);
    }
  }, [createTrigger, parity, canWrite]);

  const [visit, setVisit] = useState<MatterVisit>({
    query: "",
    status: "all",
    history: [null],
    firstPage: 1,
    version: 0,
    active,
  });
  // React restarts this render when tab visibility changes. A fresh visit
  // prevents the previous authorized result flashing on the way back in.
  if (visit.active !== active)
    setVisit({ ...visit, active, version: visit.version + 1 });
  // A refused Next belongs to the visit it was pressed on; any move clears it.
  const [refused, setRefused] = useState<{
    visit: MatterVisit;
    failure: ReadFailure;
  } | null>(null);
  const committed = useRef<MatterVisit | null>(null);
  useLayoutEffect(() => {
    committed.current = visit;
    return () => {
      committed.current = null;
    };
  }, [visit]);
  const { query, status, history, firstPage } = visit;
  const cursor = history[history.length - 1];
  const pageNumber = firstPage + history.length - 1;
  const page = useResource(
    `matters:${visit.version}`,
    async (signal) => {
      const result =
        status === "all"
          ? await repository.matters(query, cursor, signal)
          : await repository.matters(query, cursor, signal, status);
      if (result.next_cursor !== null)
        continuationCursor(result.next_cursor, "matter continuation");
      return result;
    },
    active && visit.active,
  );
  const move = (
    change: Partial<
      Pick<MatterVisit, "query" | "status" | "history" | "firstPage">
    >,
    dismissKeyboard = false,
  ) => {
    if (!visit.active || committed.current !== visit) return;
    // Consume the displayed visit before any second press can use it.
    committed.current = null;
    setVisit((current) =>
      current === visit
        ? { ...current, ...change, version: current.version + 1 }
        : current,
    );
    if (dismissKeyboard) Keyboard.dismiss();
  };
  // A repeated continuation is refused when Next is pressed, so the rows the
  // server authorized for this page stay readable until then.
  const next = (continuation: string) => {
    // move() refuses a retained press; a refusal belongs to its own visit.
    let advanced: (string | null)[];
    try {
      advanced = advanceCursorHistory(
        history,
        continuation,
        "matter continuation",
      );
    } catch (error) {
      setRefused({ visit, failure: readFailure(error) });
      return;
    }
    move({
      history: advanced,
      firstPage: firstPage + history.length + 1 - advanced.length,
    });
  };
  const search = () =>
    move({ query: input.trim(), history: [null], firstPage: 1 }, true);
  const refusal = refused?.visit === visit ? refused.failure : null;
  const hasPrevious = history.length > 1;
  return (
    <View style={styles.fill}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={page.resource.state === "loading"}
            onRefresh={() => move({})}
            tintColor={colors.brand}
          />
        }
        contentContainerStyle={[
          styles.content,
          parity && canWrite ? { paddingBottom: 88 } : undefined,
        ]}
      >
        <RegisterHeader
          testID="screen-matters"
          eyebrow="Matter Portfolio"
          title="Matters"
          subtitle="Search permitted matter identifiers or title"
          action={
            parity && canWrite ? (
              <ActionChip
                testID="matter-create-open"
                label="New matter"
                icon="add"
                variant="primary"
                onPress={() => setCreateOpen(true)}
              />
            ) : undefined
          }
        />

        <FilterChipRow
          value={status}
          onChange={(nextStatus) =>
            move({ status: nextStatus, history: [null], firstPage: 1 })
          }
          options={[
            { value: "all", label: "All" },
            { value: "active", label: "Active" },
            { value: "intake", label: "Intake" },
            { value: "on_hold", label: "On hold" },
            { value: "disposed", label: "Disposed" },
          ]}
        />

        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <View style={{ flex: 1 }}>
              <StableTextInput
                testID="matter-search"
                accessibilityLabel="Search matters"
                value={input}
                onChangeText={setInput}
                maxLength={200}
                placeholder="Matter, case, filing or CNR"
                placeholderTextColor={colors.muted}
                returnKeyType="search"
                // Identifiers are codes: shift and correction would rewrite them.
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                onSubmitEditing={search}
                style={styles.field}
              />
            </View>
            <NativeButton
              label="Search"
              testID="matter-search-submit"
              onPress={search}
              secondary
            />
          </View>
          {query ? (
            <NativeButton
              label="Clear search"
              testID="matter-search-clear"
              onPress={() => {
                setInput("");
                move({ query: "", history: [null], firstPage: 1 }, true);
              }}
              secondary
            />
          ) : null}
        </View>

        <ResourceView resource={page.resource} reload={() => move({})}>
          {(value) => (
            <>
              {query ? (
                <Text style={styles.muted}>Results for: {query}</Text>
              ) : null}
              {value.matters.length ? (
                value.matters.map((matter) => (
                  <RecordRow
                    key={matter.id}
                    testID={`matter-row-${matter.id}`}
                    title={matter.title}
                    subtitle={[
                      matter.matter_code,
                      matter.client_name,
                      matter.court_name,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    meta={[
                      matter.case_number,
                      matter.next_hearing_on
                        ? `Next hearing ${displayDay(matter.next_hearing_on)}`
                        : "Next hearing not recorded",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    accentColor={
                      matter.status === "disposed" || matter.status === "closed"
                        ? colors.muted
                        : matter.next_hearing_on
                          ? colors.accent
                          : colors.brand
                    }
                    badge={<StatusMarker status={matter.status} />}
                    onPress={() => openMatter(matter)}
                  />
                ))
              ) : (
                <Empty
                  icon="briefcase-outline"
                  title="No matching matters"
                  message="No permitted records matched this search."
                />
              )}
              <Text style={styles.mono}>
                Page {pageNumber}. Up to 25 records per page.
              </Text>
              {refusal ? (
                <Text accessibilityRole="alert" style={styles.muted}>
                  {refusal.title}. {refusal.message}
                </Text>
              ) : value.next_cursor !== null ? (
                <NativeButton
                  label="Next page"
                  onPress={() => {
                    if (value.next_cursor !== null) next(value.next_cursor);
                  }}
                />
              ) : null}
            </>
          )}
        </ResourceView>
        {/* Outside the resource so a failed page can still be left. */}
        {hasPrevious || pageNumber > (hasPrevious ? 2 : 1) ? (
          <View style={styles.row}>
            {hasPrevious ? (
              <View style={{ flex: 1 }}>
                <NativeButton
                  label="Previous page"
                  onPress={() => move({ history: history.slice(0, -1) })}
                  secondary
                />
              </View>
            ) : null}
            {pageNumber > (hasPrevious ? 2 : 1) ? (
              <View style={{ flex: 1 }}>
                <NativeButton
                  label="First page"
                  onPress={() => move({ history: [null], firstPage: 1 })}
                  secondary
                />
              </View>
            ) : null}
          </View>
        ) : null}

        {parity ? (
          <CreateMatterModal
            visible={createOpen}
            parity={parity}
            onClose={() => setCreateOpen(false)}
            onCreated={(created) => {
              move({ history: [null], firstPage: 1 });
              openMatter(created);
            }}
          />
        ) : null}
      </ScrollView>
      {parity && canWrite ? (
        <FloatingActionButton
          testID="matter-create-fab"
          label="Open new matter"
          onPress={() => setCreateOpen(true)}
        />
      ) : null}
    </View>
  );
}
