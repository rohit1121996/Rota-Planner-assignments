import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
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
type Shift = Rota["shifts"][number];
type Me = Awaited<ReturnType<ReturnType<typeof client>["auth"]["me"]["query"]>>;
type Swap = Awaited<
  ReturnType<ReturnType<typeof client>["swaps"]["list"]["query"]>
>[number];

type MobileTab = "shifts" | "team" | "swaps";
type TeamView = "list" | "grid";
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

function formatDateShort(iso: string, zone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    weekday: "short",
    day: "numeric",
    month: "short",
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

function dayInZone(iso: string, month: string, zone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
  if (!parts.startsWith(month)) return null;
  return Number(parts.slice(8, 10));
}

function daysInMonth(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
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

function spreadOf(loads: { shifts: number }[]) {
  if (!loads.length) return 0;
  const counts = loads.map((l) => l.shifts);
  return (Math.max(...counts) - Math.min(...counts)) / 2;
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
  const [teamView, setTeamView] = useState<TeamView>("list");
  const [teamFilter, setTeamFilter] = useState<TeamFilter>("all");
  const [selectedTeamDay, setSelectedTeamDay] = useState(today.getDate());
  const [month, setMonth] = useState(monthNow);
  const [roster, setRoster] = useState<Rota | null>(null);
  const [swaps, setSwaps] = useState<Swap[]>([]);

  // Swap Impact Preview Bottom Sheet state
  const [sheetShift, setSheetShift] = useState<Shift | null>(null);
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

  function openSwapSheet(shift: Shift) {
    setSheetShift(shift);
    setRecipient(null);
    setPreview(null);
    setPreviewError("");
  }

  async function chooseRecipient(toMemberId: string) {
    if (!sheetShift) return;
    setRecipient(toMemberId);
    setPreview(null);
    setPreviewError("");
    setPreviewBusy(true);
    try {
      setPreview(
        await api.swaps.preview.query({ shiftId: sheetShift.id, toMemberId }),
      );
    } catch (e) {
      setPreviewError(
        e instanceof Error ? e.message : "This handover is unavailable",
      );
    } finally {
      setPreviewBusy(false);
    }
  }

  async function sendRequest() {
    if (!sheetShift || !recipient) return;
    setBusy(true);
    setPreviewError("");
    try {
      await api.swaps.request.mutate({
        shiftId: sheetShift.id,
        toMemberId: recipient,
      });
      setSheetShift(null);
      setRecipient(null);
      setPreview(null);
      await load(month);
      setTab("swaps");
      Alert.alert(
        "Request sent",
        "Requires the other engineer's acceptance before the rota updates.",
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
        <ActivityIndicator color="#18181b" size="large" />
      </SafeAreaView>
    );
  }

  // Mobile / 01 Sign-In
  if (!token || !me) {
    return (
      <SafeAreaView style={styles.login}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.loginInner}
        >
          <View style={styles.loginCard}>
            <View style={styles.brandRow}>
              <View style={styles.logoBox}>
                <Text style={styles.logo}>R</Text>
              </View>
              <Text style={styles.loginEyebrow}>ENGINEER APP · EXPO</Text>
            </View>
            <Text style={styles.loginTitle}>Sign in to Rota</Text>
            <Text style={styles.loginSub}>
              View upcoming shifts in your local time and request peer swaps.
            </Text>

            <Text style={styles.fieldLabel}>Email</Text>
            <TextInput
              style={styles.input}
              placeholder="engineer@example.com"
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
              title={busy ? "Signing in…" : "Sign In"}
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
    roster?.members.filter((m) => m.role === "engineer" && m.active && m.id !== me.id) ??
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

  const totalDays = daysInMonth(month);
  const firstWeekday = (new Date(`${month}-01T12:00:00Z`).getUTCDay() + 6) % 7;
  const selectedDayShifts = filteredTeamShifts.filter(
    (s) => dayInZone(s.startsAt, month, me.timezone) === selectedTeamDay,
  );
  const nextShift = ownShifts[0];

  const myPreviewBefore = preview?.before.find((b) => b.memberId === me.id);
  const myPreviewAfter = preview?.after.find((a) => a.memberId === me.id);
  const targetPreviewBefore = preview?.before.find(
    (b) => b.memberId === recipient,
  );
  const targetPreviewAfter = preview?.after.find(
    (a) => a.memberId === recipient,
  );
  const targetName =
    otherEngineers.find((e) => e.id === recipient)?.name || "Teammate";

  return (
    <SafeAreaView style={styles.root}>
      {/* Sticky Header */}
      <View style={styles.header}>
        <View style={styles.top}>
          <View>
            <Text style={styles.overline}>
              {me.name} · {me.timezone}
            </Text>
            <Text style={styles.heading}>Rota</Text>
          </View>
          <TouchableOpacity onPress={signOut} style={styles.signOutBtn}>
            <Text style={styles.signOut}>Sign out</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.monthBar}>
          <TouchableOpacity
            onPress={() => {
              setMonth(changeMonth(month, -1));
              setSelectedTeamDay(1);
            }}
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
            onPress={() => {
              setMonth(changeMonth(month, 1));
              setSelectedTeamDay(1);
            }}
            style={styles.arrowBtn}
          >
            <Text style={styles.arrow}>›</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Main Scrollable Content */}
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#18181b"
          />
        }
      >
        {!!error && <Text style={styles.error}>{error}</Text>}

        {/* MOBILE / 02 MY SHIFTS */}
        {tab === "shifts" && (
          <>
            <View style={styles.summaryRow}>
              <View style={styles.summaryBox}>
                <Text style={styles.summaryLabel}>This Month</Text>
                <Text style={styles.summaryVal}>
                  {myLoad?.shifts ?? 0} shifts ({myLoad?.weekendShifts ?? 0}{" "}
                  wknd)
                </Text>
              </View>
              <View style={styles.summaryBox}>
                <Text style={styles.summaryLabel}>Next Shift</Text>
                <Text style={styles.summaryVal}>
                  {nextShift
                    ? formatDateShort(nextShift.startsAt, me.timezone)
                    : "None"}
                </Text>
              </View>
            </View>

            {ownShifts.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.empty}>
                  {roster
                    ? "No upcoming shifts assigned to you for this month."
                    : "The team lead has not generated this month’s rota yet."}
                </Text>
              </View>
            ) : (
              ownShifts.map((s) => {
                const isPending = pendingShiftIds.has(s.id);
                const weekend = isLocalWeekend(s.startsAt, me.timezone);
                const night = isLocalNight(s.startsAt, s.endsAt, me.timezone);
                return (
                  <View key={s.id} style={styles.card}>
                    <View style={styles.shiftHeaderRow}>
                      <Text style={styles.shiftDate}>
                        {formatDateShort(s.startsAt, me.timezone)}
                      </Text>
                      <View style={styles.badgeRow}>
                        {night && (
                          <Text style={[styles.badge, styles.badgeNight]}>
                            Night
                          </Text>
                        )}
                        {weekend && (
                          <Text style={[styles.badge, styles.badgeNeutral]}>
                            Weekend
                          </Text>
                        )}
                        {!night && !weekend && (
                          <Text style={[styles.badge, styles.badgeNeutral]}>
                            Day · Primary
                          </Text>
                        )}
                        {isPending && (
                          <Text style={[styles.badge, styles.badgeWarn]}>
                            Swap pending
                          </Text>
                        )}
                      </View>
                    </View>

                    <Text style={styles.shiftWindow}>
                      {formatTimeOnly(s.startsAt, me.timezone)}–
                      {formatTimeOnly(s.endsAt, me.timezone)}{" "}
                      <Text style={styles.shiftWindowSub}>(Local)</Text>
                    </Text>

                    <Text style={styles.utcText}>
                      {formatTimeOnly(s.startsAt, "UTC")}–
                      {formatTimeOnly(s.endsAt, "UTC")} UTC
                    </Text>

                    <Text style={styles.reason}>{s.reason}</Text>

                    {!isPending && (
                      <TouchableOpacity
                        style={styles.swapBtn}
                        onPress={() => openSwapSheet(s)}
                      >
                        <Text style={styles.swapBtnText}>
                          Request Swap (Preview Impact)
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })
            )}
          </>
        )}

        {/* MOBILE / 03 TEAM ROTA */}
        {tab === "team" && (
          <View style={styles.card}>
            <View style={styles.teamHeaderRow}>
              <View>
                <Text style={styles.overline}>TEAM ROTA</Text>
                <Text style={styles.sectionTitle}>
                  Local TZ ({me.timezone})
                </Text>
              </View>
              <View style={styles.viewToggle}>
                <TouchableOpacity
                  style={[
                    styles.viewToggleBtn,
                    teamView === "list" && styles.viewToggleBtnActive,
                  ]}
                  onPress={() => setTeamView("list")}
                >
                  <Text
                    style={[
                      styles.viewToggleText,
                      teamView === "list" && styles.viewToggleTextActive,
                    ]}
                  >
                    List
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.viewToggleBtn,
                    teamView === "grid" && styles.viewToggleBtnActive,
                  ]}
                  onPress={() => setTeamView("grid")}
                >
                  <Text
                    style={[
                      styles.viewToggleText,
                      teamView === "grid" && styles.viewToggleTextActive,
                    ]}
                  >
                    Grid
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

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
            ) : teamView === "grid" ? (
              <View>
                <View style={styles.gridWrap}>
                  {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(
                    (label) => (
                      <Text key={label} style={styles.gridWeekday}>
                        {label}
                      </Text>
                    ),
                  )}
                  {Array.from({ length: firstWeekday }, (_, i) => (
                    <View key={`blank-${i}`} style={styles.gridBlank} />
                  ))}
                  {Array.from({ length: totalDays }, (_, i) => {
                    const d = i + 1;
                    const dayShifts = filteredTeamShifts.filter(
                      (s) => dayInZone(s.startsAt, month, me.timezone) === d,
                    );
                    const hasMine = dayShifts.some((s) => s.memberId === me.id);
                    const hasGap = dayShifts.some((s) => !s.memberId);
                    return (
                      <TouchableOpacity
                        key={d}
                        accessibilityRole="button"
                        accessibilityLabel={`${month}-${String(d).padStart(2, "0")}, ${dayShifts.length} shifts`}
                        onPress={() => setSelectedTeamDay(d)}
                        style={[
                          styles.gridCell,
                          hasMine && styles.gridCellMine,
                          hasGap && !hasMine && styles.gridCellGap,
                          selectedTeamDay === d && styles.gridCellSelected,
                        ]}
                      >
                        <Text
                          style={[
                            styles.gridCellText,
                            hasMine && styles.gridCellTextMine,
                          ]}
                        >
                          {d}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text style={styles.gridLegend}>
                  Dark: your shift · Amber: unfilled · White: team shift
                </Text>
                <Text style={styles.gridDayTitle}>
                  {new Date(`${month}-${String(selectedTeamDay).padStart(2, "0")}T12:00:00Z`).toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}
                </Text>
                {selectedDayShifts.length === 0 ? (
                  <Text style={styles.empty}>No shifts match this day and filter.</Text>
                ) : (
                  selectedDayShifts.map((s) => (
                    <View key={s.id} style={styles.teamRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.teamDate}>
                          {formatDateTime(s.startsAt, me.timezone)}
                        </Text>
                        <Text style={styles.sub}>
                          Until {formatDateTime(s.endsAt, me.timezone)}
                        </Text>
                      </View>
                      <Text style={[styles.teamName, !s.memberId && styles.open]}>
                        {memberName(s.memberId)}
                      </Text>
                    </View>
                  ))
                )}
              </View>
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
                        style={[styles.teamName, !s.memberId && styles.open]}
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

        {/* MOBILE / 04 SWAPS INBOX */}
        {tab === "swaps" && (
          <>
            {pendingToMe.length > 0 && (
              <View style={styles.card}>
                <Text style={styles.overline}>NEEDS YOUR DECISION</Text>
                <Text style={styles.sectionTitle}>Incoming Swaps</Text>
                {pendingToMe.map((s) => (
                  <View key={s.id} style={styles.request}>
                    <Text style={styles.shiftDate}>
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
                <Text style={styles.sectionTitle}>Outgoing Requests</Text>
                {pendingFromMe.map((s) => (
                  <View key={s.id} style={styles.teamRow}>
                    <View>
                      <Text style={styles.teamDate}>
                        {formatDateTime(s.startsAt, me.timezone)}
                      </Text>
                      <Text style={styles.sub}>Sent to {s.toName}</Text>
                    </View>
                    <Text style={[styles.badge, styles.badgeWarn]}>
                      Pending
                    </Text>
                  </View>
                ))}
              </View>
            )}

            <View style={styles.card}>
              <Text style={styles.overline}>HISTORY</Text>
              <Text style={styles.sectionTitle}>Resolved Swaps</Text>
              {resolvedSwaps.length === 0 &&
              pendingToMe.length === 0 &&
              pendingFromMe.length === 0 ? (
                <Text style={styles.empty}>
                  No swap requests yet. Open My Shifts to preview and request a
                  swap.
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
                      {s.resolutionMode && (
                        <Text style={styles.sub}>
                          {s.resolutionMode === "lead" ? "Lead override" : "Peer decision"}
                          {s.resolutionActorName ? ` by ${s.resolutionActorName}` : ""}
                        </Text>
                      )}
                      {!!s.resolutionReason && (
                        <Text style={styles.sub}>Reason: {s.resolutionReason}</Text>
                      )}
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
      </ScrollView>

      {/* Bottom Tab Bar */}
      <View style={styles.bottomTabs}>
        <TouchableOpacity
          style={styles.bottomTab}
          onPress={() => setTab("shifts")}
        >
          <Text
            style={[
              styles.bottomTabText,
              tab === "shifts" && styles.bottomTabTextActive,
            ]}
          >
            My Shifts ({ownShifts.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.bottomTab}
          onPress={() => setTab("team")}
        >
          <Text
            style={[
              styles.bottomTabText,
              tab === "team" && styles.bottomTabTextActive,
            ]}
          >
            Team Rota
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.bottomTab}
          onPress={() => setTab("swaps")}
        >
          <Text
            style={[
              styles.bottomTabText,
              tab === "swaps" && styles.bottomTabTextActive,
            ]}
          >
            Swaps{pendingToMe.length > 0 ? ` (${pendingToMe.length})` : ""}
          </Text>
        </TouchableOpacity>
      </View>

      {/* SWAP IMPACT PREVIEW BOTTOM SHEET */}
      <Modal
        visible={Boolean(sheetShift)}
        transparent
        animationType="slide"
        onRequestClose={() => setSheetShift(null)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.sheetHead}>
              <View>
                <Text style={styles.overline}>DRY-RUN IMPACT GATE</Text>
                <Text style={styles.sheetTitle}>Swap Impact Preview</Text>
                {sheetShift && (
                  <Text style={styles.sub}>
                    {formatDateTime(sheetShift.startsAt, me.timezone)} –{" "}
                    {formatTimeOnly(sheetShift.endsAt, me.timezone)}
                  </Text>
                )}
              </View>
              <TouchableOpacity
                onPress={() => setSheetShift(null)}
                style={styles.closeBtn}
              >
                <Text style={styles.closeBtnText}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.smallHeading}>Select teammate:</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.chips}
            >
              {otherEngineers.map((m) => (
                <TouchableOpacity
                  key={m.id}
                  style={[styles.chip, recipient === m.id && styles.chipActive]}
                  onPress={() => chooseRecipient(m.id)}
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
                color="#18181b"
                style={{ marginVertical: 14 }}
              />
            )}

            {!!previewError && <Text style={styles.error}>{previewError}</Text>}

            {preview &&
              myPreviewBefore &&
              myPreviewAfter &&
              targetPreviewBefore &&
              targetPreviewAfter && (
                <View style={{ gap: 10 }}>
                  <View style={styles.coverageOkBanner}>
                    <Text style={styles.coverageOkText}>
                      Open coverage: {preview.coverage.before} →{" "}
                      {preview.coverage.after}
                    </Text>
                    <Text style={styles.coverageOkSub}>
                      {preview.coverage.after === 0
                        ? "100% Maintained"
                        : `${preview.coverage.after} open`}
                    </Text>
                  </View>

                  <View style={styles.impactTable}>
                    <View style={[styles.impactRow, styles.impactHeader]}>
                      <Text
                        style={[
                          styles.impactCell,
                          styles.impactHeadText,
                          { flex: 1.4 },
                        ]}
                      >
                        Metric
                      </Text>
                      <Text style={[styles.impactCell, styles.impactHeadText]}>
                        Before
                      </Text>
                      <Text style={[styles.impactCell, styles.impactHeadText]}>
                        After
                      </Text>
                    </View>
                    <View style={styles.impactRow}>
                      <Text style={[styles.impactCell, { flex: 1.4 }]}>
                        My load
                      </Text>
                      <Text style={styles.impactCell}>
                        {myPreviewBefore.weightedLoad.toFixed(1)}
                      </Text>
                      <Text style={[styles.impactCell, styles.impactBold]}>
                        {myPreviewAfter.weightedLoad.toFixed(1)}
                      </Text>
                    </View>
                    <View style={styles.impactRow}>
                      <Text style={[styles.impactCell, { flex: 1.4 }]}>
                        {targetName}
                      </Text>
                      <Text style={styles.impactCell}>
                        {targetPreviewBefore.weightedLoad.toFixed(1)}
                      </Text>
                      <Text style={[styles.impactCell, styles.impactBold]}>
                        {targetPreviewAfter.weightedLoad.toFixed(1)}
                      </Text>
                    </View>
                    <View style={styles.impactRow}>
                      <Text style={[styles.impactCell, { flex: 1.4 }]}>
                        Team spread
                      </Text>
                      <Text style={styles.impactCell}>
                        ±{spreadOf(preview.before).toFixed(1)}
                      </Text>
                      <Text style={[styles.impactCell, styles.impactBold]}>
                        ±{spreadOf(preview.after).toFixed(1)}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.sub}>
                    ✓ Local holiday &amp; 11h rest rule verified. Requires{" "}
                    {targetName}’s acceptance.
                  </Text>
                </View>
              )}

            <View style={styles.actions}>
              <View style={{ flex: 1 }}>
                <Button
                  title="Cancel"
                  onPress={() => setSheetShift(null)}
                  secondary
                />
              </View>
              <View style={{ flex: 1 }}>
                <Button
                  title={busy ? "Sending…" : "Send Request"}
                  onPress={sendRequest}
                  disabled={busy || !preview}
                />
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#fafafa" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  header: {
    backgroundColor: "#ffffff",
    borderBottomWidth: 1,
    borderBottomColor: "#e4e4e7",
    paddingHorizontal: 16,
    paddingTop: Platform.OS === "android" ? 14 : 6,
    paddingBottom: 12,
  },
  content: { padding: 14, paddingBottom: 28 },
  top: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  overline: {
    fontSize: 10,
    fontWeight: "600",
    letterSpacing: 0.8,
    color: "#71717a",
    textTransform: "uppercase",
    marginBottom: 2,
  },
  heading: { fontSize: 20, fontWeight: "700", color: "#18181b" },
  sub: { fontSize: 12, color: "#71717a", lineHeight: 17 },
  signOutBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#e4e4e7",
    backgroundColor: "#ffffff",
  },
  signOut: { color: "#52525b", fontSize: 11, fontWeight: "600" },
  monthBar: {
    backgroundColor: "#f4f4f5",
    borderRadius: 8,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  arrowBtn: { paddingHorizontal: 12, paddingVertical: 2 },
  arrow: { fontSize: 20, color: "#18181b", fontWeight: "600" },
  month: { fontSize: 13, fontWeight: "600", color: "#18181b" },
  summaryRow: { flexDirection: "row", gap: 10, marginBottom: 12 },
  summaryBox: {
    flex: 1,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#e4e4e7",
    borderRadius: 8,
    padding: 12,
  },
  summaryLabel: { fontSize: 10, color: "#71717a" },
  summaryVal: {
    fontSize: 14,
    fontWeight: "700",
    color: "#18181b",
    marginTop: 3,
  },
  card: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#e4e4e7",
    borderRadius: 10,
    padding: 14,
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#18181b",
    marginBottom: 10,
  },
  shiftHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  shiftDate: { fontSize: 13, fontWeight: "700", color: "#18181b" },
  shiftWindow: { fontSize: 15, fontWeight: "700", color: "#18181b" },
  shiftWindowSub: { fontSize: 12, fontWeight: "400", color: "#71717a" },
  utcText: { fontSize: 11, color: "#71717a", marginTop: 2 },
  reason: { fontSize: 11, color: "#52525b", marginTop: 8, lineHeight: 16 },
  swapBtn: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: "#d4d4d8",
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: "center",
    backgroundColor: "#ffffff",
  },
  swapBtnText: { fontSize: 12, fontWeight: "600", color: "#18181b" },
  badgeRow: { flexDirection: "row", gap: 4, flexWrap: "wrap" },
  badge: {
    fontSize: 10,
    fontWeight: "600",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
    overflow: "hidden",
  },
  badgeNeutral: { backgroundColor: "#f4f4f5", color: "#52525b" },
  badgeNight: { backgroundColor: "#fff1f2", color: "#9f1239" },
  badgeWarn: { backgroundColor: "#fffbeb", color: "#92400e" },
  badgeOk: { backgroundColor: "#ecfdf5", color: "#065f46" },
  badgeErr: { backgroundColor: "#fff1f2", color: "#9f1239" },
  teamHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 8,
  },
  viewToggle: {
    flexDirection: "row",
    backgroundColor: "#f4f4f5",
    borderRadius: 6,
    padding: 2,
    borderWidth: 1,
    borderColor: "#e4e4e7",
  },
  viewToggleBtn: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 4 },
  viewToggleBtnActive: { backgroundColor: "#ffffff" },
  viewToggleText: { fontSize: 11, color: "#71717a", fontWeight: "500" },
  viewToggleTextActive: { color: "#18181b", fontWeight: "600" },
  filterRow: { flexDirection: "row", gap: 6, marginBottom: 12 },
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: "#f4f4f5",
  },
  filterChipActive: { backgroundColor: "#18181b" },
  filterChipText: { fontSize: 11, fontWeight: "500", color: "#52525b" },
  filterChipTextActive: { color: "#ffffff" },
  gridWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  gridWeekday: { width: "12.5%", textAlign: "center", fontSize: 10, fontWeight: "600", color: "#71717a", paddingVertical: 3 },
  gridBlank: { width: "12.5%", aspectRatio: 1 },
  gridCell: {
    width: "12.5%",
    aspectRatio: 1,
    borderWidth: 1,
    borderColor: "#e4e4e7",
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#ffffff",
  },
  gridCellMine: { backgroundColor: "#18181b", borderColor: "#18181b" },
  gridCellGap: { backgroundColor: "#fffbeb", borderColor: "#fde68a" },
  gridCellSelected: { borderColor: "#2563eb", borderWidth: 2 },
  gridCellText: { fontSize: 11, fontWeight: "600", color: "#18181b" },
  gridCellTextMine: { color: "#ffffff" },
  gridLegend: { marginTop: 10, fontSize: 10, color: "#71717a" },
  gridDayTitle: { marginTop: 16, marginBottom: 4, fontSize: 13, fontWeight: "700", color: "#18181b" },
  teamRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: "#f4f4f5",
    paddingVertical: 10,
    gap: 10,
  },
  teamRowMine: {
    backgroundColor: "#fafafa",
    marginHorizontal: -6,
    paddingHorizontal: 6,
    borderRadius: 6,
  },
  teamDate: { fontSize: 12, fontWeight: "600", color: "#18181b" },
  teamName: {
    fontSize: 12,
    fontWeight: "600",
    color: "#18181b",
    textAlign: "right",
  },
  open: { color: "#92400e" },
  request: {
    borderTopWidth: 1,
    borderTopColor: "#f4f4f5",
    paddingTop: 10,
    marginTop: 6,
  },
  actions: { flexDirection: "row", gap: 8, marginTop: 8 },
  button: {
    backgroundColor: "#18181b",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
    marginTop: 6,
  },
  buttonText: { color: "#ffffff", fontSize: 12, fontWeight: "600" },
  secondary: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#d4d4d8",
  },
  secondaryText: { color: "#18181b" },
  disabled: { opacity: 0.5 },
  empty: { fontSize: 12, color: "#71717a", lineHeight: 18 },
  error: {
    color: "#9f1239",
    backgroundColor: "#fff1f2",
    borderWidth: 1,
    borderColor: "#fecdd3",
    padding: 10,
    borderRadius: 8,
    marginBottom: 10,
    fontSize: 12,
  },
  bottomTabs: {
    flexDirection: "row",
    backgroundColor: "#ffffff",
    borderTopWidth: 1,
    borderTopColor: "#e4e4e7",
    paddingVertical: 10,
    paddingHorizontal: 8,
  },
  bottomTab: { flex: 1, alignItems: "center", paddingVertical: 4 },
  bottomTabText: { fontSize: 12, color: "#71717a", fontWeight: "500" },
  bottomTabTextActive: { color: "#18181b", fontWeight: "700" },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(9, 9, 11, 0.4)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 18,
    gap: 10,
  },
  sheetHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    borderBottomWidth: 1,
    borderBottomColor: "#e4e4e7",
    paddingBottom: 10,
  },
  sheetTitle: { fontSize: 16, fontWeight: "700", color: "#18181b" },
  closeBtn: {
    borderWidth: 1,
    borderColor: "#e4e4e7",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  closeBtnText: { fontSize: 12, color: "#52525b" },
  smallHeading: { fontSize: 11, fontWeight: "600", color: "#52525b" },
  chips: { maxHeight: 40 },
  chip: {
    backgroundColor: "#f4f4f5",
    borderWidth: 1,
    borderColor: "#e4e4e7",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
    marginRight: 8,
  },
  chipActive: { backgroundColor: "#18181b", borderColor: "#18181b" },
  chipText: { fontSize: 12, fontWeight: "500", color: "#18181b" },
  chipTextActive: { color: "#ffffff" },
  coverageOkBanner: {
    backgroundColor: "#ecfdf5",
    borderWidth: 1,
    borderColor: "#a7f3d0",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  coverageOkText: { fontSize: 12, fontWeight: "600", color: "#065f46" },
  coverageOkSub: { fontSize: 11, color: "#065f46" },
  impactTable: {
    borderWidth: 1,
    borderColor: "#e4e4e7",
    borderRadius: 8,
    overflow: "hidden",
  },
  impactRow: {
    flexDirection: "row",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderTopWidth: 1,
    borderTopColor: "#f4f4f5",
  },
  impactHeader: { backgroundColor: "#fafafa", borderTopWidth: 0 },
  impactHeadText: { color: "#71717a", fontWeight: "600" },
  impactCell: { flex: 1, fontSize: 12, color: "#18181b" },
  impactBold: { fontWeight: "700" },
  login: { flex: 1, backgroundColor: "#fafafa" },
  loginInner: { flex: 1, justifyContent: "center", padding: 20 },
  loginCard: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#e4e4e7",
    borderRadius: 12,
    padding: 20,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 10,
  },
  logoBox: {
    width: 28,
    height: 28,
    backgroundColor: "#18181b",
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  logo: { color: "#ffffff", fontSize: 13, fontWeight: "700" },
  loginEyebrow: {
    fontSize: 10,
    fontWeight: "600",
    letterSpacing: 0.8,
    color: "#71717a",
  },
  loginTitle: { fontSize: 20, fontWeight: "700", color: "#18181b" },
  loginSub: {
    fontSize: 12,
    color: "#71717a",
    marginTop: 4,
    marginBottom: 16,
    lineHeight: 17,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: "500",
    color: "#52525b",
    marginBottom: 5,
  },
  input: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#d4d4d8",
    borderRadius: 6,
    height: 40,
    paddingHorizontal: 12,
    marginBottom: 12,
    fontSize: 13,
    color: "#18181b",
  },
  passwordRow: { position: "relative", justifyContent: "center" },
  passwordInput: { paddingRight: 54 },
  showBtn: {
    position: "absolute",
    right: 10,
    top: 8,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  showBtnText: { fontSize: 11, fontWeight: "600", color: "#71717a" },
});
