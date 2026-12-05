import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUpRight, CircleCheck, CircleDot, Clock3, LoaderCircle, ShieldCheck } from "lucide-react";
import { apiRequest } from "../lib/api.js";
import { BOOKING_CONFLICT_MESSAGE, bookingOverlaps, formatCurrency, timeToMinutes } from "../../../shared/booking.js";
import BookingForm from "../components/BookingForm.jsx";
import TopBar from "../components/TopBar.jsx";

function localDateString(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

export default function HomePage() {
  const [tables, setTables] = useState([]);
  const [settings, setSettings] = useState(null);
  const [bookings, setBookings] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [date, setDate] = useState(localDateString());
  const [time, setTime] = useState("10:00");
  const [duration, setDuration] = useState(1);
  const [bookingType, setBookingType] = useState("Fixed");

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
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const availableCount = useMemo(() => tables.filter((table) =>
    table.status === "Available" &&
    !table.walk_in_occupied &&
    (bookingType === "Open" || timeToMinutes(time) + duration * 60 <= 24 * 60) &&
    !bookingOverlaps(bookings, table.id, time, bookingType === "Open" ? 1 : duration, bookingType)
  ).length, [tables, bookings, time, duration, bookingType]);

  async function createBooking(booking) {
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
    await apiRequest("/api/bookings", { method: "POST", body: JSON.stringify(booking) });
    setSelected(null);
    await refresh();
    setNotice(booking.booking_type === "Open"
      ? "Payment submitted! Your Open Table booking is pending owner confirmation."
      : "Payment submitted! Your booking is pending owner confirmation.");
  }

  return (
    <main className="min-h-screen bg-ink">
      <TopBar />
      <section className="hero-wrap relative overflow-hidden px-5 pb-16 pt-16 sm:px-10 sm:pb-24 sm:pt-24">
        <div className="pointer-events-none absolute -right-36 -top-32 h-[440px] w-[440px] rounded-full border border-lime/10" />
        <div className="pointer-events-none absolute -right-12 -top-8 h-[300px] w-[300px] rounded-full border border-lime/10" />
        <div className="relative mx-auto max-w-7xl">
          <p className="eyebrow mb-5 flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-lime shadow-[0_0_14px_#d1f36a]" /> GOOD GAMES. GREAT COMPANY.</p>
          <h1 className="max-w-3xl font-display text-6xl font-bold uppercase leading-[.9] tracking-tight text-white sm:text-8xl">
            Your next<br /><span className="text-lime">break</span> starts here.
          </h1>
          <p className="mt-7 max-w-lg text-base leading-7 text-muted sm:text-lg">Claim your table, line up the shot, and make it a night to remember. Your game is waiting.</p>
          <a href="#tables" className="mt-8 inline-flex items-center gap-2 rounded-xl bg-lime px-5 py-3.5 text-sm font-bold text-ink transition hover:bg-white">Find your table <ArrowDown size={16} /></a>
        </div>
      </section>
      <section id="tables" className="mx-auto max-w-7xl px-5 pb-24 pt-9 sm:px-10">
        <div className="mb-8 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="eyebrow mb-3">PICK YOUR TABLE</p>
            <h2 className="font-display text-4xl font-bold text-white sm:text-5xl">The tables are <span className="text-lime">set.</span></h2>
            <p className="mt-2 text-sm text-muted">Choose your time to see live availability.</p>
          </div>
          <div className="grid grid-cols-2 gap-3 rounded-2xl border border-white/10 bg-panel p-3 sm:grid-cols-4">
            <label className="field-label">Date<input type="date" value={date} min={new Date().toLocaleDateString("en-CA")} onChange={(event) => setDate(event.target.value)} className="field mt-1 min-w-0 px-2 py-2 text-xs" /></label>
            <label className="field-label">Start<input type="time" value={time} onChange={(event) => setTime(event.target.value)} className="field mt-1 min-w-0 px-2 py-2 text-xs" /></label>
            <label className="field-label">Booking<select value={bookingType} onChange={(event) => setBookingType(event.target.value)} className="field mt-1 min-w-0 px-2 py-2 text-xs"><option value="Fixed">Fixed time</option><option value="Open">Open Table</option></select></label>
            {bookingType === "Fixed"
              ? <label className="field-label">Hours<select value={duration} onChange={(event) => setDuration(Number(event.target.value))} className="field mt-1 min-w-0 px-2 py-2 text-xs">{[1, 2, 3, 4, 5, 6, 8, 10, 12].map((hours) => <option key={hours} value={hours}>{hours}h</option>)}</select></label>
              : <p className="self-end pb-2 text-xs text-muted">1-hour deposit · no fixed end time</p>}
          </div>
        </div>
        <div className="mb-5 flex items-center justify-between border-b border-white/10 pb-4">
          <p className="text-sm text-muted"><span className="font-bold text-white">{availableCount}</span> of {tables.length} tables available</p>
          <p className="hidden items-center gap-2 text-xs text-muted sm:flex"><span className="h-2 w-2 rounded-full bg-lime" /> Available <span className="ml-3 h-2 w-2 rounded-full bg-white/25" /> Unavailable</p>
        </div>
        {notice && <p role="status" className="mb-5 rounded-xl border border-lime/20 bg-lime/10 px-4 py-3 text-sm text-lime">{notice}</p>}
        {error && <p role="alert" className="mb-5 rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-300">{error}</p>}
        {loading ? <div className="flex justify-center py-20"><LoaderCircle className="animate-spin text-lime" /></div> : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {tables.map((table, index) => {
              const isAvailable = table.status === "Available" && !table.walk_in_occupied &&
                (bookingType === "Open" || timeToMinutes(time) + duration * 60 <= 24 * 60) &&
                !bookingOverlaps(bookings, table.id, time, bookingType === "Open" ? 1 : duration, bookingType);
              const reason = table.walk_in_occupied ? "Occupied for walk-in" : table.status === "Maintenance" ? "Under maintenance" : "Booked for this time";
              return (
                <article key={table.id} className={`table-card group relative overflow-hidden rounded-2xl border p-5 transition ${isAvailable ? "border-white/10 bg-panel hover:-translate-y-1 hover:border-lime/50" : "border-white/[.06] bg-panel/60"}`} style={{ animationDelay: `${index * 45}ms` }}>
                  <div className="mb-8 flex items-center justify-between">
                    <span className="grid h-9 w-9 place-items-center rounded-full border border-white/10 text-muted"><CircleDot size={17} /></span>
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${isAvailable ? "bg-lime/10 text-lime" : "bg-white/[.06] text-muted"}`}><span className={`h-1.5 w-1.5 rounded-full ${isAvailable ? "bg-lime" : "bg-muted"}`} />{isAvailable ? "Available" : reason}</span>
                  </div>
                  <h3 className="font-display text-3xl font-bold text-white">{table.name}</h3>
                  <div className="mt-3 flex items-center justify-between">
                    <div className="text-sm text-muted">
                      <p className="flex items-center gap-1.5"><Clock3 size={14} />{settings ? formatCurrency(settings.hourly_rate_usd, "USD") : "—"}<span className="text-xs">/ hr</span></p>
                      {settings?.hourly_rate_slsh !== null && settings?.hourly_rate_slsh !== undefined && <p className="mt-1 text-xs">{formatCurrency(settings.hourly_rate_slsh, "SLSH")} / hr</p>}
                    </div>
                    <button disabled={!isAvailable} onClick={() => setSelected(table)} className="grid h-9 w-9 place-items-center rounded-full bg-white/5 text-white transition group-hover:bg-lime group-hover:text-ink disabled:cursor-not-allowed disabled:opacity-30" aria-label={`Book ${table.name}`}><ArrowUpRight size={18} /></button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {!loading && tables.length === 0 && !error && <p className="py-16 text-center text-muted">No tables are configured yet.</p>}
        <div className="mt-10 flex flex-col gap-4 rounded-2xl border border-white/10 bg-panel p-5 sm:flex-row sm:items-center sm:justify-between sm:px-7">
          <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-full bg-lime/10 text-lime"><ShieldCheck size={20} /></span><div><p className="text-sm font-bold text-white">Secure booking, simple payment</p><p className="mt-1 text-xs text-muted">Pay with Zaad or eDahab. Your table is confirmed once payment is verified.</p></div></div>
          <p className="flex items-center gap-2 text-xs text-muted"><CircleCheck size={15} className="text-lime" /> Live availability checks</p>
        </div>
      </section>
      <footer className="border-t border-white/10 px-5 py-6 text-center text-xs text-muted sm:px-10">© {new Date().getFullYear()} BIG-SHOT Pool Hall. Rack ’em up.</footer>
      {selected && settings && <BookingForm table={selected} bookings={bookings} settings={settings} bookingType={bookingType} slot={{ date, time, duration }} onClose={() => setSelected(null)} onBooked={createBooking} />}
    </main>
  );
}
