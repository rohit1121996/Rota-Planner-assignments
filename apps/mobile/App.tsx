import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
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
const monthNow = new Date().toISOString().slice(0, 7);
type Rota = NonNullable<
  Awaited<ReturnType<ReturnType<typeof client>["rota"]["get"]["query"]>>
>;
type Me = Awaited<ReturnType<ReturnType<typeof client>["auth"]["me"]["query"]>>;
type Swap = Awaited<
  ReturnType<ReturnType<typeof client>["swaps"]["list"]["query"]>
>[number];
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
function format(iso: string, zone: string) {
  return new Intl.DateTimeFormat("en", {
    timeZone: zone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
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
  const [month, setMonth] = useState(monthNow);
  const [roster, setRoster] = useState<Rota | null>(null);
  const [swaps, setSwaps] = useState<Swap[]>([]);
  const [recipient, setRecipient] = useState<string | null>(null);
  const [selectedShift, setSelectedShift] = useState<string | null>(null);
  const [preview, setPreview] = useState<Awaited<
    ReturnType<ReturnType<typeof client>["swaps"]["preview"]["query"]>
  > | null>(null);
  const [loading, setLoading] = useState(true);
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
    SecureStore.getItemAsync("rota_token")
      .then(async (saved) => {
        if (saved) {
          setToken(saved);
          try {
            await load(month, client(saved));
          } catch {
            await SecureStore.deleteItemAsync("rota_token");
            setToken(null);
          }
        }
      })
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    if (token) load(month).catch((e) => setError(e.message));
  }, [month]);
  async function signIn() {
    setBusy(true);
    setError("");
    try {
      const result = await client().auth.mobileLogin.mutate({
        email,
        password,
      });
      await SecureStore.setItemAsync("rota_token", result.token);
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
    await SecureStore.deleteItemAsync("rota_token");
    setToken(null);
    setMe(null);
    setRoster(null);
  }
  async function chooseRecipient(shiftId: string, toMemberId: string) {
    setSelectedShift(shiftId);
    setRecipient(toMemberId);
    setPreview(null);
    setBusy(true);
    setError("");
    try {
      setPreview(await api.swaps.preview.query({ shiftId, toMemberId }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "This handover is unavailable");
    } finally {
      setBusy(false);
    }
  }
  async function sendRequest() {
    if (!selectedShift || !recipient) return;
    setBusy(true);
    setError("");
    try {
      await api.swaps.request.mutate({
        shiftId: selectedShift,
        toMemberId: recipient,
      });
      setSelectedShift(null);
      setRecipient(null);
      setPreview(null);
      await load(month);
      Alert.alert(
        "Request sent",
        "The other engineer must accept before the shift changes.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not request swap");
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
  if (loading)
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator color="#165c4e" />
      </SafeAreaView>
    );
  if (!token || !me)
    return (
      <SafeAreaView style={styles.login}>
        <View style={styles.loginBrand}>
          <Text style={styles.logo}>R</Text>
          <Text style={styles.loginTitle}>Rota</Text>
          <Text style={styles.loginSub}>
            Your on-call shifts, in your time.
          </Text>
        </View>
        <View style={styles.loginForm}>
          <Text style={styles.sectionTitle}>Engineer sign in</Text>
          <TextInput
            style={styles.input}
            placeholder="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
          />
          <TextInput
            style={styles.input}
            placeholder="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
          />
          {!!error && <Text style={styles.error}>{error}</Text>}
          <Button
            title={busy ? "Signing in…" : "Sign in"}
            onPress={signIn}
            disabled={busy}
          />
        </View>
      </SafeAreaView>
    );
  const own =
    roster?.shifts.filter(
      (s) => s.memberId === me.id && new Date(s.endsAt).getTime() >= Date.now(),
    ) ?? [];
  const members =
    roster?.members.filter((m) => m.role === "engineer" && m.id !== me.id) ??
    [];
  const memberName = (id: string | null) =>
    roster?.members.find((m) => m.id === id)?.name || "Unfilled";
  const pendingToMe = swaps.filter(
    (s) => s.toUserId === me.id && s.status === "pending",
  );
  const pendingFromMe = swaps.filter(
    (s) => s.fromUserId === me.id && s.status === "pending",
  );
  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.top}>
          <View>
            <Text style={styles.overline}>ON-CALL / ENGINEER</Text>
            <Text style={styles.heading}>Hello, {me.name.split(" ")[0]}</Text>
            <Text style={styles.sub}>Times shown in {me.timezone}</Text>
          </View>
          <TouchableOpacity onPress={signOut}>
            <Text style={styles.signOut}>Sign out</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.monthBar}>
          <TouchableOpacity onPress={() => setMonth(changeMonth(month, -1))}>
            <Text style={styles.arrow}>‹</Text>
          </TouchableOpacity>
          <Text style={styles.month}>
            {new Date(`${month}-01T12:00:00Z`).toLocaleDateString("en", {
              month: "long",
              year: "numeric",
              timeZone: "UTC",
            })}
          </Text>
          <TouchableOpacity onPress={() => setMonth(changeMonth(month, 1))}>
            <Text style={styles.arrow}>›</Text>
          </TouchableOpacity>
        </View>
        {!!error && <Text style={styles.error}>{error}</Text>}
        <View style={styles.card}>
          <Text style={styles.overline}>YOUR COVERAGE</Text>
          <Text style={styles.sectionTitle}>Upcoming shifts</Text>
          {own.length ? (
            own.map((s) => (
              <View key={s.id} style={styles.shift}>
                <View style={styles.accent} />
                <View style={styles.shiftBody}>
                  <Text style={styles.shiftTime}>
                    {format(s.startsAt, me.timezone)}
                  </Text>
                  <Text style={styles.sub}>
                    Until {format(s.endsAt, me.timezone)}
                  </Text>
                  <Text style={styles.reason}>{s.reason}</Text>
                  <Text style={styles.smallHeading}>Request a handover</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.chips}
                  >
                    {members.map((m) => (
                      <TouchableOpacity
                        key={m.id}
                        style={[
                          styles.chip,
                          selectedShift === s.id &&
                            recipient === m.id &&
                            styles.chipActive,
                        ]}
                        onPress={() => chooseRecipient(s.id, m.id)}
                      >
                        <Text style={styles.chipText}>{m.name}</Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                  {selectedShift === s.id && preview && (
                    <View style={styles.preview}>
                      <Text style={styles.previewTitle}>
                        Effect before sending
                      </Text>
                      <Text style={styles.sub}>
                        Open shifts: {preview.coverage.before} →{" "}
                        {preview.coverage.after}
                      </Text>
                      {preview.after
                        .filter(
                          (l) =>
                            l.memberId === me.id || l.memberId === recipient,
                        )
                        .map((l) => {
                          const before = preview.before.find(
                            (x) => x.memberId === l.memberId,
                          )!;
                          return (
                            <Text key={l.memberId} style={styles.sub}>
                              {l.name}: weighted load{" "}
                              {before.weightedLoad.toFixed(1)} →{" "}
                              {l.weightedLoad.toFixed(1)}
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
              </View>
            ))
          ) : (
            <Text style={styles.empty}>No upcoming shifts for this month.</Text>
          )}
        </View>
        {pendingToMe.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.overline}>NEEDS YOUR DECISION</Text>
            <Text style={styles.sectionTitle}>Handover requests</Text>
            {pendingToMe.map((s) => (
              <View key={s.id} style={styles.request}>
                <Text style={styles.shiftTime}>
                  {format(
                    roster?.shifts.find((x) => x.id === s.shiftId)?.startsAt ||
                      new Date().toISOString(),
                    me.timezone,
                  )}
                </Text>
                <Text style={styles.sub}>From {memberName(s.fromUserId)}</Text>
                <View style={styles.actions}>
                  <Button
                    title="Accept"
                    onPress={() => respond(s.id, true)}
                    disabled={busy}
                  />
                  <Button
                    title="Decline"
                    onPress={() => respond(s.id, false)}
                    disabled={busy}
                    secondary
                  />
                </View>
              </View>
            ))}
          </View>
        )}
        {pendingFromMe.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.overline}>AWAITING RESPONSE</Text>
            {pendingFromMe.map((s) => (
              <Text key={s.id} style={styles.sub}>
                {memberName(s.toUserId)} ·{" "}
                {format(
                  roster?.shifts.find((x) => x.id === s.shiftId)?.startsAt ||
                    new Date().toISOString(),
                  me.timezone,
                )}
              </Text>
            ))}
          </View>
        )}
        <View style={styles.card}>
          <Text style={styles.overline}>TEAM COVERAGE</Text>
          <Text style={styles.sectionTitle}>Full rota</Text>
          {!roster ? (
            <Text style={styles.empty}>
              The team lead has not generated this month’s rota.
            </Text>
          ) : (
            roster.shifts.map((s) => (
              <View key={s.id} style={styles.teamRow}>
                <View>
                  <Text style={styles.teamDate}>
                    {format(s.startsAt, me.timezone)}
                  </Text>
                  <Text style={styles.sub}>
                    to {format(s.endsAt, me.timezone)}
                  </Text>
                </View>
                <Text style={[styles.teamName, !s.memberId && styles.open]}>
                  {memberName(s.memberId)}
                </Text>
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#f5f7f3" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { padding: 20, paddingBottom: 60 },
  top: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    paddingTop: 20,
    marginBottom: 24,
  },
  overline: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 2,
    color: "#4f806d",
    marginBottom: 8,
  },
  heading: { fontSize: 27, fontWeight: "800", color: "#18332e" },
  sub: { fontSize: 12, color: "#738178", lineHeight: 18 },
  signOut: { color: "#2b6e5b", fontSize: 12, fontWeight: "700", marginTop: 5 },
  monthBar: {
    backgroundColor: "#e7eee7",
    borderRadius: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    marginBottom: 18,
  },
  arrow: { fontSize: 28, color: "#1b594b", paddingHorizontal: 8 },
  month: { fontSize: 15, fontWeight: "700", color: "#213b33" },
  card: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#dfe8df",
    borderRadius: 12,
    padding: 18,
    marginBottom: 14,
  },
  sectionTitle: {
    fontSize: 19,
    fontWeight: "800",
    color: "#1b302c",
    marginBottom: 15,
  },
  shift: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: "#edf0eb",
    paddingTop: 15,
    marginTop: 4,
  },
  accent: {
    width: 3,
    backgroundColor: "#438671",
    borderRadius: 2,
    marginRight: 13,
  },
  shiftBody: { flex: 1 },
  shiftTime: { fontSize: 15, fontWeight: "700", color: "#18352c" },
  reason: { fontSize: 11, color: "#7a867d", marginTop: 8, lineHeight: 16 },
  smallHeading: {
    fontSize: 11,
    fontWeight: "700",
    color: "#294d3f",
    marginTop: 14,
    marginBottom: 7,
  },
  chips: { marginBottom: 14 },
  chip: {
    backgroundColor: "#edf3ec",
    borderWidth: 1,
    borderColor: "#d7e5d9",
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 20,
    marginRight: 7,
  },
  chipActive: { backgroundColor: "#c7e4d6", borderColor: "#438671" },
  chipText: { fontSize: 11, color: "#224b3f" },
  preview: {
    backgroundColor: "#f4f8f3",
    padding: 12,
    borderRadius: 9,
    marginBottom: 12,
    gap: 5,
  },
  previewTitle: { fontSize: 12, fontWeight: "800", color: "#1d493b" },
  button: {
    backgroundColor: "#165c4e",
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: "center",
    marginTop: 8,
  },
  buttonText: { color: "#fff", fontSize: 12, fontWeight: "800" },
  secondary: { backgroundColor: "#e6eee9" },
  secondaryText: { color: "#276351" },
  disabled: { opacity: 0.5 },
  empty: { fontSize: 12, color: "#7d8a81", lineHeight: 18 },
  request: {
    borderTopWidth: 1,
    borderTopColor: "#edf0eb",
    paddingTop: 12,
    marginTop: 5,
  },
  actions: { flexDirection: "row", gap: 10 },
  teamRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: "#edf0eb",
    paddingVertical: 12,
    gap: 12,
  },
  teamDate: { fontSize: 12, fontWeight: "700", color: "#213e34" },
  teamName: {
    fontSize: 12,
    fontWeight: "700",
    color: "#2c6b57",
    textAlign: "right",
  },
  open: { color: "#ae6745" },
  error: {
    color: "#a23c2e",
    backgroundColor: "#ffefea",
    padding: 10,
    borderRadius: 8,
    marginBottom: 12,
    fontSize: 12,
  },
  login: { flex: 1, backgroundColor: "#f4f7f2" },
  loginBrand: {
    backgroundColor: "#173d37",
    padding: 36,
    paddingTop: 90,
    paddingBottom: 45,
  },
  logo: {
    width: 40,
    height: 40,
    backgroundColor: "#d9e8b0",
    color: "#173d37",
    overflow: "hidden",
    textAlign: "center",
    textAlignVertical: "center",
    borderRadius: 9,
    fontSize: 23,
    fontWeight: "900",
  },
  loginTitle: { fontSize: 40, fontWeight: "900", color: "#fff", marginTop: 22 },
  loginSub: { fontSize: 15, color: "#c7dfd2", marginTop: 5 },
  loginForm: { padding: 30 },
  input: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#d1dcd2",
    borderRadius: 8,
    height: 47,
    paddingHorizontal: 13,
    marginBottom: 13,
    fontSize: 14,
    color: "#203b2e",
  },
});
