import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import * as SecureStore from "expo-secure-store";
import { createTRPCClient, httpBatchLink } from "@trpc/client";
import type { AppRouter } from "@rota/shared";

const API_URL = process.env.EXPO_PUBLIC_API_URL || "http://localhost:3001";

// SecureStore is native-only; the optional web preview keeps its session in memory.
const sessionStore = {
  get: () =>
    Platform.OS === "web"
      ? Promise.resolve(null)
      : SecureStore.getItemAsync("rota_token"),
  set: (token: string) =>
    Platform.OS === "web"
      ? Promise.resolve()
      : SecureStore.setItemAsync("rota_token", token),
  clear: () =>
    Platform.OS === "web"
      ? Promise.resolve()
      : SecureStore.deleteItemAsync("rota_token"),
};

const today = new Date();
const monthNow = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;

type Rota = NonNullable<
  Awaited<ReturnType<ReturnType<typeof client>["rota"]["get"]["query"]>>
>;
type Me = Awaited<ReturnType<ReturnType<typeof client>["auth"]["me"]["query"]>>;
type Swap = Awaited<
  ReturnType<ReturnType<typeof client>["swaps"]["list"]["query"]>
>[number];

type MobileTab = "shifts" | "swaps" | "team";
type TeamFilter = "all" | "mine" | "unfilled";

function client(token?: string) {
  return createTRPCClient<AppRouter>({
    links: [
      httpBatchLink({
        url: `${API_URL}/trpc`,
        headers: () => (token ? { authorization: `Bearer ${token}` } : {}),
      }),
    ],
  });
}

function formatDateTime(iso: string, zone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

function formatTimeOnly(iso: string, zone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

function isLocalWeekend(iso: string, zone: string) {
  const wd = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    weekday: "short",
  }).format(new Date(iso));
  return wd === "Sat" || wd === "Sun";
}

function isLocalNight(startsAt: string, endsAt: string, zone: string) {
  let t = new Date(startsAt).getTime();
  const end = new Date(endsAt).getTime();
  while (t < end) {
    const h = Number(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: zone,
        hour: "2-digit",
        hour12: false,
      }).format(new Date(t)),
    );
    if (h < 7 || h >= 22) return true;
    t += 3600_000;
  }
  return false;
}

function changeMonth(month: string, by: number) {
  const [year, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(year, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

function Button({
  title,
  onPress,
  secondary = false,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  secondary?: boolean;
  disabled?: boolean;
}) {
  return (
    <TouchableOpacity
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        secondary && styles.secondary,
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.buttonText, secondary && styles.secondaryText]}>
        {title}
      </Text>
    </TouchableOpacity>
  );
}

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [tab, setTab] = useState<MobileTab>("shifts");
  const [teamFilter, setTeamFilter] = useState<TeamFilter>("all");
  const [month, setMonth] = useState(monthNow);
  const [roster, setRoster] = useState<Rota | null>(null);
  const [swaps, setSwaps] = useState<Swap[]>([]);

  const [expandedShift, setExpandedShift] = useState<string | null>(null);
  const [recipient, setRecipient] = useState<string | null>(null);
  const [preview, setPreview] = useState<Awaited<
    ReturnType<ReturnType<typeof client>["swaps"]["preview"]["query"]>
  > | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState("");

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const api = useMemo(() => client(token || undefined), [token]);

  async function load(monthValue: string, auth = api) {
    const [user, rota, requests] = await Promise.all([
      auth.auth.me.query(),
      auth.rota.get.query({ month: monthValue }),
      auth.swaps.list.query(),
    ]);
    setMe(user);
    setRoster(rota);
    setSwaps(requests);
  }

  useEffect(() => {
    sessionStore
      .get()
      .then(async (saved) => {
        if (saved) {
          setToken(saved);
          try {
            await load(month, client(saved));
          } catch {
            await sessionStore.clear();
            setToken(null);
          }
        }
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (token) load(month).catch((e) => setError(e.message));
  }, [month]);

  async function onRefresh() {
    if (!token) return;
    setRefreshing(true);
    setError("");
    try {
      await load(month);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not refresh");
    } finally {
      setRefreshing(false);
    }
  }

  async function signIn() {
    setBusy(true);
    setError("");
    try {
      const result = await client().auth.mobileLogin.mutate({
        email,
        password,
      });
      await sessionStore.set(result.token);
      setToken(result.token);
      await load(month, client(result.token));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    try {
      await api.auth.logout.mutate();
    } catch {}
    await sessionStore.clear();
    setToken(null);
    setMe(null);
    setRoster(null);
    setSwaps([]);
  }

  function toggleHandover(shiftId: string) {
    if (expandedShift === shiftId) {
      setExpandedShift(null);
      setRecipient(null);
      setPreview(null);
      setPreviewError("");
    } else {
      setExpandedShift(shiftId);
      setRecipient(null);
      setPreview(null);
      setPreviewError("");
    }
  }

  async function chooseRecipient(shiftId: string, toMemberId: string) {
    setExpandedShift(shiftId);
    setRecipient(toMemberId);
    setPreview(null);
    setPreviewError("");
    setPreviewBusy(true);
    try {
      setPreview(await api.swaps.preview.query({ shiftId, toMemberId }));
    } catch (e) {
      setPreviewError(
        e instanceof Error ? e.message : "This handover is unavailable",
      );
    } finally {
      setPreviewBusy(false);
    }
  }

  async function sendRequest() {
    if (!expandedShift || !recipient) return;
    setBusy(true);
    setPreviewError("");
    try {
      await api.swaps.request.mutate({
        shiftId: expandedShift,
        toMemberId: recipient,
      });
      setExpandedShift(null);
      setRecipient(null);
      setPreview(null);
      await load(month);
      Alert.alert(
        "Request sent",
        "The other engineer must accept before the shift changes.",
      );
    } catch (e) {
      setPreviewError(
        e instanceof Error ? e.message : "Could not request swap",
      );
    } finally {
      setBusy(false);
    }
  }

  async function respond(id: string, accept: boolean) {
    setBusy(true);
    setError("");
    try {
      await api.swaps.respond.mutate({ id, accept });
      await load(month);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not respond");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator color="#134e43" size="large" />
      </SafeAreaView>
    );
  }

  if (!token || !me) {
    return (
      <SafeAreaView style={styles.login}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.loginInner}
        >
          <View style={styles.loginBrand}>
            <View style={styles.logoBox}>
              <Text style={styles.logo}>R</Text>
            </View>
            <Text style={styles.loginTitle}>Rota</Text>
            <Text style={styles.loginSub}>
              Your on-call shifts, in your local time.
            </Text>
          </View>
          <View style={styles.loginForm}>
            <Text style={styles.sectionTitle}>Engineer sign in</Text>
            <Text style={styles.fieldLabel}>Email</Text>
            <TextInput
              style={styles.input}
              placeholder="you@company.com"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <Text style={styles.fieldLabel}>Password</Text>
            <View style={styles.passwordRow}>
              <TextInput
                style={[styles.input, styles.passwordInput]}
                placeholder="Enter your password"
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
              />
              <TouchableOpacity
                style={styles.showBtn}
                onPress={() => setShowPassword((v) => !v)}
              >
                <Text style={styles.showBtnText}>
                  {showPassword ? "Hide" : "Show"}
                </Text>
              </TouchableOpacity>
            </View>
            {!!error && <Text style={styles.error}>{error}</Text>}
            <Button
              title={busy ? "Signing in…" : "Sign in"}
              onPress={signIn}
              disabled={busy}
            />
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  const ownShifts =
    roster?.shifts.filter(
      (s) => s.memberId === me.id && new Date(s.endsAt).getTime() >= Date.now(),
    ) ?? [];
  const otherEngineers =
    roster?.members.filter((m) => m.role === "engineer" && m.id !== me.id) ??
    [];
  const myLoad = roster?.loads.find((l) => l.memberId === me.id);
  const memberName = (id: string | null) =>
    roster?.members.find((m) => m.id === id)?.name || "Unfilled";

  const pendingToMe = swaps.filter(
    (s) => s.toUserId === me.id && s.status === "pending",
  );
  const pendingFromMe = swaps.filter(
    (s) => s.fromUserId === me.id && s.status === "pending",
  );
  const resolvedSwaps = swaps.filter((s) => s.status !== "pending");
  const pendingShiftIds = new Set(
    swaps.filter((s) => s.status === "pending").map((s) => s.shiftId),
  );

  const filteredTeamShifts = (roster?.shifts ?? []).filter((s) => {
    if (teamFilter === "mine") return s.memberId === me.id;
    if (teamFilter === "unfilled") return !s.memberId;
    return true;
  });

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <View style={styles.top}>
          <View>
            <Text style={styles.overline}>ON-CALL · {me.timezone}</Text>
            <Text style={styles.heading}>Hello, {me.name.split(" ")[0]}</Text>
          </View>
          <TouchableOpacity onPress={signOut} style={styles.signOutBtn}>
            <Text style={styles.signOut}>Sign out</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.monthBar}>
          <TouchableOpacity
            onPress={() => setMonth(changeMonth(month, -1))}
            style={styles.arrowBtn}
          >
            <Text style={styles.arrow}>‹</Text>
          </TouchableOpacity>
          <Text style={styles.month}>
            {new Date(`${month}-01T12:00:00Z`).toLocaleDateString("en", {
              month: "long",
              year: "numeric",
              timeZone: "UTC",
            })}
          </Text>
          <TouchableOpacity
            onPress={() => setMonth(changeMonth(month, 1))}
            style={styles.arrowBtn}
          >
            <Text style={styles.arrow}>›</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.tabBar}>
          <TouchableOpacity
            style={[styles.tabItem, tab === "shifts" && styles.tabItemActive]}
            onPress={() => setTab("shifts")}
          >
            <Text
              style={[styles.tabText, tab === "shifts" && styles.tabTextActive]}
            >
              My Shifts ({ownShifts.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabItem, tab === "swaps" && styles.tabItemActive]}
            onPress={() => setTab("swaps")}
          >
            <Text
              style={[styles.tabText, tab === "swaps" && styles.tabTextActive]}
            >
              Swaps{pendingToMe.length > 0 ? ` (${pendingToMe.length})` : ""}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabItem, tab === "team" && styles.tabItemActive]}
            onPress={() => setTab("team")}
          >
            <Text
              style={[styles.tabText, tab === "team" && styles.tabTextActive]}
            >
              Team Rota
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#134e43"
          />
        }
      >
        {!!error && <Text style={styles.error}>{error}</Text>}

        {tab === "shifts" && (
          <>
            <View style={styles.summaryRow}>
              <View style={styles.summaryBox}>
                <Text style={styles.summaryLabel}>Month shifts</Text>
                <Text style={styles.summaryVal}>{myLoad?.shifts ?? 0}</Text>
              </View>
              <View style={styles.summaryBox}>
                <Text style={styles.summaryLabel}>Weighted load</Text>
                <Text style={styles.summaryVal}>
                  {myLoad ? myLoad.weightedLoad.toFixed(1) : "0.0"}
                </Text>
              </View>
              <View style={styles.summaryBox}>
                <Text style={styles.summaryLabel}>Incoming swaps</Text>
                <Text style={styles.summaryVal}>{pendingToMe.length}</Text>
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.overline}>YOUR SCHEDULE</Text>
              <Text style={styles.sectionTitle}>Upcoming shifts</Text>
              {ownShifts.length === 0 ? (
                <Text style={styles.empty}>
                  {roster
                    ? "No upcoming shifts assigned to you for this month."
                    : "The team lead has not generated this month’s rota yet."}
                </Text>
              ) : (
                ownShifts.map((s) => {
                  const isExpanded = expandedShift === s.id;
                  const isPending = pendingShiftIds.has(s.id);
                  const weekend = isLocalWeekend(s.startsAt, me.timezone);
                  const night = isLocalNight(s.startsAt, s.endsAt, me.timezone);

                  return (
                    <View key={s.id} style={styles.shift}>
                      <View style={styles.accent} />
                      <View style={styles.shiftBody}>
                        <View style={styles.shiftHeaderRow}>
                          <Text style={styles.shiftTime}>
                            {formatDateTime(s.startsAt, me.timezone)} –{" "}
                            {formatTimeOnly(s.endsAt, me.timezone)}
                          </Text>
                        </View>

                        <View style={styles.badgeRow}>
                          {weekend && (
                            <Text style={[styles.badge, styles.badgeWeekend]}>
                              Weekend
                            </Text>
                          )}
                          {night && (
                            <Text style={[styles.badge, styles.badgeNight]}>
                              Night
                            </Text>
                          )}
                          {isPending && (
                            <Text style={[styles.badge, styles.badgeWarn]}>
                              Swap pending
                            </Text>
                          )}
                        </View>

                        <Text style={styles.reason}>{s.reason}</Text>

                        {!isPending && (
                          <TouchableOpacity
                            style={styles.handoverToggle}
                            onPress={() => toggleHandover(s.id)}
                          >
                            <Text style={styles.handoverToggleText}>
                              {isExpanded ? "Cancel handover" : "Request handover"}
                            </Text>
                          </TouchableOpacity>
                        )}

                        {isExpanded && (
                          <View style={styles.handoverPanel}>
                            <Text style={styles.smallHeading}>
                              Select a teammate to preview impact:
                            </Text>
                            <ScrollView
                              horizontal
                              showsHorizontalScrollIndicator={false}
                              style={styles.chips}
                            >
                              {otherEngineers.map((m) => (
                                <TouchableOpacity
                                  key={m.id}
                                  style={[
                                    styles.chip,
                                    recipient === m.id && styles.chipActive,
                                  ]}
                                  onPress={() => chooseRecipient(s.id, m.id)}
                                >
                                  <Text
                                    style={[
                                      styles.chipText,
                                      recipient === m.id && styles.chipTextActive,
                                    ]}
                                  >
                                    {m.name}
                                  </Text>
                                </TouchableOpacity>
                              ))}
                            </ScrollView>

                            {previewBusy && (
                              <ActivityIndicator
                                color="#134e43"
                                style={{ marginVertical: 10 }}
                              />
                            )}

                            {!!previewError && (
                              <Text style={styles.error}>{previewError}</Text>
                            )}

                            {preview && (
                              <View style={styles.preview}>
                                <Text style={styles.previewTitle}>
                                  Impact before sending
                                </Text>
                                <Text style={styles.previewLine}>
                                  Open coverage: {preview.coverage.before} →{" "}
                                  {preview.coverage.after}
                                </Text>
                                {preview.after
                                  .filter(
                                    (l) =>
                                      l.memberId === me.id ||
                                      l.memberId === recipient,
                                  )
                                  .map((l) => {
                                    const before = preview.before.find(
                                      (x) => x.memberId === l.memberId,
                                    )!;
                                    return (
                                      <Text
                                        key={l.memberId}
                                        style={styles.previewLine}
                                      >
                                        {l.name}:{" "}
                                        {before.weightedLoad.toFixed(1)} →{" "}
                                        {l.weightedLoad.toFixed(1)} weighted load
                                      </Text>
                                    );
                                  })}
                                <Button
                                  title={busy ? "Sending…" : "Send request"}
                                  onPress={sendRequest}
                                  disabled={busy}
                                />
                              </View>
                            )}
                          </View>
                        )}
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          </>
        )}

        {tab === "swaps" && (
          <>
            {pendingToMe.length > 0 && (
              <View style={styles.card}>
                <Text style={styles.overline}>NEEDS YOUR DECISION</Text>
                <Text style={styles.sectionTitle}>Incoming handovers</Text>
                {pendingToMe.map((s) => (
                  <View key={s.id} style={styles.request}>
                    <Text style={styles.shiftTime}>
                      {formatDateTime(s.startsAt, me.timezone)} –{" "}
                      {formatTimeOnly(s.endsAt, me.timezone)}
                    </Text>
                    <Text style={styles.sub}>Requested by {s.fromName}</Text>
                    <View style={styles.actions}>
                      <View style={{ flex: 1 }}>
                        <Button
                          title="Accept"
                          onPress={() => respond(s.id, true)}
                          disabled={busy}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Button
                          title="Decline"
                          onPress={() => respond(s.id, false)}
                          disabled={busy}
                          secondary
                        />
                      </View>
                    </View>
                  </View>
                ))}
              </View>
            )}

            {pendingFromMe.length > 0 && (
              <View style={styles.card}>
                <Text style={styles.overline}>AWAITING RESPONSE</Text>
                <Text style={styles.sectionTitle}>Outgoing requests</Text>
                {pendingFromMe.map((s) => (
                  <View key={s.id} style={styles.teamRow}>
                    <View>
                      <Text style={styles.teamDate}>
                        {formatDateTime(s.startsAt, me.timezone)}
                      </Text>
                      <Text style={styles.sub}>Sent to {s.toName}</Text>
                    </View>
                    <Text style={[styles.badge, styles.badgeWarn]}>Pending</Text>
                  </View>
                ))}
              </View>
            )}

            <View style={styles.card}>
              <Text style={styles.overline}>HISTORY</Text>
              <Text style={styles.sectionTitle}>Past requests</Text>
              {resolvedSwaps.length === 0 &&
              pendingToMe.length === 0 &&
              pendingFromMe.length === 0 ? (
                <Text style={styles.empty}>
                  No swap requests yet. Open My Shifts to request a handover.
                </Text>
              ) : resolvedSwaps.length === 0 ? (
                <Text style={styles.empty}>No completed swaps yet.</Text>
              ) : (
                resolvedSwaps.map((s) => (
                  <View key={s.id} style={styles.teamRow}>
                    <View>
                      <Text style={styles.teamDate}>
                        {formatDateTime(s.startsAt, me.timezone)}
                      </Text>
                      <Text style={styles.sub}>
                        {s.fromName} → {s.toName}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.badge,
                        s.status === "accepted"
                          ? styles.badgeOk
                          : styles.badgeErr,
                      ]}
                    >
                      {s.status}
                    </Text>
                  </View>
                ))
              )}
            </View>
          </>
        )}

        {tab === "team" && (
          <View style={styles.card}>
            <Text style={styles.overline}>TEAM COVERAGE · {me.timezone}</Text>
            <Text style={styles.sectionTitle}>Monthly team rota</Text>

            {roster && (
              <View style={styles.filterRow}>
                {(
                  [
                    ["all", "All"],
                    ["mine", "Mine"],
                    ["unfilled", `Unfilled (${roster.unfilled})`],
                  ] as [TeamFilter, string][]
                ).map(([key, label]) => (
                  <TouchableOpacity
                    key={key}
                    style={[
                      styles.filterChip,
                      teamFilter === key && styles.filterChipActive,
                    ]}
                    onPress={() => setTeamFilter(key)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        teamFilter === key && styles.filterChipTextActive,
                      ]}
                    >
                      {label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {!roster ? (
              <Text style={styles.empty}>
                The team lead has not generated this month’s rota.
              </Text>
            ) : filteredTeamShifts.length === 0 ? (
              <Text style={styles.empty}>No shifts match this filter.</Text>
            ) : (
              filteredTeamShifts.map((s) => {
                const isMine = s.memberId === me.id;
                return (
                  <View
                    key={s.id}
                    style={[styles.teamRow, isMine && styles.teamRowMine]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.teamDate}>
                        {formatDateTime(s.startsAt, me.timezone)}
                      </Text>
                      <Text style={styles.sub}>
                        Until {formatDateTime(s.endsAt, me.timezone)}
                      </Text>
                    </View>
                    <View style={{ alignItems: "flex-end" }}>
                      <Text
                        style={[
                          styles.teamName,
                          !s.memberId && styles.open,
                        ]}
                      >
                        {memberName(s.memberId)}
                      </Text>
                      {isMine && (
                        <Text style={[styles.badge, styles.badgeOk]}>You</Text>
                      )}
                    </View>
                  </View>
                );
              })
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#f5f6f3" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  header: {
    backgroundColor: "#ffffff",
    borderBottomWidth: 1,
    borderBottomColor: "#dde4de",
    paddingHorizontal: 18,
    paddingTop: Platform.OS === "android" ? 16 : 8,
    paddingBottom: 12,
  },
  content: { padding: 16, paddingBottom: 48 },
  top: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  overline: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.4,
    color: "#134e43",
    marginBottom: 4,
  },
  heading: { fontSize: 24, fontWeight: "800", color: "#162420" },
  sub: { fontSize: 12, color: "#5f6f68", lineHeight: 18 },
  signOutBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: "#f2f5f2",
  },
  signOut: { color: "#134e43", fontSize: 12, fontWeight: "700" },
  monthBar: {
    backgroundColor: "#eef2ed",
    borderRadius: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginBottom: 10,
  },
  arrowBtn: { paddingHorizontal: 12, paddingVertical: 4 },
  arrow: { fontSize: 22, color: "#134e43", fontWeight: "700" },
  month: { fontSize: 14, fontWeight: "700", color: "#162420" },
  tabBar: {
    flexDirection: "row",
    backgroundColor: "#eef2ed",
    borderRadius: 9,
    padding: 3,
    gap: 4,
  },
  tabItem: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 7,
    alignItems: "center",
  },
  tabItemActive: {
    backgroundColor: "#ffffff",
  },
  tabText: { fontSize: 12, fontWeight: "600", color: "#5f6f68" },
  tabTextActive: { color: "#134e43", fontWeight: "700" },
  summaryRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 14,
  },
  summaryBox: {
    flex: 1,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#dde4de",
    borderRadius: 10,
    padding: 12,
  },
  summaryLabel: { fontSize: 11, color: "#5f6f68" },
  summaryVal: { fontSize: 20, fontWeight: "800", color: "#162420", marginTop: 4 },
  card: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#dde4de",
    borderRadius: 12,
    padding: 16,
    marginBottom: 14,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: "#162420",
    marginBottom: 12,
  },
  shift: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: "#edf1ed",
    paddingTop: 14,
    marginTop: 10,
  },
  accent: {
    width: 3,
    backgroundColor: "#134e43",
    borderRadius: 2,
    marginRight: 12,
  },
  shiftBody: { flex: 1 },
  shiftHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  shiftTime: { fontSize: 15, fontWeight: "700", color: "#162420" },
  badgeRow: { flexDirection: "row", gap: 6, marginTop: 6, flexWrap: "wrap" },
  badge: {
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 99,
    overflow: "hidden",
  },
  badgeWeekend: { backgroundColor: "#f3edf7", color: "#54336b" },
  badgeNight: { backgroundColor: "#eaf0f6", color: "#244a6e" },
  badgeWarn: { backgroundColor: "#fff8eb", color: "#8c5319" },
  badgeOk: { backgroundColor: "#eaf5ee", color: "#1d5d3f" },
  badgeErr: { backgroundColor: "#fff1ee", color: "#993022" },
  reason: { fontSize: 12, color: "#5f6f68", marginTop: 8, lineHeight: 17 },
  handoverToggle: {
    marginTop: 10,
    alignSelf: "flex-start",
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 7,
    backgroundColor: "#f2f5f2",
    borderWidth: 1,
    borderColor: "#d3ddd4",
  },
  handoverToggleText: { fontSize: 12, fontWeight: "700", color: "#134e43" },
  handoverPanel: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#edf1ed",
  },
  smallHeading: {
    fontSize: 11,
    fontWeight: "700",
    color: "#354741",
    marginBottom: 8,
  },
  chips: { marginBottom: 10 },
  chip: {
    backgroundColor: "#f2f5f2",
    borderWidth: 1,
    borderColor: "#d3ddd4",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    marginRight: 8,
  },
  chipActive: { backgroundColor: "#134e43", borderColor: "#134e43" },
  chipText: { fontSize: 12, fontWeight: "600", color: "#224b3f" },
  chipTextActive: { color: "#ffffff" },
  preview: {
    backgroundColor: "#f4f8f4",
    borderWidth: 1,
    borderColor: "#d5e2d7",
    padding: 12,
    borderRadius: 9,
    marginTop: 6,
    gap: 4,
  },
  previewTitle: { fontSize: 12, fontWeight: "800", color: "#134e43", marginBottom: 2 },
  previewLine: { fontSize: 12, color: "#354741", lineHeight: 17 },
  button: {
    backgroundColor: "#134e43",
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: "center",
    marginTop: 8,
  },
  buttonText: { color: "#fff", fontSize: 13, fontWeight: "700" },
  secondary: { backgroundColor: "#eef2ed" },
  secondaryText: { color: "#134e43" },
  disabled: { opacity: 0.5 },
  empty: { fontSize: 13, color: "#5f6f68", lineHeight: 19 },
  request: {
    borderTopWidth: 1,
    borderTopColor: "#edf1ed",
    paddingTop: 12,
    marginTop: 6,
  },
  actions: { flexDirection: "row", gap: 10, marginTop: 4 },
  filterRow: { flexDirection: "row", gap: 8, marginBottom: 12 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: "#f2f5f2",
    borderWidth: 1,
    borderColor: "#dde4de",
  },
  filterChipActive: { backgroundColor: "#134e43", borderColor: "#134e43" },
  filterChipText: { fontSize: 12, fontWeight: "600", color: "#5f6f68" },
  filterChipTextActive: { color: "#ffffff" },
  teamRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: "#edf1ed",
    paddingVertical: 11,
    gap: 12,
  },
  teamRowMine: { backgroundColor: "#f4faf6", marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 8 },
  teamDate: { fontSize: 13, fontWeight: "700", color: "#162420" },
  teamName: {
    fontSize: 13,
    fontWeight: "700",
    color: "#134e43",
    textAlign: "right",
  },
  open: { color: "#9a5018" },
  error: {
    color: "#993022",
    backgroundColor: "#fff1ee",
    borderWidth: 1,
    borderColor: "#f1c8bf",
    padding: 10,
    borderRadius: 8,
    marginBottom: 10,
    fontSize: 12,
  },
  login: { flex: 1, backgroundColor: "#f5f6f3" },
  loginInner: { flex: 1 },
  loginBrand: {
    backgroundColor: "#0f3a32",
    padding: 28,
    paddingTop: Platform.OS === "android" ? 56 : 44,
    paddingBottom: 34,
  },
  logoBox: {
    width: 40,
    height: 40,
    backgroundColor: "#d8e9aa",
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  logo: {
    color: "#0f3a32",
    fontSize: 22,
    fontWeight: "900",
  },
  loginTitle: { fontSize: 36, fontWeight: "900", color: "#fff", marginTop: 18 },
  loginSub: { fontSize: 15, color: "#bfd6cd", marginTop: 4 },
  loginForm: { padding: 24 },
  fieldLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#354741",
    marginBottom: 6,
  },
  input: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#c8d3ca",
    borderRadius: 8,
    height: 45,
    paddingHorizontal: 13,
    marginBottom: 14,
    fontSize: 14,
    color: "#162420",
  },
  passwordRow: {
    position: "relative",
    justifyContent: "center",
  },
  passwordInput: {
    paddingRight: 60,
  },
  showBtn: {
    position: "absolute",
    right: 10,
    top: 10,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  showBtnText: { fontSize: 12, fontWeight: "700", color: "#5f6f68" },
});
