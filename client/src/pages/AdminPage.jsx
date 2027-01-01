import { Component, useCallback, useEffect, useRef, useState } from "react";
import { Bell, BellOff, Check, ChevronDown, CircleDollarSign, LogOut, RefreshCw, Shield, Volume2, VolumeX, X } from "lucide-react";
import TopBar from "../components/TopBar.jsx";
import { apiRequest } from "../lib/api.js";
import { clearDeferredInstallPrompt, getDeferredInstallPrompt } from "../lib/pwa-install.js";
import { supabase } from "../lib/supabase.js";
import { DEFAULT_USSD_FORMATS, formatCurrency } from "../../../shared/booking.js";
import {
  formatHargeisaDate,
  formatHargeisaTime,
  getHargeisaBookingEndEpoch,
  getHargeisaDateTime,
} from "../../../shared/time.js";

function dateToday() {
  return getHargeisaDateTime().date;
}

function playTimeUpChime(audioContextRef, onPlaybackBlocked) {
  if (!window.AudioContext) {
    onPlaybackBlocked();
    return;
  }
  if (!audioContextRef.current) audioContextRef.current = new window.AudioContext();
  const context = audioContextRef.current;
  const playNotes = () => {
    const start = context.currentTime;
    [659.25, 880].forEach((frequency, index) => {
      const offset = index * 0.18;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, start + offset);
      gain.gain.linearRampToValueAtTime(0.045, start + offset + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, start + offset + 0.25);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + 0.26);
    });
  };
  if (context.state === "running") playNotes();
  else context.resume().then(playNotes, onPlaybackBlocked);
}

function overdueDuration(milliseconds) {
  const minutes = Math.floor(milliseconds / 60_000);
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
}

function decodeApplicationServerKey(encodedKey) {
  const padding = "=".repeat((4 - encodedKey.length % 4) % 4);
  const base64 = `${encodedKey}${padding}`.replaceAll("-", "+").replaceAll("_", "/");
  return Uint8Array.from(window.atob(base64), (character) => character.charCodeAt(0));
}

class AdminErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    console.error("Admin page failed to render:", error, info);
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="min-h-screen bg-ink px-5 py-16">
          <section role="alert" className="mx-auto max-w-lg rounded-3xl border border-red-400/20 bg-panel p-7 text-center">
            <p className="eyebrow mb-2">OWNER DASHBOARD</p>
            <h1 className="font-display text-3xl font-bold text-white">The dashboard needs to reload.</h1>
            <p className="mt-3 text-sm leading-6 text-muted">A live floor update could not be displayed. Reload the page to recover safely.</p>
            <button type="button" onClick={() => window.location.reload()} className="mt-6 min-h-12 rounded-xl bg-lime px-5 font-bold text-ink hover:bg-white">Reload dashboard</button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

function AdminPageContent() {
  const [session, setSession] = useState(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [date, setDate] = useState(dateToday());
  const [statusFilter, setStatusFilter] = useState("All");
  const [bookings, setBookings] = useState([]);
  const [monitoredBookings, setMonitoredBookings] = useState([]);
  const [tables, setTables] = useState([]);
  const [activeSessions, setActiveSessions] = useState([]);
  const [revenueSummary, setRevenueSummary] = useState(null);
  const [revenueBreakdown, setRevenueBreakdown] = useState(null);
  const [lifetimeRevenue, setLifetimeRevenue] = useState(null);
  const [lifetimeOpen, setLifetimeOpen] = useState(false);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [dataLoading, setDataLoading] = useState(true);
  const [dataLoadFailed, setDataLoadFailed] = useState(false);
  const [settings, setSettings] = useState(null);
  const [settingsDraft, setSettingsDraft] = useState(null);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [clock, setClock] = useState(Date.now);
  const [muted, setMuted] = useState(false);
  const [audioError, setAudioError] = useState("");
  const [pushStatus, setPushStatus] = useState({ configured: false, publicKey: null, subscribed: false });
  const [pushError, setPushError] = useState("");
  const [installPrompt, setInstallPrompt] = useState(null);
  const [installError, setInstallError] = useState("");
  const [isInstalled, setIsInstalled] = useState(() => window.matchMedia("(display-mode: standalone)").matches);
  const [dismissedTimeUp, setDismissedTimeUp] = useState(() => new Set());
  const [settlingBooking, setSettlingBooking] = useState(null);
  const [finalTotal, setFinalTotal] = useState("");
  const [settlementError, setSettlementError] = useState("");
  const [transferSession, setTransferSession] = useState(null);
  const audioContextRef = useRef(null);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const updateInstallPrompt = () => setInstallPrompt(getDeferredInstallPrompt());
    const handleInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
    };
    updateInstallPrompt();
    window.addEventListener("pwa-install-available", updateInstallPrompt);
    window.addEventListener("pwa-app-installed", handleInstalled);
    return () => {
      window.removeEventListener("pwa-install-available", updateInstallPrompt);
      window.removeEventListener("pwa-app-installed", handleInstalled);
    };
  }, []);

  useEffect(() => () => {
    if (audioContextRef.current?.state !== "closed") audioContextRef.current?.close();
  }, []);

  useEffect(() => {
    if (!supabase) {
      setError("Supabase authentication is not configured.");
      setChecking(false);
      return undefined;
    }
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) setError(sessionError.message);
      setSession(data.session);
      setChecking(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession));
    return () => listener.subscription.unsubscribe();
  }, []);

  const loadData = useCallback(async () => {
    if (!session?.access_token) return;
    setDataLoading(true);
    setDataLoadFailed(false);
    setError("");
    try {
      const params = new URLSearchParams({ date });
      if (statusFilter !== "All") params.set("status", statusFilter);
      const [bookingResult, monitorResult, tableResult, settingsResult, activeResult, revenueResult, lifetimeResult] = await Promise.all([
        apiRequest(`/api/admin/bookings?${params}`, { token: session.access_token }),
        apiRequest("/api/admin/bookings/monitor", { token: session.access_token }),
        apiRequest("/api/admin/tables", { token: session.access_token }),
        apiRequest("/api/admin/settings", { token: session.access_token }),
        apiRequest("/api/admin/active-sessions", { token: session.access_token }),
        apiRequest(`/api/admin/revenue?date=${encodeURIComponent(dateToday())}`, { token: session.access_token }),
        apiRequest("/api/admin/revenue?scope=lifetime&groupBy=day", { token: session.access_token }),
      ]);
      setBookings(bookingResult.bookings);
      setMonitoredBookings(monitorResult.bookings);
      setTables(tableResult.tables);
      setSettings(settingsResult.settings);
      setActiveSessions(activeResult.sessions);
      setRevenueSummary(revenueResult.summary);
      setRevenueBreakdown(revenueResult.breakdown);
      setLifetimeRevenue(lifetimeResult);
      setSettingsDraft({
        ...settingsResult.settings,
        hourly_rate_usd: String(settingsResult.settings.hourly_rate_usd),
        hourly_rate_slsh: settingsResult.settings.hourly_rate_slsh === null ? "" : String(settingsResult.settings.hourly_rate_slsh),
        zaad_merchant_usd: settingsResult.settings.zaad_merchant_usd || "",
        zaad_merchant_slsh: settingsResult.settings.zaad_merchant_slsh || "",
        edahab_merchant_usd: settingsResult.settings.edahab_merchant_usd || "",
        edahab_merchant_slsh: settingsResult.settings.edahab_merchant_slsh || "",
        zaad_ussd_format_usd: settingsResult.settings.zaad_ussd_format_usd || DEFAULT_USSD_FORMATS.zaad_ussd_format_usd,
        zaad_ussd_format_slsh: settingsResult.settings.zaad_ussd_format_slsh || DEFAULT_USSD_FORMATS.zaad_ussd_format_slsh,
        edahab_ussd_format_usd: settingsResult.settings.edahab_ussd_format_usd || DEFAULT_USSD_FORMATS.edahab_ussd_format_usd,
        edahab_ussd_format_slsh: settingsResult.settings.edahab_ussd_format_slsh || DEFAULT_USSD_FORMATS.edahab_ussd_format_slsh,
      });
    } catch (reason) {
      setError(reason instanceof TypeError || reason.message === "Failed to fetch"
        ? "The owner dashboard service couldn't be reached."
        : reason.message || "Dashboard data couldn't be loaded.");
      setDataLoadFailed(true);
    } finally {
      setDataLoading(false);
    }
  }, [session, date, statusFilter]);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    if (!session?.access_token) return undefined;
    let active = true;
    const monitor = async () => {
      try {
        const [monitorResult, activeResult] = await Promise.all([
          apiRequest("/api/admin/bookings/monitor", { token: session.access_token }),
          apiRequest("/api/admin/active-sessions", { token: session.access_token }),
        ]);
        if (active) {
          setMonitoredBookings(monitorResult.bookings);
          setActiveSessions(activeResult.sessions);
        }
      } catch (reason) {
        if (active) setError(reason instanceof TypeError || reason.message === "Failed to fetch"
          ? "The owner dashboard service couldn't be reached."
          : reason.message || "Active bookings couldn't be monitored.");
      }
    };
    const timer = window.setInterval(monitor, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [session]);

  useEffect(() => {
    if (!session?.access_token || !lifetimeOpen) return undefined;
    let active = true;
    const refreshLifetime = async () => {
      try {
        const result = await apiRequest("/api/admin/revenue?scope=lifetime&groupBy=day", { token: session.access_token });
        if (active) setLifetimeRevenue(result);
      } catch (reason) {
        if (active) setError(reason.message || "Lifetime cash revenue could not be refreshed.");
      }
    };
    refreshLifetime();
    const timer = window.setInterval(refreshLifetime, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [session, lifetimeOpen]);

  useEffect(() => {
    if (!session?.access_token) return undefined;
    if (!("serviceWorker" in navigator)) {
      setPushError("This browser does not support background push notifications.");
      return undefined;
    }
    let active = true;
    const preparePush = async () => {
      try {
        const [registration, status] = await Promise.all([
          navigator.serviceWorker.register("/sw.js"),
          apiRequest("/api/admin/push/status", { token: session.access_token }),
        ]);
        if (!status.configured || !status.publicKey) {
          if (active) setPushStatus({ configured: false, publicKey: null, subscribed: false });
          return;
        }
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) {
          await apiRequest("/api/admin/push/subscriptions", {
            method: "POST",
            token: session.access_token,
            body: JSON.stringify(subscription),
          });
        }
        if (active) setPushStatus({
          configured: true,
          publicKey: status.publicKey,
          subscribed: Boolean(subscription),
        });
      } catch (reason) {
        if (active) setPushError(reason.message || "Background notifications could not be initialized.");
      }
    };
    preparePush();
    return () => { active = false; };
  }, [session]);

  const timeUpBookings = monitoredBookings
    .filter((booking) => booking.status === "Confirmed" && booking.booking_type === "Fixed")
    .map((booking) => ({
      ...booking,
      endEpoch: getHargeisaBookingEndEpoch(booking.booking_date, booking.start_time, booking.duration_hours),
    }))
    .filter((booking) => Number.isFinite(booking.endEpoch) && booking.endEpoch <= clock);
  const visibleTimeUpBookings = timeUpBookings.filter((booking) => !dismissedTimeUp.has(booking.id));
  const timeUpIds = new Set(timeUpBookings.map((booking) => booking.id));
  const hasTimeUpAlerts = visibleTimeUpBookings.length > 0;

  useEffect(() => {
    if (!hasTimeUpAlerts || muted) return undefined;
    const play = () => playTimeUpChime(audioContextRef, () => {
      setAudioError("Sound alerts are blocked by this browser. Use desktop alerts or allow audio for this page.");
    });
    play();
    const timer = window.setInterval(play, 60000);
    return () => window.clearInterval(timer);
  }, [hasTimeUpAlerts, muted]);

  async function login(event) {
    event.preventDefault();
    setError("");
    if (!supabase) return;
    const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
    if (authError) setError(authError.message);
  }

  async function updateBooking(id, status) {
    setBusy(id);
    setError("");
    try {
      await apiRequest(`/api/admin/bookings/${id}/status`, {
        method: "PATCH",
        token: session.access_token,
        body: JSON.stringify({ status }),
      });
      await loadData();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function updateTable(id, changes) {
    setBusy(id);
    setError("");
    try {
      await apiRequest(`/api/admin/tables/${id}`, {
        method: "PATCH",
        token: session.access_token,
        body: JSON.stringify(changes),
      });
      await loadData();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function saveSettings(event) {
    event.preventDefault();
    if (!settingsDraft) return;
    setBusy("settings");
    setError("");
    try {
      const update = {
        hourly_rate_usd: Number(settingsDraft.hourly_rate_usd),
        hourly_rate_slsh: settingsDraft.hourly_rate_slsh === "" ? null : Number(settingsDraft.hourly_rate_slsh),
        zaad_merchant_usd: settingsDraft.zaad_merchant_usd || null,
        zaad_merchant_slsh: settingsDraft.zaad_merchant_slsh || null,
        edahab_merchant_usd: settingsDraft.edahab_merchant_usd || null,
        edahab_merchant_slsh: settingsDraft.edahab_merchant_slsh || null,
        zaad_ussd_format_usd: settingsDraft.zaad_ussd_format_usd,
        zaad_ussd_format_slsh: settingsDraft.zaad_ussd_format_slsh,
        edahab_ussd_format_usd: settingsDraft.edahab_ussd_format_usd,
        edahab_ussd_format_slsh: settingsDraft.edahab_ussd_format_slsh,
      };
      await apiRequest("/api/admin/settings", {
        method: "PATCH",
        token: session.access_token,
        body: JSON.stringify(update),
      });
      await loadData();
      setSettingsSaved(true);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function startSession(id) {
    setBusy(id);
    setError("");
    try {
      await apiRequest(`/api/admin/bookings/${id}/session/start`, { method: "POST", token: session.access_token });
      await loadData();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  }

  async function extendSession(active, minutes) {
    if (!active?.id || !active?.session_type) {
      setError("The active session could not be identified.");
      return;
    }
    setBusy(active.id);
    setError("");
    try {
      await apiRequest(`/api/admin/active-sessions/${active.session_type}/${active.id}/extend`, {
        method: "POST",
        token: session.access_token,
        body: JSON.stringify({ minutes }),
      });
      await loadData();
    } catch (reason) {
      setError(reason.message || "The active session could not be extended.");
    } finally {
      setBusy("");
    }
  }

  async function transferActiveSession(event) {
    event.preventDefault();
    if (!transferSession?.id || !transferSession?.session_type || !transferSession?.table_id) {
      setError("Choose a destination table before transferring the active session.");
      return;
    }
    setBusy(transferSession.id);
    setError("");
    try {
      await apiRequest(`/api/admin/active-sessions/${transferSession.session_type}/${transferSession.id}/transfer`, {
        method: "POST",
        token: session.access_token,
        body: JSON.stringify({ table_id: transferSession.table_id }),
      });
      await loadData();
      setTransferSession(null);
    } catch (reason) {
      setError(reason.message || "The active session could not be transferred.");
    } finally {
      setBusy("");
    }
  }

  function openSettlement(booking) {
    setSettlingBooking(booking);
    setFinalTotal(String(booking.deposit_amount ?? booking.total_amount));
    setSettlementError("");
  }

  async function endSession(event) {
    event.preventDefault();
    if (!settlingBooking) return;
    const enteredTotal = Number(finalTotal);
    if (!Number.isFinite(enteredTotal) || enteredTotal < 0 || enteredTotal > 99999999) {
      setSettlementError("Enter a valid non-negative final total.");
      return;
    }
    setBusy(settlingBooking.id);
    setSettlementError("");
    try {
      await apiRequest(`/api/admin/bookings/${settlingBooking.id}/session/end`, {
        method: "POST",
        token: session.access_token,
        body: JSON.stringify({ final_total: enteredTotal }),
      });
      await loadData();
      setSettlingBooking(null);
      setFinalTotal("");
    } catch (reason) {
      setSettlementError(reason.message);
    } finally {
      setBusy("");
    }
  }

  function dismissTimeUp(id) {
    setDismissedTimeUp((current) => new Set(current).add(id));
  }

  async function installOwnerApp() {
    if (!installPrompt) return;
    setInstallError("");
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") setIsInstalled(true);
    } catch (reason) {
      setInstallError(reason.message || "The owner app could not be installed.");
    } finally {
      clearDeferredInstallPrompt();
      setInstallPrompt(null);
    }
  }

  async function enablePushNotifications() {
    setPushError("");
    if (!pushStatus.configured || !pushStatus.publicKey) {
      setPushError("Background alerts need VAPID keys configured on the booking server.");
      return;
    }
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      setPushError("This browser does not support background push notifications.");
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setPushError("Allow notifications in your browser settings to receive booking alerts.");
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription() ||
        await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeApplicationServerKey(pushStatus.publicKey),
        });
      await apiRequest("/api/admin/push/subscriptions", {
        method: "POST",
        token: session.access_token,
        body: JSON.stringify(subscription),
      });
      setPushStatus((current) => ({ ...current, subscribed: true }));
    } catch (reason) {
      setPushError(reason.message || "Background alerts could not be enabled.");
    }
  }

  async function disablePushNotifications() {
    setPushError("");
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await apiRequest("/api/admin/push/subscriptions", {
          method: "DELETE",
          token: session.access_token,
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setPushStatus((current) => ({ ...current, subscribed: false }));
    } catch (reason) {
      setPushError(reason.message || "Background alerts could not be disabled.");
    }
  }

  async function logout() {
    await supabase.auth.signOut();
    setBookings([]);
    setMonitoredBookings([]);
    setTables([]);
    setSettings(null);
    setSettingsDraft(null);
  }

  if (checking) return (
    <main className="min-h-screen bg-ink"><TopBar admin />
      <div role="status" aria-label="Checking owner access" className="mx-auto max-w-md px-5 py-16">
        <span className="sr-only">Checking owner access…</span>
        <div aria-hidden="true" className="animate-pulse rounded-3xl border border-white/[.08] bg-panel p-7 sm:p-9">
          <div className="h-12 w-12 rounded-2xl bg-white/[.06]" />
          <div className="mt-7 h-3 w-24 rounded bg-white/[.06]" />
          <div className="mt-4 h-10 w-48 rounded bg-white/[.06]" />
          <div className="mt-3 h-4 w-full rounded bg-white/[.06]" />
          <div className="mt-8 h-11 rounded-xl bg-white/[.06]" />
          <div className="mt-4 h-11 rounded-xl bg-white/[.06]" />
        </div>
      </div>
    </main>
  );
  if (!session) return (
    <main className="min-h-screen bg-ink"><TopBar admin />
      <div className="mx-auto max-w-md px-5 py-16">
        <div className="rounded-3xl border border-white/10 bg-panel p-7 sm:p-9">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-lime/10 text-lime"><Shield size={22} /></span>
          <p className="eyebrow mb-2 mt-6">OWNER ACCESS</p><h1 className="font-display text-4xl font-bold text-white">Welcome back.</h1>
          <p className="mb-7 mt-2 text-sm text-muted">Sign in to manage bookings, tables, and rates.</p>
          <form onSubmit={login} className="space-y-4">
            <label className="field-label">Email<input required type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} className="field" /></label>
            <label className="field-label">Password<input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="field" /></label>
            {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
            <button className="w-full rounded-xl bg-lime px-5 py-3.5 font-bold text-ink transition hover:bg-white">Sign in</button>
          </form>
        </div>
      </div>
    </main>
  );

  const pendingCount = bookings.filter((booking) => booking.status === "Pending").length;
  const openActiveSessions = activeSessions.filter((active) => active.session_type === "Open" || active.session_type === "WalkIn");
  function elapsed(startedAt) {
    const elapsedMinutes = Math.max(0, Math.floor((clock - new Date(startedAt).getTime()) / 60000));
    const hours = Math.floor(elapsedMinutes / 60);
    const minutes = elapsedMinutes % 60;
    return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  }
  return (
    <main className="min-h-screen bg-ink">
      <TopBar admin />
      <section className="mx-auto max-w-7xl min-w-0 px-4 py-8 sm:px-10 sm:py-10">
        <div className="mb-9 flex flex-wrap items-end justify-between gap-5">
          <div><p className="eyebrow mb-2">HALL CONTROL</p><h1 className="font-display text-5xl font-bold text-white">Dashboard<span className="text-lime">.</span></h1><p className="mt-2 text-sm text-muted">Manage reservations, open sessions, payments, and hall-wide pricing.</p><p className="mt-2 text-xs font-semibold text-lime">Hargeisa · {formatHargeisaTime(clock, { seconds: true })} (UTC+3)</p></div>
          <div className="flex flex-wrap gap-2">
            {!isInstalled && installPrompt
              ? <button type="button" onClick={installOwnerApp} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-lime/30 bg-lime/10 px-3 text-xs font-bold text-lime hover:bg-lime hover:text-ink">Install owner app</button>
              : !isInstalled && <span className="self-center text-xs text-muted">Install from your browser menu</span>}
            <button type="button" onClick={() => setMuted((current) => !current)} aria-pressed={!muted} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/10 px-3 text-xs font-semibold text-muted hover:border-white/30 hover:text-white">
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}{muted ? "Unmute chime" : "Mute chime"}
            </button>
            <button type="button" onClick={() => pushStatus.subscribed ? disablePushNotifications() : enablePushNotifications()} disabled={!pushStatus.configured || !("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)} aria-pressed={pushStatus.subscribed} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/10 px-3 text-xs font-semibold text-muted hover:border-white/30 hover:text-white disabled:cursor-not-allowed disabled:opacity-40">
              {pushStatus.subscribed ? <Bell size={15} /> : <BellOff size={15} />}{pushStatus.subscribed ? "Disable background alerts" : pushStatus.configured ? "Enable background alerts" : "Push setup required"}
            </button>
            <button onClick={logout} className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-muted hover:border-white/30 hover:text-white"><LogOut size={15} /> Sign out</button>
          </div>
        </div>
        {!pushStatus.configured && <p className="mb-3 text-xs text-muted">Closed-app alerts require VAPID keys on the API server.</p>}
        {installError && <p role="alert" className="mb-3 text-xs text-amber-200">{installError}</p>}
        {audioError && <p role="status" className="mb-5 text-xs text-amber-200">{audioError}</p>}
        {pushError && <p role="alert" className="mb-5 text-xs text-amber-200">{pushError}</p>}
        {error && <div role="alert" className="mb-5 flex flex-col gap-4 rounded-2xl border border-red-400/20 bg-red-400/[.06] p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-semibold text-red-200">{error}</p>
            {dataLoadFailed && <p className="mt-1 text-sm leading-6 text-muted">Check your connection and confirm the hall API is configured and reachable.</p>}
          </div>
          {dataLoadFailed && <button type="button" onClick={loadData} disabled={dataLoading} className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl border border-red-300/20 px-4 text-sm font-bold text-red-100 transition hover:border-red-200/50 hover:bg-red-300/10 disabled:opacity-50">{dataLoading ? "Retrying…" : "Retry dashboard"}</button>}
        </div>}
        {visibleTimeUpBookings.length > 0 && <section role="alert" aria-live="assertive" className="mb-6 rounded-2xl border border-red-400/40 bg-red-400/10 p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-2xl font-bold text-red-200">TIME UP · {visibleTimeUpBookings.length} booking{visibleTimeUpBookings.length === 1 ? "" : "s"}</h2>
            <p className="text-xs font-semibold text-red-100/80">Confirm completion or dismiss each alert.</p>
          </div>
          <div className="space-y-2">
            {visibleTimeUpBookings.map((booking) => <div key={booking.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300/20 bg-ink/40 p-3">
              <p className="min-w-0 flex-1 text-sm font-semibold text-white">{booking.table_name} <span className="text-red-200">· OVERDUE {overdueDuration(clock - booking.endEpoch)}</span></p>
              <div className="flex gap-2">
                <button type="button" disabled={busy === booking.id} onClick={() => updateBooking(booking.id, "Completed")} className="min-h-10 rounded-lg bg-lime px-3 text-xs font-bold text-ink disabled:opacity-40">{busy === booking.id ? "Saving…" : "Complete booking"}</button>
                <button type="button" onClick={() => dismissTimeUp(booking.id)} className="min-h-10 rounded-lg border border-white/15 px-3 text-xs font-semibold text-white hover:bg-white/10">Dismiss</button>
              </div>
            </div>)}
          </div>
        </section>}
        <div className="mb-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-white/[.08] bg-panel p-6"><p className="text-xs font-bold tracking-wider text-muted">TOTAL TABLES</p><p className="tabular-nums mt-2 font-display text-4xl font-bold text-white">{dataLoading ? <span className="inline-block h-9 w-12 animate-pulse rounded bg-white/[.06] align-middle" /> : dataLoadFailed ? "—" : tables.length}<span className="ml-2 text-sm font-normal text-muted">in hall</span></p></div>
          <div className="rounded-2xl border border-white/[.08] bg-panel p-6"><p className="text-xs font-bold tracking-wider text-muted">PENDING PAYMENTS</p><p className="tabular-nums mt-2 font-display text-4xl font-bold text-lime">{dataLoading ? <span className="inline-block h-9 w-12 animate-pulse rounded bg-white/[.06] align-middle" /> : dataLoadFailed ? "—" : pendingCount}<span className="ml-2 text-sm font-normal text-muted">to review</span></p></div>
          <div className="rounded-2xl border border-white/[.08] bg-panel p-6"><p className="text-xs font-bold tracking-wider text-muted">OPEN TABLES / WALK-INS</p><p className="tabular-nums mt-2 font-display text-4xl font-bold text-lime">{dataLoading ? <span className="inline-block h-9 w-12 animate-pulse rounded bg-white/[.06] align-middle" /> : dataLoadFailed ? "—" : openActiveSessions.length}<span className="ml-2 text-sm font-normal text-muted">active</span></p></div>
          <div className="rounded-2xl border border-white/[.08] bg-panel p-6"><p className="text-xs font-bold tracking-wider text-muted">IN PLAY</p><p className="tabular-nums mt-2 font-display text-4xl font-bold text-lime">{dataLoading ? <span className="inline-block h-9 w-12 animate-pulse rounded bg-white/[.06] align-middle" /> : dataLoadFailed ? "—" : activeSessions.length}<span className="ml-2 text-sm font-normal text-muted">tables</span></p></div>
        </div>
        <section className="mb-10">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
            <div><p className="eyebrow mb-2">LIVE FLOOR</p><h2 className="font-display text-3xl font-bold text-white">Tables in Play</h2></div>
            <p className="text-xs text-muted">Timed, Open Table, and walk-in sessions refresh automatically.</p>
          </div>
          {activeSessions.length ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {activeSessions.map((active) => {
              const started = new Date(active.started_at).getTime();
              const elapsedMinutes = Math.max(0, Math.floor((clock - started) / 60000));
              const remainingMinutes = active.duration_minutes === null ? null : Math.max(0, active.duration_minutes - elapsedMinutes);
              return <article key={`${active.session_type}-${active.id}`} className="rounded-2xl border border-lime/20 bg-panel p-4">
                <div className="flex items-start justify-between gap-3">
                  <div><p className="font-semibold text-white">{active.table_name}</p><p className="mt-1 text-xs text-muted">{active.session_type === "WalkIn" ? "Walk-in" : active.customer_name}</p></div>
                  <span className="rounded-full bg-lime/10 px-2.5 py-1 text-[10px] font-bold text-lime">{active.session_type}</span>
                </div>
                <p className="tabular-nums mt-3 text-sm font-bold text-white">
                  {remainingMinutes === null ? `${Math.floor(elapsedMinutes / 60)}h ${String(elapsedMinutes % 60).padStart(2, "0")}m elapsed` : `${Math.floor(remainingMinutes / 60)}h ${String(remainingMinutes % 60).padStart(2, "0")}m remaining`}
                </p>
                <p className="mt-1 text-xs text-muted">{active.payment_method} · {active.currency} · {formatCurrency(active.amount, active.currency)}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {active.duration_minutes !== null && <>
                    <button type="button" disabled={busy === active.id} onClick={() => extendSession(active, 60)} className="rounded-lg border border-white/10 px-2.5 py-2 text-xs font-bold text-white hover:border-lime hover:text-lime disabled:opacity-40">+1h</button>
                  </>}
                  <button type="button" disabled={busy === active.id} onClick={() => setTransferSession({ ...active, source_table_id: active.table_id, table_id: "" })} className="rounded-lg border border-white/10 px-2.5 py-2 text-xs font-bold text-white hover:border-lime hover:text-lime disabled:opacity-40">Transfer / Swap</button>
                </div>
              </article>;
            })}
          </div> : <div className="rounded-2xl border border-white/[.08] bg-panel px-5 py-8 text-center text-sm text-muted">No tables are currently in play.</div>}
        </section>
        <section className="mb-10 rounded-2xl border border-white/[.08] bg-panel p-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div><p className="eyebrow mb-2">REVENUE</p><h2 className="font-display text-2xl font-bold text-white">Collected today</h2></div>
          </div>
          <p className="mt-2 text-xs text-muted">{dateToday()} · Hargeisa</p>
          {revenueSummary ? <div className="mt-4 grid gap-4 md:grid-cols-2">
            {["USD", "SLSH"].map((currency) => <div key={currency} className="rounded-xl border border-white/[.08] bg-ink/40 p-4">
              <p className="text-sm font-bold text-white">{currency}</p>
              <div className="mt-3 grid grid-cols-3 gap-2 text-xs text-muted">
                {["Zaad", "eDahab", "Cash"].map((method) => <div key={method}><p>{method}</p><p className="tabular-nums mt-1 font-bold text-white">{formatCurrency(revenueSummary[currency][method], currency)}</p></div>)}
              </div>
            </div>)}
          </div> : <p className="mt-4 text-sm text-muted">Revenue summary could not be loaded.</p>}
          {revenueSummary && <p className="mt-3 text-xs text-muted">Includes confirmed sales and paid Open Table deposits.</p>}
          {revenueBreakdown?.completed && <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted">
            <span>Final/completed total today:</span>
            {["USD", "SLSH"].map((currency) => <span key={currency} className="tabular-nums font-bold text-white">
              {currency} {formatCurrency(revenueBreakdown.completed[currency].Zaad + revenueBreakdown.completed[currency].eDahab + revenueBreakdown.completed[currency].Cash, currency)}
            </span>)}
          </div>}
        </section>
        <section className="mb-10">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
            <div><p className="eyebrow mb-2">HALL SETTINGS</p><h2 className="font-display text-3xl font-bold text-white">Pricing & payments</h2><p className="mt-1 text-sm text-muted">Rates and merchant numbers apply to every table.</p></div>
            <button type="button" aria-expanded={pricingOpen} onClick={() => setPricingOpen((open) => !open)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/10 px-4 text-sm font-bold text-white transition hover:border-lime/40 hover:text-lime">
              Pricing & Payments Settings <ChevronDown size={16} className={`transition-transform ${pricingOpen ? "rotate-180" : ""}`} />
            </button>
          </div>
          {pricingOpen && settingsDraft ? <form onSubmit={saveSettings} onChange={() => setSettingsSaved(false)} className="mb-8 min-w-0 rounded-2xl border border-white/[.08] bg-panel p-4 md:p-8">
            <div className="grid gap-5 md:grid-cols-2">
              <div className="min-w-0 space-y-4 rounded-2xl border border-white/[.08] bg-ink/40 p-4 md:border-0 md:bg-transparent md:p-0">
                <h3 className="font-semibold text-white">Hourly rates</h3>
                <label className="field-label">USD ($) per hour
                  <span className="relative mt-1 block"><CircleDollarSign size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input required type="number" inputMode="decimal" min="0.01" max="99999999" step="0.01" value={settingsDraft.hourly_rate_usd} onChange={(event) => setSettingsDraft((current) => ({ ...current, hourly_rate_usd: event.target.value }))} className="field field-with-prefix min-h-12" /></span>
                  <span className="mt-2 flex items-center justify-between gap-2 text-xs"><span className="text-muted">Hourly rate · Open Table deposit</span><strong className="shrink-0 tabular-nums text-white">{settingsDraft.hourly_rate_usd !== "" && Number.isFinite(Number(settingsDraft.hourly_rate_usd)) ? formatCurrency(Number(settingsDraft.hourly_rate_usd), "USD") : "—"}</strong></span>
                </label>
                <label className="field-label">Somaliland Shilling (SLSH) per hour
                  <span className="relative mt-1 block"><CircleDollarSign size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input type="number" inputMode="decimal" min="0.01" max="99999999" step="0.01" value={settingsDraft.hourly_rate_slsh} onChange={(event) => setSettingsDraft((current) => ({ ...current, hourly_rate_slsh: event.target.value }))} className="field field-with-prefix min-h-12" placeholder="Leave blank to disable SLSH" /></span>
                  <span className="mt-2 flex items-center justify-between gap-2 text-xs"><span className="text-muted">Hourly rate · Open Table deposit</span><strong className="shrink-0 tabular-nums text-white">{settingsDraft.hourly_rate_slsh !== "" && Number.isFinite(Number(settingsDraft.hourly_rate_slsh)) ? formatCurrency(Number(settingsDraft.hourly_rate_slsh), "SLSH") : "Disabled"}</strong></span>
                </label>
                <div className="mt-4 md:hidden">
                  {settingsSaved && <p role="status" className="mb-2 rounded-lg bg-lime/10 px-3 py-2 text-sm font-semibold text-lime">Rates and payment settings saved.</p>}
                  <button type="submit" disabled={busy === "settings"} className="min-h-12 w-full rounded-xl bg-lime px-5 py-3 text-sm font-bold text-ink transition hover:bg-white disabled:opacity-50">{busy === "settings" ? "Saving…" : "Save Rates & Payment Settings"}</button>
                </div>
              </div>
              <div className="space-y-4">
                <h3 className="font-semibold text-white">Payment merchant numbers</h3>
                <div className="grid gap-3 md:grid-cols-2">
                  {[
                    ["zaad_merchant_usd", "Zaad · USD"],
                    ["zaad_merchant_slsh", "Zaad · SLSH"],
                    ["edahab_merchant_usd", "eDahab · USD"],
                    ["edahab_merchant_slsh", "eDahab · SLSH"],
                  ].map(([field, label]) => <label key={field} className="field-label">{label}
                    <input type="text" maxLength="100" value={settingsDraft[field]} onChange={(event) => setSettingsDraft((current) => ({ ...current, [field]: event.target.value }))} className="field mt-1" placeholder="Merchant number" />
                  </label>)}
                </div>
              </div>
            </div>
            <div className="mt-6 border-t border-white/10 pt-5">
              <h3 className="font-semibold text-white">USSD formats by provider and currency</h3>
              <p className="mb-3 mt-1 text-xs text-muted">Defaults use the standard provider code. Customize each format if your USD and SLSH payment flows differ. Use exactly <code>{`{merchant}`}</code> and <code>{`{amount}`}</code>.</p>
              <div className="grid gap-3 md:grid-cols-2">
                {[
                  ["zaad_ussd_format_usd", "Zaad · USD", DEFAULT_USSD_FORMATS.zaad_ussd_format_usd],
                  ["zaad_ussd_format_slsh", "Zaad · SLSH", DEFAULT_USSD_FORMATS.zaad_ussd_format_slsh],
                  ["edahab_ussd_format_usd", "eDahab · USD", DEFAULT_USSD_FORMATS.edahab_ussd_format_usd],
                  ["edahab_ussd_format_slsh", "eDahab · SLSH", DEFAULT_USSD_FORMATS.edahab_ussd_format_slsh],
                ].map(([field, label, defaultFormat]) => <label key={field} className="field-label">{label}
                  <input type="text" maxLength="160" value={settingsDraft[field]} onChange={(event) => setSettingsDraft((current) => ({ ...current, [field]: event.target.value }))} className="field mt-1 font-mono" placeholder={defaultFormat} />
                </label>)}
              </div>
            </div>
            <div className="hidden md:mt-5 md:block">
              {settingsSaved && <p role="status" className="mb-2 rounded-lg bg-lime/10 px-3 py-2 text-sm font-semibold text-lime">Rates and payment settings saved.</p>}
              <button disabled={busy === "settings"} className="min-h-12 w-full rounded-xl bg-lime px-5 py-3 text-sm font-bold text-ink transition hover:bg-white disabled:opacity-50 md:min-h-0 md:w-auto">{busy === "settings" ? "Saving…" : "Save Rates & Payment Settings"}</button>
            </div>
          </form> : pricingOpen && dataLoading ? <div role="status" aria-label="Loading hall settings" className="mb-8 animate-pulse rounded-2xl border border-white/[.08] bg-panel p-6 sm:p-8">
            <span className="sr-only">Loading hall settings…</span>
            <div aria-hidden="true" className="grid gap-5 md:grid-cols-2">
              <div className="space-y-4"><div className="h-5 w-32 rounded bg-white/[.06]" /><div className="h-11 rounded-xl bg-white/[.06]" /><div className="h-11 rounded-xl bg-white/[.06]" /></div>
              <div className="space-y-4"><div className="h-5 w-48 rounded bg-white/[.06]" /><div className="grid grid-cols-2 gap-3"><div className="h-11 rounded-xl bg-white/[.06]" /><div className="h-11 rounded-xl bg-white/[.06]" /><div className="h-11 rounded-xl bg-white/[.06]" /><div className="h-11 rounded-xl bg-white/[.06]" /></div></div>
            </div>
          </div> : pricingOpen && dataLoadFailed ? <p className="mb-8 rounded-2xl border border-white/[.08] bg-panel p-6 text-sm text-muted">Hall settings could not be loaded. Use Refresh bookings to try again.</p> : null}
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4"><div><p className="eyebrow mb-2">YOUR FLOOR</p><h2 className="font-display text-3xl font-bold text-white">Tables</h2></div></div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {dataLoading ? Array.from({ length: 5 }, (_, index) => <div key={index} aria-hidden="true" className="min-h-40 animate-pulse rounded-2xl border border-white/[.06] bg-panel p-6"><div className="h-7 w-24 rounded bg-white/[.06]" /><div className="mt-5 h-4 w-28 rounded bg-white/[.06]" /><div className="mt-5 h-9 rounded-lg bg-white/[.06]" /><div className="mt-2 h-9 rounded-lg bg-white/[.06]" /></div>) : dataLoadFailed ? <p className="text-sm text-muted">Table details could not be loaded.</p> : tables.length ? tables.map((table) => {
              const overdueBooking = timeUpBookings.find((booking) => booking.table_id === table.id);
              return <article key={table.id} className={`rounded-2xl border p-5 ${overdueBooking ? "border-red-400/50 bg-red-400/[.08]" : "border-white/[.08] bg-panel"}`}>
              <div className="mb-4 flex items-center justify-between"><h3 className="font-display text-2xl font-bold text-white">{table.name}</h3><span className={`h-2 w-2 rounded-full ${overdueBooking ? "bg-red-300" : table.status === "Available" && !table.walk_in_occupied ? "bg-lime" : "bg-orange-300"}`} /></div>
              {overdueBooking && <p className="mb-3 rounded-lg bg-red-400/15 px-3 py-2 text-xs font-bold text-red-200">TIME UP · {overdueDuration(clock - overdueBooking.endEpoch)} overdue</p>}
              {settings && <p className="text-sm text-muted"><span className="tabular-nums">{formatCurrency(settings.hourly_rate_usd, "USD")}</span> / hr{settings.hourly_rate_slsh !== null ? <> · <span className="tabular-nums">{formatCurrency(settings.hourly_rate_slsh, "SLSH")}</span> / hr</> : ""}</p>}
              <button disabled={busy === table.id} onClick={() => updateTable(table.id, { walk_in_occupied: !table.walk_in_occupied })} className="mt-3 w-full rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-muted transition hover:border-lime hover:text-lime disabled:opacity-40">
                {table.walk_in_occupied ? "Mark available" : "Mark occupied for walk-in"}
              </button>
              <button disabled={busy === table.id} onClick={() => updateTable(table.id, { status: table.status === "Maintenance" ? "Available" : "Maintenance" })} className="mt-2 w-full rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-muted transition hover:border-white/30 hover:text-white disabled:opacity-40">
                {table.status === "Maintenance" ? "Return to service" : "Mark maintenance"}
              </button>
            </article>;}) : <div className="rounded-2xl border border-white/[.08] bg-panel px-5 py-8 text-center sm:col-span-2 lg:col-span-3 xl:col-span-5">
              <p className="font-semibold text-white">No tables are configured yet</p>
              <p className="mt-2 text-sm text-muted">Add tables to your hall setup, then refresh to see them here.</p>
              <button type="button" onClick={loadData} disabled={dataLoading} className="mt-4 inline-flex min-h-10 items-center justify-center rounded-xl border border-white/10 px-4 text-sm font-bold text-white transition hover:border-lime/40 hover:text-lime disabled:opacity-50">Refresh tables</button>
            </div>}
          </div>
        </section>
        <section>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
            <div><p className="eyebrow mb-2">RESERVATIONS</p><h2 className="font-display text-3xl font-bold text-white">Bookings</h2></div>
            <div className="flex flex-wrap gap-2">
              <input aria-label="Filter bookings by date" type="date" value={date} onChange={(event) => setDate(event.target.value)} className="field w-auto" />
              <select aria-label="Filter bookings by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="field w-auto"><option>All</option><option>Pending</option><option>Confirmed</option><option>Cancelled</option><option>Completed</option></select>
              <button onClick={loadData} className="grid h-11 w-11 place-items-center rounded-xl border border-white/10 text-muted hover:text-lime" aria-label="Refresh bookings"><RefreshCw size={16} /></button>
            </div>
          </div>
          <div className="overflow-hidden rounded-2xl border border-white/[.08] bg-panel">
            {dataLoading ? <div role="status" aria-label="Loading bookings" className="divide-y divide-white/[.06]"><span className="sr-only">Loading bookings…</span>{Array.from({ length: 4 }, (_, row) => <div key={row} aria-hidden="true" className="grid grid-cols-3 gap-5 px-5 py-5 sm:grid-cols-6">{Array.from({ length: 6 }, (_, cell) => <div key={cell} className="h-4 animate-pulse rounded bg-white/[.06]" />)}</div>)}</div> : dataLoadFailed ? <div className="px-5 py-14 text-center"><p className="font-semibold text-white">Bookings could not be loaded</p><p className="mt-1 text-sm text-muted">Use Refresh bookings to try again.</p></div> : bookings.length ? <>
              <div className="space-y-3 p-3 md:hidden">
                {bookings.map((booking) => (
                  <article key={booking.id} className={`min-w-0 rounded-xl border p-4 ${timeUpIds.has(booking.id) ? "border-red-400/50 bg-red-400/[.08]" : "border-white/[.08] bg-ink/40"}`}>
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="eyebrow mb-1 text-[9px]">{booking.booking_type === "Open" ? "OPEN TABLE" : "BOOKING"}</p>
                        <h3 className="truncate font-semibold text-white">{booking.table_name}</h3>
                      </div>
                      <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold ${booking.status === "Confirmed" ? "bg-lime/10 text-lime" : booking.status === "Cancelled" ? "bg-red-400/10 text-red-300" : booking.status === "Completed" ? "bg-white/10 text-white/70" : "bg-amber-300/10 text-amber-200"}`}>{booking.status}</span>
                    </div>
                    {timeUpIds.has(booking.id) && <p className="mt-2 text-xs font-extrabold tracking-wide text-red-200">TIME UP · {overdueDuration(clock - getHargeisaBookingEndEpoch(booking.booking_date, booking.start_time, booking.duration_hours))} overdue</p>}
                    <p className="mt-2 break-all text-sm text-muted">{booking.customer_name} · {booking.customer_phone}</p>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted">
                      <span className="tabular-nums">{formatHargeisaDate(booking.booking_date, { weekday: "short", month: "short", day: "numeric" })} · {booking.start_time.slice(0, 5)}</span>
                      <span>{booking.payment_method} · {booking.currency}</span>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-3 border-t border-white/[.08] pt-3">
                      <span className="text-xs text-muted">{booking.booking_type === "Open" ? "1-hour deposit" : "Booking total"}</span>
                      <strong className="tabular-nums text-white">{formatCurrency(booking.booking_type === "Open" ? booking.deposit_amount ?? booking.total_amount : booking.total_amount, booking.currency)}</strong>
                    </div>
                    {booking.session_status === "Active" && <p role="status" className="mt-2 text-xs font-bold text-lime">ACTIVE · {elapsed(booking.session_started_at)} elapsed</p>}
                    {booking.session_status === "Ended" && <p className="mt-2 text-xs text-muted">Session ended · final total <span className="tabular-nums text-white">{formatCurrency(booking.final_total, booking.currency)}</span></p>}
                    <div className="mt-3 flex gap-2">
                      {booking.status === "Pending" && <button type="button" disabled={busy === booking.id} onClick={() => updateBooking(booking.id, "Confirmed")} className="min-h-12 flex-1 rounded-xl bg-lime px-3 text-sm font-bold text-ink disabled:opacity-40">Confirm Payment</button>}
                      {booking.booking_type === "Open" && booking.status === "Confirmed" && !booking.session_status && <button type="button" disabled={busy === booking.id} onClick={() => startSession(booking.id)} className="min-h-12 flex-1 rounded-xl bg-lime px-3 text-sm font-bold text-ink disabled:opacity-40">{busy === booking.id ? "Starting…" : "Start Deposit Session"}</button>}
                      {booking.session_status === "Active" && <button type="button" disabled={busy === booking.id} onClick={() => openSettlement(booking)} className="min-h-12 flex-1 rounded-xl bg-lime px-3 text-sm font-bold text-ink disabled:opacity-40">Settle Session</button>}
                      {timeUpIds.has(booking.id) && <button type="button" disabled={busy === booking.id} onClick={() => updateBooking(booking.id, "Completed")} className="min-h-12 flex-1 rounded-xl bg-lime px-3 text-sm font-bold text-ink disabled:opacity-40">Complete booking</button>}
                      {!["Cancelled", "Completed"].includes(booking.status) && booking.session_status !== "Active" && <button type="button" disabled={busy === booking.id} onClick={() => updateBooking(booking.id, "Cancelled")} className="min-h-12 rounded-xl border border-red-300/20 px-3 text-sm font-semibold text-red-200 disabled:opacity-40">Cancel</button>}
                    </div>
                  </article>
                ))}
              </div>
              <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b border-white/10 bg-white/[.025] text-[10px] uppercase tracking-wider text-muted"><tr><th className="px-5 py-4">Customer</th><th className="px-5 py-4">Table / time</th><th className="px-5 py-4">Payment</th><th className="px-5 py-4">Amount</th><th className="px-5 py-4">Status / session</th><th className="px-5 py-4">Actions</th></tr></thead>
              <tbody className="divide-y divide-white/[.06]">{bookings.map((booking) => <tr key={booking.id} className={timeUpIds.has(booking.id) ? "bg-red-400/[.08]" : ""}>
                <td className="px-5 py-4"><p className="font-semibold text-white">{booking.customer_name}</p><p className="mt-1 text-xs text-muted">{booking.customer_phone}</p></td>
                <td className="px-5 py-4"><p className="font-semibold text-white">{booking.table_name}</p><p className="tabular-nums mt-1 text-xs text-muted">{booking.start_time.slice(0, 5)} · {booking.booking_type === "Open" ? "Open Table" : `${booking.duration_hours}h`}</p></td>
                <td className="px-5 py-4 text-muted">{booking.payment_method} · {booking.currency}</td><td className="tabular-nums px-5 py-4 font-semibold text-white">{formatCurrency(booking.total_amount, booking.currency)}{booking.booking_type === "Open" && <p className="mt-1 text-xs font-normal text-muted">1-hour deposit</p>}</td>
                <td className="px-5 py-4">
                  <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${booking.status === "Confirmed" ? "bg-lime/10 text-lime" : booking.status === "Cancelled" ? "bg-red-400/10 text-red-300" : booking.status === "Completed" ? "bg-white/10 text-white/70" : "bg-amber-300/10 text-amber-200"}`}>{booking.status}</span>
                  {timeUpIds.has(booking.id) && <p className="mt-2 text-xs font-extrabold text-red-200">TIME UP · {overdueDuration(clock - getHargeisaBookingEndEpoch(booking.booking_date, booking.start_time, booking.duration_hours))} overdue</p>}
                  {booking.booking_type === "Open" && booking.session_status === "Active" && <p className="tabular-nums mt-2 text-xs font-bold text-lime">ACTIVE OPEN TABLE · {elapsed(booking.session_started_at)} · {formatCurrency(booking.deposit_amount, booking.currency)} DEPOSIT PAID</p>}
                  {booking.booking_type === "Open" && booking.session_status === "Ended" && <p className="mt-2 text-xs text-muted">Ended · total <span className="tabular-nums">{formatCurrency(booking.final_total, booking.currency)}</span></p>}
                </td>
                <td className="px-5 py-4"><div className="flex gap-2">
                  {booking.status === "Pending" && <button title="Confirm payment" disabled={busy === booking.id} onClick={() => updateBooking(booking.id, "Confirmed")} className="grid h-8 w-8 place-items-center rounded-lg bg-lime/10 text-lime hover:bg-lime hover:text-ink disabled:opacity-40"><Check size={16} /></button>}
                  {booking.booking_type === "Open" && booking.status === "Confirmed" && !booking.session_status && <button title="Start Open Table session" disabled={busy === booking.id} onClick={() => startSession(booking.id)} className="rounded-lg bg-lime/10 px-3 py-2 text-xs font-bold text-lime hover:bg-lime hover:text-ink disabled:opacity-40">Start Session</button>}
                  {booking.session_status === "Active" && <button title="End session and set final total" disabled={busy === booking.id} onClick={() => openSettlement(booking)} className="rounded-lg bg-lime px-3 py-2 text-xs font-bold text-ink hover:bg-white disabled:opacity-40">End Session & Set Final Total</button>}
                  {timeUpIds.has(booking.id) && <button title="Complete booking" disabled={busy === booking.id} onClick={() => updateBooking(booking.id, "Completed")} className="rounded-lg bg-lime px-3 py-2 text-xs font-bold text-ink hover:bg-white disabled:opacity-40">Complete</button>}
                  {!["Cancelled", "Completed"].includes(booking.status) && booking.session_status !== "Active" && <button title="Cancel booking" disabled={busy === booking.id} onClick={() => updateBooking(booking.id, "Cancelled")} className="grid h-8 w-8 place-items-center rounded-lg bg-red-400/10 text-red-300 hover:bg-red-400 hover:text-white disabled:opacity-40"><X size={16} /></button>}
                </div></td>
              </tr>)}</tbody>
            </table></div>
            </> : <div className="px-5 py-14 text-center"><p className="font-semibold text-white">No bookings found</p><p className="mt-1 text-sm text-muted">Try another date or status filter.</p></div>}
          </div>
        </section>
        <section className="mb-10">
          <button type="button" onClick={() => setLifetimeOpen((open) => !open)} aria-expanded={lifetimeOpen} className="flex min-h-12 w-full items-center justify-between rounded-2xl border border-lime/30 bg-lime/10 px-5 font-bold text-lime transition hover:bg-lime hover:text-ink">
            <span>Lifetime sales</span>
            <ChevronDown size={18} className={`transition-transform ${lifetimeOpen ? "rotate-180" : ""}`} />
          </button>
          {lifetimeOpen && <div className="mt-3 rounded-2xl border border-white/[.08] bg-panel p-5">
            {lifetimeRevenue ? <>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-lime/10 p-4"><p className="text-xs font-bold text-muted">LIFETIME SALES USD</p><p className="tabular-nums mt-1 font-display text-2xl font-bold text-lime">{formatCurrency(lifetimeRevenue.lifetime.usd, "USD")}</p></div>
                <div className="rounded-xl bg-lime/10 p-4"><p className="text-xs font-bold text-muted">LIFETIME SALES SLSH</p><p className="tabular-nums mt-1 font-display text-2xl font-bold text-lime">{formatCurrency(lifetimeRevenue.lifetime.slsh, "SLSH")}</p></div>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm"><thead className="border-b border-white/10 text-xs uppercase tracking-wider text-muted"><tr><th className="px-3 py-3">Date</th><th className="px-3 py-3">USD</th><th className="px-3 py-3">SLSH</th><th className="px-3 py-3">Sessions</th></tr></thead>
                  <tbody className="divide-y divide-white/[.06]">{lifetimeRevenue.daily.map((row) => <tr key={row.date}><td className="px-3 py-3 text-white">{row.date}</td><td className="tabular-nums px-3 py-3 text-white">{formatCurrency(row.usd, "USD")}</td><td className="tabular-nums px-3 py-3 text-white">{formatCurrency(row.slsh, "SLSH")}</td><td className="tabular-nums px-3 py-3 text-muted">{row.count}</td></tr>)}</tbody>
                </table>
              </div>
            </> : <p className="text-sm text-muted">Lifetime sales could not be loaded.</p>}
          </div>}
        </section>
      </section>
      {settlingBooking && <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/85 p-0 backdrop-blur-sm md:items-center md:p-5" onMouseDown={(event) => event.target === event.currentTarget && busy !== settlingBooking.id && setSettlingBooking(null)}>
        <section role="dialog" aria-modal="true" aria-labelledby="settlement-title" className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-white/10 bg-panel p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:rounded-3xl md:p-7">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="eyebrow mb-2">OPEN TABLE SETTLEMENT</p>
              <h2 id="settlement-title" className="font-display text-3xl font-bold text-white">{settlingBooking.table_name}</h2>
            </div>
            <button type="button" disabled={busy === settlingBooking.id} onClick={() => setSettlingBooking(null)} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/10 text-muted hover:text-white disabled:opacity-40" aria-label="Close settlement">×</button>
          </div>
          <p className="mt-3 rounded-xl border border-white/[.08] bg-ink/60 p-3 text-sm text-muted">Deposit paid: <strong className="tabular-nums text-white">{formatCurrency(settlingBooking.deposit_amount, settlingBooking.currency)}</strong><span className="ml-2">· {elapsed(settlingBooking.session_started_at)} elapsed</span></p>
          <form onSubmit={endSession} className="mt-5 space-y-4">
            <label className="field-label">Final total ({settlingBooking.currency}), including deposit
              <input required type="number" inputMode="decimal" min="0" max="99999999" step="0.01" value={finalTotal} onChange={(event) => setFinalTotal(event.target.value)} className="field min-h-12 text-base" />
            </label>
            <p className="text-xs leading-5 text-muted">Enter the full session total. The deposit is already included.</p>
            {settlementError && <p role="alert" className="rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-300">{settlementError}</p>}
            <div className="grid grid-cols-2 gap-3">
              <button type="button" disabled={busy === settlingBooking.id} onClick={() => setSettlingBooking(null)} className="min-h-12 rounded-xl border border-white/10 px-4 text-sm font-bold text-white disabled:opacity-40">Keep session open</button>
              <button type="submit" disabled={busy === settlingBooking.id} className="min-h-12 rounded-xl bg-lime px-4 text-sm font-bold text-ink disabled:opacity-50">{busy === settlingBooking.id ? "Saving…" : "Settle & Close"}</button>
            </div>
          </form>
        </section>
      </div>}
      {transferSession && <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/85 p-0 backdrop-blur-sm md:items-center md:p-5" onMouseDown={(event) => event.target === event.currentTarget && busy !== transferSession.id && setTransferSession(null)}>
        <section role="dialog" aria-modal="true" aria-labelledby="transfer-title" className="w-full max-w-md rounded-t-3xl border border-white/10 bg-panel p-5 md:rounded-3xl md:p-7">
          <div className="flex items-start justify-between gap-4">
            <div><p className="eyebrow mb-2">TABLE TRANSFER / SWAP</p><h2 id="transfer-title" className="font-display text-3xl font-bold text-white">{transferSession.table_name}</h2></div>
            <button type="button" onClick={() => setTransferSession(null)} className="grid h-11 w-11 place-items-center rounded-xl border border-white/10 text-muted hover:text-white" aria-label="Close transfer">×</button>
          </div>
          <form onSubmit={transferActiveSession} className="mt-5 space-y-4">
            <label className="field-label">Destination table
              <select required value={transferSession.table_id} onChange={(event) => setTransferSession((current) => ({ ...current, table_id: event.target.value }))} className="field mt-1">
                <option value="">Choose an available table</option>
                {tables.filter((table) => table.id !== transferSession.source_table_id && table.status === "Available" && !table.walk_in_occupied).map((table) => <option key={table.id} value={table.id}>{table.name}</option>)}
              </select>
            </label>
            <p className="text-xs leading-5 text-muted">The timer, elapsed time, and payment state stay with the session.</p>
            <button type="submit" disabled={busy === transferSession.id || !transferSession.table_id} className="min-h-12 w-full rounded-xl bg-lime px-4 text-sm font-bold text-ink disabled:opacity-50">{busy === transferSession.id ? "Transferring…" : "Transfer session"}</button>
          </form>
        </section>
      </div>}
    </main>
  );
}

export default function AdminPage() {
  return (
    <AdminErrorBoundary>
      <AdminPageContent />
    </AdminErrorBoundary>
  );
}
