import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUpRight, CircleCheck, CircleDot, Clock3, ShieldCheck } from "lucide-react";
import { apiRequest } from "../lib/api.js";
import { BOOKING_CONFLICT_MESSAGE, bookingOverlaps, formatCurrency, timeToMinutes } from "../../../shared/booking.js";
import {
  formatHargeisaDate,
  formatHargeisaTime,
  getHargeisaDateTime,
  getUpcomingHargeisaHourSlots,
  isHargeisaStartTimePast,
  normalizeBookingStartGraceMinutes,
} from "../../../shared/time.js";
import { buildBookingConfirmation } from "../../../shared/booking-confirmation.js";
import BookingForm from "../components/BookingForm.jsx";
import TopBar from "../components/TopBar.jsx";

export default function HomePage() {
  const [tables, setTables] = useState([]);
  const [settings, setSettings] = useState(null);
  const [bookings, setBookings] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [bookingConfirmation, setBookingConfirmation] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem("bigshot:booking-confirmation") || "null");
    } catch {
      return null;
    }
  });
  const [trackedBooking, setTrackedBooking] = useState(() => {
    try {
      const stored = sessionStorage.getItem("bigshot:booking");
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });
  const [clock, setClock] = useState(Date.now);
  const [date, setDate] = useState(() => getHargeisaDateTime().date);
  const [time, setTime] = useState(() => getHargeisaDateTime().time);
  const [duration, setDuration] = useState(1);
  const [bookingType, setBookingType] = useState("Fixed");
  const [editingBooking, setEditingBooking] = useState(false);
  const [bookingEdit, setBookingEdit] = useState(null);
  const [bookingActionBusy, setBookingActionBusy] = useState(false);
  const [bookingActionError, setBookingActionError] = useState("");
  const hargeisaNow = getHargeisaDateTime(clock);
  const bookingStartGraceMinutes = normalizeBookingStartGraceMinutes(import.meta.env.VITE_BOOKING_START_GRACE_MINUTES);
  const startTimeIsPast = isHargeisaStartTimePast(
    date,
    time,
    clock,
    bookingStartGraceMinutes,
  );
  const upcomingSlots = getUpcomingHargeisaHourSlots(clock);

  const refresh = useCallback(async () => {
    setError("");
    try {
      const [tableResult, availability, settingsResult] = await Promise.all([
        apiRequest("/api/tables"),
        apiRequest(`/api/availability?booking_date=${encodeURIComponent(date)}`),
        apiRequest("/api/settings"),
      ]);
      setTables(tableResult.tables);
      setBookings(availability.bookings);
      setSettings(settingsResult.settings);
    } catch (reason) {
      setError(reason instanceof TypeError || reason.message === "Failed to fetch"
        ? "We couldn't reach the live booking service."
        : reason.message || "Table availability couldn't be loaded.");
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (!tables.length || selected) return;
    try {
      const checkout = JSON.parse(sessionStorage.getItem("bigshot:checkout") || "null");
      if (checkout?.step === "dial" || checkout?.step === "details") {
        const restoredTable = tables.find((table) => table.id === checkout.table_id);
        if (restoredTable) setSelected(restoredTable);
      }
    } catch {
      // Ignore invalid saved checkout state.
    }
  }, [tables, selected]);

  useEffect(() => {
    if (!trackedBooking?.id || trackedBooking.status === "Cancelled" || trackedBooking.status === "Completed") return undefined;
    let active = true;
    const poll = async () => {
      try {
        const result = await apiRequest(`/api/bookings/${trackedBooking.id}`);
        if (!active) return;
        setTrackedBooking(result.booking);
        sessionStorage.setItem("bigshot:booking", JSON.stringify(result.booking));
      } catch {
        // Keep the last known state while temporary network errors occur.
      }
    };
    poll();
    const timer = window.setInterval(poll, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [trackedBooking?.id, trackedBooking?.status]);

  function startBookingEdit() {
    setBookingEdit({
      booking_date: trackedBooking.booking_date,
      start_time: trackedBooking.start_time,
      duration_hours: trackedBooking.duration_hours,
    });
    setBookingActionError("");
    setEditingBooking(true);
    window.requestAnimationFrame(() => {
      document.getElementById("tracked-booking")?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  async function saveBookingEdit(event) {
    event.preventDefault();
    setBookingActionBusy(true);
    setBookingActionError("");
    try {
      const result = await apiRequest(`/api/bookings/${trackedBooking.id}`, {
        method: "PATCH",
        body: JSON.stringify(bookingEdit),
      });
      setTrackedBooking(result.booking);
      sessionStorage.setItem("bigshot:booking", JSON.stringify(result.booking));
      setEditingBooking(false);
      setNotice("Booking updated. Your new time is saved.");
      await refresh();
    } catch (reason) {
      setBookingActionError(reason.message || "The booking could not be updated.");
    } finally {
      setBookingActionBusy(false);
    }
  }

  async function cancelTrackedBooking() {
    if (!window.confirm("Cancel this booking? The table will become available again.")) return;
    setBookingActionBusy(true);
    setBookingActionError("");
    try {
      await apiRequest(`/api/bookings/${trackedBooking.id}`, { method: "DELETE" });
      sessionStorage.removeItem("bigshot:booking");
      sessionStorage.removeItem("bigshot:checkout");
      setTrackedBooking(null);
      setEditingBooking(false);
      setNotice("Booking cancelled. The table is available again.");
      await refresh();
    } catch (reason) {
      setBookingActionError(reason.message || "The booking could not be cancelled.");
    } finally {
      setBookingActionBusy(false);
    }
  }

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  function retryAvailability() {
    setLoading(true);
    refresh();
  }

  const availableCount = useMemo(() => tables.filter((table) =>
    table.status === "Available" &&
    !table.walk_in_occupied &&
    !startTimeIsPast &&
    (bookingType === "Open" || timeToMinutes(time) + duration * 60 <= 24 * 60) &&
    !bookingOverlaps(bookings, table.id, time, bookingType === "Open" ? 1 : duration, bookingType)
  ).length, [tables, bookings, time, duration, bookingType, startTimeIsPast]);

  async function createBooking(booking) {
    if (isHargeisaStartTimePast(
      booking.booking_date,
      booking.start_time,
      Date.now(),
      bookingStartGraceMinutes,
    )) {
      throw new Error("The selected start time has already passed in Hargeisa time.");
    }
    const [tableResult, availability, settingsResult] = await Promise.all([
      apiRequest("/api/tables"),
      apiRequest(`/api/availability?booking_date=${encodeURIComponent(booking.booking_date)}`),
      apiRequest("/api/settings"),
    ]);
    setSettings(settingsResult.settings);
    const currentTable = tableResult.tables.find((candidate) => candidate.id === booking.table_id);
    if (!currentTable || currentTable.status !== "Available" || currentTable.walk_in_occupied) {
      throw new Error("This table is currently unavailable.");
    }
    if (bookingOverlaps(availability.bookings, booking.table_id, booking.start_time, booking.duration_hours, booking.booking_type)) {
      throw new Error(BOOKING_CONFLICT_MESSAGE);
    }
    const rate = booking.currency === "USD" ? settingsResult.settings.hourly_rate_usd : settingsResult.settings.hourly_rate_slsh;
    if (rate === null) throw new Error("SLSH pricing has not been configured by the hall.");
    const currentTotal = Number((Number(rate) * booking.duration_hours).toFixed(2));
    if (Number(booking.total_amount.toFixed(2)) !== currentTotal) {
      throw new Error("The price changed. Please review the updated total and try again.");
    }
    if (isHargeisaStartTimePast(
      booking.booking_date,
      booking.start_time,
      Date.now(),
      bookingStartGraceMinutes,
    )) {
      throw new Error("The selected start time has already passed in Hargeisa time.");
    }
    const result = await apiRequest("/api/bookings", { method: "POST", body: JSON.stringify(booking) });
    const nextBooking = { ...result.booking, table_id: booking.table_id };
    const confirmation = buildBookingConfirmation({
      ...nextBooking,
      table_name: currentTable.name,
      payment_method: booking.payment_method,
    });
    sessionStorage.setItem("bigshot:booking", JSON.stringify(nextBooking));
    sessionStorage.setItem("bigshot:booking-confirmation", JSON.stringify(confirmation));
    sessionStorage.removeItem("bigshot:checkout");
    setTrackedBooking(nextBooking);
    setBookingConfirmation(confirmation);
    setSelected(null);
    await refresh();
    setNotice("");
    return nextBooking;
  }

  return (
    <main className="min-h-screen bg-ink">
      <TopBar />
      <section className="hero-wrap relative overflow-hidden px-5 pb-8 pt-8 md:px-10 md:pb-24 md:pt-24">
        <div className="pointer-events-none absolute -right-36 -top-32 h-[440px] w-[440px] rounded-full border border-lime/10" />
        <div className="pointer-events-none absolute -right-12 -top-8 h-[300px] w-[300px] rounded-full border border-lime/10" />
        <div className="relative mx-auto max-w-7xl">
          <p className="eyebrow mb-2 flex items-center gap-2 md:mb-5"><span className="h-2 w-2 rounded-full bg-lime shadow-[0_0_14px_#d1f36a]" /> GOOD GAMES. GREAT COMPANY.</p>
          <h1 className="max-w-3xl font-display text-5xl font-bold uppercase leading-[.9] tracking-tight text-white md:text-8xl">
            Your next<br /><span className="text-lime">break</span> starts here.
          </h1>
          <p className="mt-5 max-w-[65ch] text-sm leading-6 text-muted md:mt-7 md:text-lg md:leading-7">Claim your table, line up the shot, and make it a night to remember. Your game is waiting.</p>
          <a href="#tables" className="group mt-6 inline-flex min-h-12 items-center gap-2 rounded-xl bg-lime px-5 py-3.5 text-sm font-bold text-ink transition hover:bg-white md:mt-8">Find your table <ArrowDown size={16} className="transition-transform group-hover:translate-y-0.5" /></a>
        </div>
      </section>
      <section id="tables" className="scroll-mt-6 mx-auto max-w-7xl px-5 pb-24 pt-6 md:px-10 md:pt-9">
        <div className="mb-6 flex flex-col gap-4 md:mb-8 md:gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="eyebrow mb-1 md:mb-3">PICK YOUR TABLE</p>
            <h2 className="font-display text-4xl font-bold text-white md:text-5xl">The tables are <span className="text-lime">set.</span></h2>
            <p className="mt-2 max-w-[65ch] text-sm leading-6 text-muted">Choose your time to see live availability.</p>
          </div>
          <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-white/[.08] bg-panel/80 p-3 md:grid-cols-4 md:gap-3 md:p-5">
            <label className="field-label">Date (Hargeisa)<input type="date" value={date} min={hargeisaNow.date} onChange={(event) => setDate(event.target.value)} className="field mt-1 min-w-0 px-2 py-2 text-xs" /></label>
            <label className="field-label">Start time (UTC+3)<input type="time" value={time} onChange={(event) => setTime(event.target.value)} className="field mt-1 min-w-0 px-2 py-2 text-xs" /></label>
            <label className="field-label">Booking<select value={bookingType} onChange={(event) => setBookingType(event.target.value)} className="field mt-1 min-w-0 px-2 py-2 text-xs"><option value="Fixed">Fixed time</option><option value="Open">Open Table</option></select></label>
            {bookingType === "Fixed"
              ? <label className="field-label">Hours<select value={duration} onChange={(event) => setDuration(Number(event.target.value))} className="field mt-1 min-w-0 px-2 py-2 text-xs">{[1, 2, 3, 4, 5, 6, 8, 10, 12].map((hours) => <option key={hours} value={hours}>{hours}h</option>)}</select></label>
              : <p className="self-end pb-2 text-xs text-muted">1-hour deposit · no fixed end time</p>}
            <div className="col-span-2 flex flex-wrap items-center gap-2 md:col-span-4">
              <p className="mr-auto text-xs text-muted">Hargeisa time <time className="ml-1 font-bold tabular-nums text-white">{formatHargeisaTime(clock, { seconds: true })}</time></p>
              <button type="button" onClick={() => {
                const current = Date.now();
                const currentHargeisa = getHargeisaDateTime(current);
                setClock(current);
                setDate(currentHargeisa.date);
                setTime(currentHargeisa.time);
              }} className="min-h-9 rounded-lg border border-lime/30 bg-lime/10 px-3 text-xs font-bold text-lime hover:bg-lime hover:text-ink">Start now · {hargeisaNow.time}</button>
              <span className="basis-full text-[10px] font-bold uppercase tracking-wider text-muted">Upcoming hourly starts</span>
              {upcomingSlots.map((slot) => <button key={`${slot.date}-${slot.time}`} type="button" onClick={() => {
                setDate(slot.date);
                setTime(slot.time);
              }} className="min-h-9 rounded-lg border border-white/10 px-3 text-xs font-semibold text-muted hover:border-white/30 hover:text-white">
                {slot.time}{slot.date !== hargeisaNow.date ? ` · ${slot.date.slice(5)}` : ""}
              </button>)}
            </div>
          </div>
        </div>
        <div className="mb-5 flex items-center justify-between border-b border-white/[.08] pb-4">
          <p className="text-sm text-muted"><span className="tabular-nums font-bold text-white">{availableCount}</span> of <span className="tabular-nums">{tables.length}</span> tables available</p>
          <p className="hidden items-center gap-2 text-xs text-muted md:flex"><span className="h-2 w-2 rounded-full bg-lime" /> Available <span className="ml-3 h-2 w-2 rounded-full bg-white/25" /> Unavailable</p>
        </div>
        {trackedBooking && <div id="tracked-booking" role="status" className={`mb-5 rounded-2xl border p-4 text-sm ${trackedBooking.status === "Confirmed" ? "border-lime/30 bg-lime/10" : "border-white/10 bg-panel"}`}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className={`font-bold ${trackedBooking.status === "Confirmed" ? "text-lime" : "text-white"}`}>
                {trackedBooking.status === "Confirmed" ? "Confirmed" : trackedBooking.status === "Cancelled" ? "Cancelled" : trackedBooking.status === "Completed" ? "Completed" : "Pending owner confirmation"}
              </p>
              {trackedBooking.booking_date && trackedBooking.start_time && <p className="mt-1 text-muted">
                {formatHargeisaDate(trackedBooking.booking_date, { weekday: "short", month: "short", day: "numeric" })}
                <span className="mx-2 text-white/20">·</span>
                <span className="tabular-nums">{trackedBooking.start_time}</span>
                {trackedBooking.booking_type !== "Open" && <><span className="mx-2 text-white/20">·</span>{trackedBooking.duration_hours}h</>}
              </p>}
            </div>
            {["Pending", "Confirmed"].includes(trackedBooking.status) && !editingBooking && <div className="flex flex-wrap gap-2">
              <button type="button" onClick={startBookingEdit} className="min-h-10 rounded-xl border border-lime/30 px-4 font-bold text-lime transition hover:bg-lime hover:text-ink">Modify Time</button>
              <button type="button" disabled={bookingActionBusy} onClick={cancelTrackedBooking} className="min-h-10 rounded-xl border border-red-300/30 px-4 font-bold text-red-200 transition hover:bg-red-300/10 disabled:opacity-50">Cancel Booking</button>
            </div>}
          </div>
          {editingBooking && <form onSubmit={saveBookingEdit} className="mt-4 grid gap-3 border-t border-white/10 pt-4 sm:grid-cols-3">
            <label className="field-label">Date (Hargeisa)<input type="date" required min={hargeisaNow.date} value={bookingEdit?.booking_date || ""} onChange={(event) => setBookingEdit((current) => ({ ...current, booking_date: event.target.value }))} className="field mt-1" /></label>
            <label className="field-label">Start time (UTC+3)<input type="time" required value={bookingEdit?.start_time || ""} onChange={(event) => setBookingEdit((current) => ({ ...current, start_time: event.target.value }))} className="field mt-1" /></label>
            {trackedBooking.booking_type === "Open"
              ? <p className="self-end pb-2 text-xs text-muted">Open Table · 1-hour deposit</p>
              : <label className="field-label">Duration<select value={bookingEdit?.duration_hours || 1} onChange={(event) => setBookingEdit((current) => ({ ...current, duration_hours: Number(event.target.value) }))} className="field mt-1">{[1, 2, 3, 4, 5, 6, 8, 10, 12].map((hours) => <option key={hours} value={hours}>{hours}h</option>)}</select></label>}
            <div className="flex flex-wrap gap-2 sm:col-span-3">
              <button type="submit" disabled={bookingActionBusy} className="min-h-10 rounded-xl bg-lime px-4 font-bold text-ink disabled:opacity-50">{bookingActionBusy ? "Saving…" : "Save Changes"}</button>
              <button type="button" disabled={bookingActionBusy} onClick={() => setEditingBooking(false)} className="min-h-10 rounded-xl border border-white/10 px-4 font-bold text-white hover:border-white/30 disabled:opacity-50">Close</button>
            </div>
          </form>}
          {bookingActionError && <p role="alert" className="mt-3 rounded-xl border border-red-400/20 bg-red-400/10 px-3 py-2 text-red-200">{bookingActionError}</p>}
        </div>}
        {notice && <p role="status" className="mb-5 rounded-xl border border-lime/20 bg-lime/10 px-4 py-3 text-sm text-lime">{notice}</p>}
        {bookingConfirmation && <div role="status" className="mb-5 rounded-2xl border border-lime/30 bg-lime/10 p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="font-bold text-lime">Payment submitted · pending owner confirmation</p>
              <p className="mt-1 text-sm text-white">
                {bookingConfirmation.tableName}
                {bookingConfirmation.reference && <span className="text-muted"> · Reference {bookingConfirmation.reference.slice(0, 8).toUpperCase()}</span>}
              </p>
              <p className="mt-1 text-xs text-muted">
                {bookingConfirmation.bookingType === "Open"
                  ? "Open Table"
                  : `${formatHargeisaDate(bookingConfirmation.bookingDate, { weekday: "short", month: "short", day: "numeric" })} · ${bookingConfirmation.startTime} · ${bookingConfirmation.durationHours}h`}
                <span className="mx-2 text-white/20">·</span>{bookingConfirmation.paymentMethod}
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => {
                sessionStorage.removeItem("bigshot:booking-confirmation");
                setBookingConfirmation(null);
              }} className="min-h-10 rounded-xl border border-white/10 px-3 text-xs font-bold text-muted hover:text-white">Dismiss</button>
              <button type="button" onClick={() => document.getElementById("tracked-booking")?.scrollIntoView({ behavior: "smooth", block: "center" })} className="min-h-10 rounded-xl border border-lime/30 px-3 text-xs font-bold text-lime hover:bg-lime hover:text-ink">View booking</button>
            </div>
          </div>
        </div>}
        {error && <div role="alert" className="mb-5 flex flex-col gap-4 rounded-2xl border border-red-400/20 bg-red-400/[.06] p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-semibold text-red-200">Live availability is temporarily unavailable</p>
            <p className="mt-1 text-sm text-red-200/80">{error}</p>
            <p className="mt-2 text-xs leading-5 text-muted">Check your internet connection. If the problem continues, ask the hall owner to verify the booking API configuration.</p>
          </div>
          <button type="button" onClick={retryAvailability} disabled={loading} className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl border border-red-300/20 px-4 text-sm font-bold text-red-100 transition hover:border-red-200/50 hover:bg-red-300/10 disabled:opacity-50">
            {loading ? "Retrying…" : "Retry availability"}
          </button>
        </div>}
        {loading ? (
          <div role="status" aria-label="Loading table availability" className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <span className="sr-only">Loading table availability…</span>
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} aria-hidden="true" className="min-h-52 animate-pulse rounded-2xl border border-white/[.06] bg-panel/70 p-6">
                <div className="mb-8 flex justify-between"><span className="h-9 w-9 rounded-full bg-white/[.06]" /><span className="h-6 w-20 rounded-full bg-white/[.06]" /></div>
                <div className="h-8 w-28 rounded bg-white/[.06]" />
                <div className="mt-4 h-4 w-24 rounded bg-white/[.06]" />
                <div className="mt-6 h-10 rounded-xl bg-white/[.06]" />
              </div>
            ))}
          </div>
        ) : tables.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {tables.map((table, index) => {
              const isAvailable = table.status === "Available" && !table.walk_in_occupied &&
                !startTimeIsPast &&
                (bookingType === "Open" || timeToMinutes(time) + duration * 60 <= 24 * 60) &&
                !bookingOverlaps(bookings, table.id, time, bookingType === "Open" ? 1 : duration, bookingType);
              const hasTrackedBooking = ["Pending", "Confirmed"].includes(trackedBooking?.status) &&
                trackedBooking.table_id === table.id;
              const reason = startTimeIsPast ? "Start time has passed" : table.walk_in_occupied ? "Occupied for walk-in" : table.status === "Maintenance" ? "Under maintenance" : "Booked for this time";
              return (
                <article key={table.id} className={`table-card group relative flex min-h-56 flex-col overflow-hidden rounded-2xl border p-5 transition duration-200 md:p-6 ${isAvailable ? "border-white/[.08] bg-panel hover:-translate-y-1 hover:border-lime/40 hover:bg-[#1d211b]" : "border-white/[.06] bg-panel/60"}`} style={{ animationDelay: `${index * 45}ms` }}>
                  <div className="mb-7 flex items-center justify-between gap-2">
                    <span className="grid h-10 w-10 place-items-center rounded-xl border border-white/10 bg-white/[.025] text-muted"><CircleDot size={18} /></span>
                    <span className={`inline-flex max-w-[70%] items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${isAvailable ? "bg-lime/10 text-lime" : "bg-white/[.06] text-muted"}`}><span className={`h-1.5 w-1.5 shrink-0 rounded-full ${isAvailable ? "bg-lime" : "bg-muted"}`} />{isAvailable ? "Available" : reason}</span>
                  </div>
                  <p className="eyebrow mb-1 text-[9px]">TABLE</p>
                  <h3 className="font-display text-3xl font-bold tracking-tight text-white">{table.name}</h3>
                  <div className="mt-3 flex-1 space-y-2 text-sm text-muted">
                    <p className="flex items-center gap-1.5"><Clock3 size={14} /><span className="tabular-nums">{time}</span><span className="text-white/20">·</span>{bookingType === "Open" ? "Open Table" : `${duration} ${duration === 1 ? "hour" : "hours"}`}</p>
                    <p><span className="tabular-nums">{settings ? formatCurrency(settings.hourly_rate_usd, "USD") : "—"}</span><span className="text-xs"> / hr</span></p>
                    {settings?.hourly_rate_slsh !== null && settings?.hourly_rate_slsh !== undefined && <p className="text-xs"><span className="tabular-nums">{formatCurrency(settings.hourly_rate_slsh, "SLSH")}</span> / hr</p>}
                  </div>
                  {hasTrackedBooking ? (
                    <div className="mt-5 grid grid-cols-2 gap-2">
                      <button type="button" onClick={startBookingEdit} className="flex min-h-12 items-center justify-center rounded-xl border border-lime/30 px-2 text-xs font-bold text-lime transition hover:bg-lime hover:text-ink md:min-h-10">Modify Time</button>
                      <button type="button" disabled={bookingActionBusy} onClick={cancelTrackedBooking} className="flex min-h-12 items-center justify-center rounded-xl border border-red-300/30 px-2 text-xs font-bold text-red-200 transition hover:bg-red-300/10 disabled:opacity-50 md:min-h-10">Cancel Booking</button>
                    </div>
                  ) : (
                    <button disabled={!isAvailable} onClick={() => setSelected(table)} className="mt-5 flex min-h-12 w-full items-center justify-between rounded-xl border border-white/10 bg-white/[.025] px-3 text-sm font-bold text-white transition hover:border-lime/40 hover:bg-lime hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 md:min-h-10 md:text-xs" aria-label={`Reserve ${table.name}`}>
                      {isAvailable ? "Reserve table" : "Unavailable"}<ArrowUpRight size={16} />
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        ) : null}
        {!loading && tables.length === 0 && !error && <div className="rounded-2xl border border-white/[.08] bg-panel px-6 py-10 text-center md:py-12">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-white/10 bg-white/[.025] text-muted"><CircleDot size={20} /></span>
          <p className="mt-4 font-semibold text-white">No tables are available yet</p>
          <p className="mx-auto mt-2 max-w-[55ch] text-sm leading-6 text-muted">The hall has not returned any tables. If this seems unexpected, the owner may need to add tables in the dashboard.</p>
          <button type="button" onClick={retryAvailability} disabled={loading} className="mt-5 inline-flex min-h-10 items-center justify-center rounded-xl border border-white/10 px-4 text-sm font-bold text-white transition hover:border-lime/40 hover:text-lime disabled:opacity-50">
            Retry availability
          </button>
        </div>}
        <div className="mt-10 flex flex-col gap-4 rounded-2xl border border-white/[.08] bg-panel p-6 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-full bg-lime/10 text-lime"><ShieldCheck size={20} /></span><div><p className="text-sm font-bold text-white">Secure booking, simple payment</p><p className="mt-1 text-xs text-muted">Pay with Zaad or eDahab. Your table is confirmed once payment is verified.</p></div></div>
          <p className="flex items-center gap-2 text-xs text-muted"><CircleCheck size={15} className="text-lime" /> Live availability checks</p>
        </div>
      </section>
      <footer className="border-t border-white/10 px-5 py-6 text-center text-xs text-muted sm:px-10">© {hargeisaNow.year} BIG-SHOT Pool Hall. Rack ’em up.</footer>
      {selected && settings && <BookingForm
        table={selected}
        bookings={bookings}
        settings={settings}
        bookingType={bookingType}
        slot={{ date, time, duration }}
        now={clock}
        onClose={() => setSelected(null)}
        onBooked={createBooking}
        trackedBooking={trackedBooking}
        onCancelTrackedBooking={cancelTrackedBooking}
        onTrackedBookingUpdated={(booking) => {
          setTrackedBooking(booking);
          sessionStorage.setItem("bigshot:booking", JSON.stringify(booking));
          setNotice("Booking updated. Your new time is saved.");
          refresh();
        }}
      />}
    </main>
  );
}
