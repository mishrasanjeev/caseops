import React, { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  ActionChip,
  FilterChipRow,
  InlineBanner,
  RegisterHeader,
  SearchBar,
  SectionRule,
  SheetModal,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  formatShortDate,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import { colors, fonts, styles } from "../../components/theme";
import type {
  AiResearchRepository,
  AssistantScopeOption,
  AssistantSessionSummary,
  AssistantTurn,
} from "../../domain/ai-research";
import { readFailure } from "../../domain/repository";
import { useResource } from "../useResource";

export function AssistantScreen({
  repo,
  companyId,
  companyName,
  initialScope,
}: {
  repo: AiResearchRepository;
  companyId: string;
  companyName: string;
  initialScope?: { scope_type: "matter"; scope_id: string; label: string };
}) {
  const [statusFilter, setStatusFilter] = useState<"active" | "archived">("active");
  const [activeSession, setActiveSession] = useState<AssistantSessionSummary | null>(null);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [loadingTurns, setLoadingTurns] = useState(false);
  const [turnsError, setTurnsError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);

  // New session modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState(
    initialScope ? `Questions on ${initialScope.label}` : "",
  );
  const [scopeQuery, setScopeQuery] = useState("");
  const [scopeResults, setScopeResults] = useState<AssistantScopeOption[]>([]);
  const [selectedScopes, setSelectedScopes] = useState<
    { scope_type: AssistantScopeOption["scope_type"]; scope_id: string; label: string }[]
  >(
    initialScope
      ? [{ ...initialScope }]
      : [{ scope_type: "tenant", scope_id: companyId, label: `${companyName} (Workspace)` }],
  );
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const sessions = useResource(
    `assistant-sessions:${statusFilter}`,
    (signal) => repo.listAssistantSessions(statusFilter, signal),
  );

  const openSession = async (session: AssistantSessionSummary) => {
    setActiveSession(session);
    setLoadingTurns(true);
    setTurnsError(null);
    try {
      const [fresh, loadedTurns] = await Promise.all([
        repo.getAssistantSession(session.id),
        repo.listAssistantTurns(session.id),
      ]);
      setActiveSession(fresh);
      setTurns(loadedTurns);
    } catch (err) {
      setTurnsError(readFailure(err).message);
    } finally {
      setLoadingTurns(false);
    }
  };

  const handleAsk = async (overrideText?: string) => {
    if (!activeSession || sending) return;
    const text = (overrideText ?? question).trim();
    if (text.length < 2) return;
    setSending(true);
    setTurnsError(null);
    try {
      const result = await repo.askAssistant(
        activeSession.id,
        activeSession.version,
        text,
      );
      setActiveSession(result.session);
      setTurns((prev) => [...prev, result.user_turn, result.assistant_turn]);
      if (!overrideText) setQuestion("");
    } catch (err) {
      setTurnsError(readFailure(err).message);
    } finally {
      setSending(false);
    }
  };

  const searchScopes = async () => {
    if (scopeQuery.trim().length < 2) return;
    try {
      const found = await repo.searchScopeOptions(scopeQuery.trim());
      setScopeResults(found);
    } catch {
      setScopeResults([]);
    }
  };

  const handleCreate = async () => {
    if (creating) return;
    const title = newTitle.trim() || "Workspace enquiry";
    if (!selectedScopes.length) {
      setCreateError("Select at least one workspace or record scope.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await repo.createAssistantSession(
        title,
        selectedScopes.map(({ scope_type, scope_id }) => ({ scope_type, scope_id })),
      );
      setCreateOpen(false);
      setNewTitle("");
      sessions.reload();
      await openSession(created);
    } catch (err) {
      setCreateError(readFailure(err).message);
    } finally {
      setCreating(false);
    }
  };

  if (activeSession) {
    return (
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View
          style={{
            backgroundColor: colors.surface,
            borderBottomWidth: 1,
            borderBottomColor: colors.line,
            paddingHorizontal: 16,
            paddingVertical: 10,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
          }}
        >
          <ActionChip
            label="Sessions"
            icon="arrow-back-outline"
            variant="outline"
            onPress={() => {
              setActiveSession(null);
              setTurns([]);
            }}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}
            >
              {activeSession.title}
            </Text>
            <Text style={styles.label}>
              {activeSession.scopes.length} scope{activeSession.scopes.length === 1 ? "" : "s"} ·{" "}
              {formatEnumLabel(activeSession.status)}
            </Text>
          </View>
          {activeSession.status === "active" ? (
            <ActionChip
              label="Archive"
              icon="archive-outline"
              variant="ghost"
              onPress={async () => {
                try {
                  const archived = await repo.archiveAssistantSession(
                    activeSession.id,
                    activeSession.version,
                  );
                  setActiveSession(archived);
                  sessions.reload();
                } catch (err) {
                  setTurnsError(readFailure(err).message);
                }
              }}
            />
          ) : null}
        </View>

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, { paddingBottom: 20 }]}
        >
          <InlineBanner
            tone="accent"
            message="AI responses are grounded strictly in your permitted workspace records and require lawyer review before relying on them."
          />

          {activeSession.scope_state === "permission_changed" ? (
            <InlineBanner
              tone="warning"
              title="Scope permissions changed"
              message="Start a new session if your workspace permissions changed since this conversation began."
            />
          ) : null}

          {turnsError ? (
            <InlineBanner tone="danger" message={turnsError} />
          ) : null}

          {loadingTurns ? (
            <SkeletonRows count={3} />
          ) : turns.length === 0 ? (
            <Empty
              icon="sparkles-outline"
              title="Ask a question about your workspace"
              message="Ask about upcoming hearings, matter facts, obligations, or uploaded documents within this session's scope."
            />
          ) : (
            turns.map((turn) => {
              const isUser = turn.role === "user";
              return (
                <View
                  key={turn.id}
                  style={{
                    alignSelf: isUser ? "flex-end" : "stretch",
                    maxWidth: isUser ? "88%" : "100%",
                    backgroundColor: isUser ? colors.sidebar : colors.surface,
                    borderWidth: 1,
                    borderColor: isUser ? colors.sidebar : colors.line,
                    borderLeftWidth: isUser ? 1 : 3.5,
                    borderLeftColor: isUser ? colors.sidebar : colors.brand,
                    borderRadius: 6,
                    padding: 13,
                    gap: 8,
                  }}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                    <Text
                      style={{
                        color: isUser ? colors.sidebarMuted : colors.brand,
                        fontSize: 11,
                        fontWeight: "700",
                        textTransform: "uppercase",
                        letterSpacing: 0.6,
                      }}
                    >
                      {isUser ? "You" : "Workspace Assistant"}
                    </Text>
                    {!isUser && turn.status !== "completed" ? (
                      <StatusMarker status={turn.status} />
                    ) : null}
                  </View>
                  <Text
                    selectable
                    style={{
                      color: isUser ? colors.surface : colors.ink,
                      fontSize: 15,
                      lineHeight: 22,
                    }}
                  >
                    {turn.render_status === "permission_changed"
                      ? "This response is hidden because record permissions changed."
                      : turn.content}
                  </Text>

                  {!isUser && turn.citations.length > 0 ? (
                    <View
                      style={{
                        borderTopWidth: 1,
                        borderTopColor: colors.lineSubtle,
                        paddingTop: 8,
                        gap: 6,
                      }}
                    >
                      <Text style={styles.sectionLabel}>
                        Cited sources ({turn.citations.length})
                      </Text>
                      {turn.citations.map((cit, i) => (
                        <View
                          key={`${cit.id}-${i}`}
                          style={{
                            backgroundColor: colors.surfaceMuted,
                            borderRadius: 4,
                            padding: 8,
                            gap: 2,
                          }}
                        >
                          <Text
                            style={{
                              color: colors.ink,
                              fontSize: 13,
                              fontWeight: "700",
                            }}
                          >
                            [{i + 1}] {cit.label}
                          </Text>
                          {cit.excerpt ? (
                            <Text style={[styles.label, { fontSize: 12 }]}>
                              {cit.excerpt}
                            </Text>
                          ) : null}
                        </View>
                      ))}
                    </View>
                  ) : null}

                  {!isUser && turn.suggested_searches.length > 0 && activeSession.status === "active" ? (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingTop: 4 }}>
                      {turn.suggested_searches.slice(0, 3).map((sug) => (
                        <ActionChip
                          key={sug}
                          label={sug}
                          variant="outline"
                          onPress={() => handleAsk(sug)}
                          disabled={sending}
                        />
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </ScrollView>

        {activeSession.status === "active" ? (
          <View
            style={{
              backgroundColor: colors.surface,
              borderTopWidth: 1,
              borderTopColor: colors.line,
              paddingHorizontal: 14,
              paddingVertical: 10,
              flexDirection: "row",
              alignItems: "flex-end",
              gap: 8,
            }}
          >
            <TextInput
              testID="assistant-question-input"
              accessibilityLabel="Ask Workspace"
              value={question}
              onChangeText={setQuestion}
              placeholder="Ask a grounded question..."
              placeholderTextColor={colors.muted}
              multiline
              maxLength={2000}
              style={{
                flex: 1,
                minHeight: 44,
                maxHeight: 120,
                backgroundColor: colors.paper,
                borderWidth: 1,
                borderColor: colors.rule,
                borderRadius: 6,
                paddingHorizontal: 12,
                paddingVertical: 10,
                color: colors.ink,
                fontSize: 15,
              }}
            />
            <Pressable
              testID="assistant-send"
              accessibilityRole="button"
              accessibilityLabel="Send question"
              disabled={sending || question.trim().length < 2}
              onPress={() => handleAsk()}
              style={({ pressed }) => ({
                minWidth: 44,
                minHeight: 44,
                borderRadius: 6,
                backgroundColor: colors.brand,
                alignItems: "center",
                justifyContent: "center",
                opacity: sending || question.trim().length < 2 ? 0.45 : pressed ? 0.75 : 1,
              })}
            >
              <Ionicons
                name={sending ? "hourglass-outline" : "send"}
                size={18}
                color={colors.surface}
              />
            </Pressable>
          </View>
        ) : null}
      </KeyboardAvoidingView>
    );
  }

  return (
    <ScrollView
      refreshControl={
        <RefreshControl
          refreshing={sessions.resource.state === "loading"}
          onRefresh={sessions.reload}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <RegisterHeader
        testID="screen-assistant"
        eyebrow="Workspace Intelligence"
        title="Ask Workspace"
        subtitle="Grounded conversations scoped to your workspace, matters, clients, or IP records."
        action={
          <ActionChip
            testID="assistant-new-session"
            label="New chat"
            icon="add"
            variant="primary"
            onPress={() => setCreateOpen(true)}
          />
        }
      />

      <FilterChipRow
        value={statusFilter}
        onChange={setStatusFilter}
        options={[
          { value: "active", label: "Active sessions" },
          { value: "archived", label: "Archived" },
        ]}
      />

      {sessions.resource.state === "loading" ? (
        <SkeletonRows count={3} />
      ) : sessions.resource.state === "error" ? (
        <InlineBanner
          tone="danger"
          title={sessions.resource.error.title}
          message={sessions.resource.error.message}
          actionLabel="Retry"
          onAction={sessions.reload}
        />
      ) : sessions.resource.data.length === 0 ? (
        <Empty
          icon="sparkles-outline"
          title="No conversations yet"
          message="Start a new Ask Workspace conversation to query your matters, obligations, or uploaded documents with verified citations."
          action={
            <ActionChip
              label="Start conversation"
              icon="add"
              variant="primary"
              onPress={() => setCreateOpen(true)}
            />
          }
        />
      ) : (
        <View style={{ gap: 10 }}>
          <SectionRule
            title={statusFilter === "active" ? "Active conversations" : "Archived conversations"}
            count={sessions.resource.data.length}
            icon="chatbubbles-outline"
          />
          {sessions.resource.data.map((session) => (
            <SurfaceCard
              key={session.id}
              accentColor={session.status === "active" ? colors.brand : colors.muted}
              onPress={() => openSession(session)}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
                  {session.title}
                </Text>
                <StatusMarker status={session.status} />
              </View>
              <Text style={styles.mono}>
                Updated {formatShortDate(session.updated_at)}
              </Text>
            </SurfaceCard>
          ))}
        </View>
      )}

      <SheetModal
        visible={createOpen}
        title="New Ask Workspace chat"
        subtitle="Choose a title and scope the conversation to your workspace or specific records."
        onClose={() => setCreateOpen(false)}
      >
        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Conversation title</Text>
          <TextInput
            value={newTitle}
            onChangeText={setNewTitle}
            placeholder="e.g., Upcoming High Court hearing prep"
            placeholderTextColor={colors.muted}
            style={styles.field}
          />
        </View>

        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Pinned scopes ({selectedScopes.length})</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {selectedScopes.map((sc) => (
              <ActionChip
                key={`${sc.scope_type}:${sc.scope_id}`}
                label={sc.label}
                icon="close-circle-outline"
                variant="selected"
                onPress={() =>
                  setSelectedScopes((prev) =>
                    prev.filter(
                      (x) =>
                        !(x.scope_type === sc.scope_type && x.scope_id === sc.scope_id),
                    ),
                  )
                }
              />
            ))}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={styles.fieldLabel}>Add a matter, client, IP record, or document</Text>
          <SearchBar
            value={scopeQuery}
            onChangeText={setScopeQuery}
            onSubmit={searchScopes}
            onClear={() => {
              setScopeQuery("");
              setScopeResults([]);
            }}
            placeholder="Search records to pin..."
          />
          {scopeResults.map((opt) => (
            <Pressable
              key={`${opt.scope_type}:${opt.scope_id}`}
              onPress={() => {
                setSelectedScopes((prev) =>
                  prev.some(
                    (x) =>
                      x.scope_type === opt.scope_type && x.scope_id === opt.scope_id,
                  )
                    ? prev
                    : [...prev, { scope_type: opt.scope_type, scope_id: opt.scope_id, label: opt.label }],
                );
              }}
              style={{
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.line,
                borderRadius: 5,
                padding: 10,
                gap: 2,
              }}
            >
              <Text style={{ color: colors.ink, fontSize: 14, fontWeight: "700" }}>
                {opt.label}
              </Text>
              <Text style={styles.label}>
                {[formatEnumLabel(opt.scope_type), opt.secondary_text].filter(Boolean).join(" · ")}
              </Text>
            </Pressable>
          ))}
        </View>

        {createError ? <InlineBanner tone="danger" message={createError} /> : null}

        <ActionChip
          label={creating ? "Creating..." : "Create conversation"}
          icon="sparkles-outline"
          variant="primary"
          fullWidth
          disabled={creating}
          onPress={handleCreate}
        />
      </SheetModal>
    </ScrollView>
  );
}
