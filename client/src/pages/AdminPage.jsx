import { useCallback, useEffect, useState } from "react";
import { Check, CircleDollarSign, LoaderCircle, LogOut, RefreshCw, Shield, X } from "lucide-react";
import TopBar from "../components/TopBar.jsx";
import { apiRequest } from "../lib/api.js";
import { supabase } from "../lib/supabase.js";

function dateToday() {
  return new Date().toLocaleDateString("en-CA");
}

export default function AdminPage() {
  const [session, setSession] = useState(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [date, setDate] = useState(dateToday());
  const [statusFilter, setStatusFilter] = useState("All");
  const [bookings, setBookings] = useState([]);
  const [tables, setTables] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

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
    setError("");
    try {
      const params = new URLSearchParams({ date });
      if (statusFilter !== "All") params.set("status", statusFilter);
      const [bookingResult, tableResult] = await Promise.all([
        apiRequest(`/api/admin/bookings?${params}`, { token: session.access_token }),
        apiRequest("/api/admin/tables", { token: session.access_token }),
      ]);
      setBookings(bookingResult.bookings);
      setTables(tableResult.tables);
    } catch (reason) {
      setError(reason.message);
    }
  }, [session, date, statusFilter]);

  useEffect(() => { loadData(); }, [loadData]);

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

  async function logout() {
    await supabase.auth.signOut();
    setBookings([]);
    setTables([]);
  }

  if (checking) return <main className="min-h-screen bg-ink"><TopBar admin /><div className="flex justify-center py-32"><LoaderCircle className="animate-spin text-lime" /></div></main>;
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
  return (
    <main className="min-h-screen bg-ink">
      <TopBar admin />
      <section className="mx-auto max-w-7xl px-5 py-10 sm:px-10">
        <div className="mb-9 flex flex-wrap items-end justify-between gap-5">
          <div><p className="eyebrow mb-2">HALL CONTROL</p><h1 className="font-display text-5xl font-bold text-white">Dashboard<span className="text-lime">.</span></h1><p className="mt-2 text-sm text-muted">Manage reservations, walk-ins, and table pricing.</p></div>
          <button onClick={logout} className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-muted hover:border-white/30 hover:text-white"><LogOut size={15} /> Sign out</button>
        </div>
        {error && <p role="alert" className="mb-5 rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-300">{error}</p>}
        <div className="mb-10 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-panel p-5"><p className="text-xs font-bold tracking-wider text-muted">TOTAL TABLES</p><p className="mt-2 font-display text-4xl font-bold text-white">{tables.length}<span className="ml-2 text-sm font-normal text-muted">in hall</span></p></div>
          <div className="rounded-2xl border border-white/10 bg-panel p-5"><p className="text-xs font-bold tracking-wider text-muted">PENDING PAYMENTS</p><p className="mt-2 font-display text-4xl font-bold text-lime">{pendingCount}<span className="ml-2 text-sm font-normal text-muted">to review</span></p></div>
          <div className="rounded-2xl border border-white/10 bg-panel p-5"><p className="text-xs font-bold tracking-wider text-muted">BOOKINGS THIS DAY</p><p className="mt-2 font-display text-4xl font-bold text-white">{bookings.length}<span className="ml-2 text-sm font-normal text-muted">shown</span></p></div>
        </div>
        <section className="mb-10">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4"><div><p className="eyebrow mb-2">YOUR FLOOR</p><h2 className="font-display text-3xl font-bold text-white">Tables & pricing</h2></div></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {tables.map((table) => <article key={table.id} className="rounded-2xl border border-white/10 bg-panel p-4">
              <div className="mb-4 flex items-center justify-between"><h3 className="font-display text-2xl font-bold text-white">{table.name}</h3><span className={`h-2 w-2 rounded-full ${table.status === "Available" && !table.walk_in_occupied ? "bg-lime" : "bg-orange-300"}`} /></div>
              <label className="field-label">Hourly rate
                <span className="relative mt-1 block"><CircleDollarSign size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input key={`${table.id}-${table.hourly_rate}`} type="number" min="0.01" max="10000" step="0.01" defaultValue={Number(table.hourly_rate).toFixed(2)} onBlur={(event) => {
                  const rate = Number(event.target.value);
                  if (Number.isFinite(rate) && rate > 0 && rate !== Number(table.hourly_rate)) updateTable(table.id, { hourly_rate: rate });
                }} className="field field-with-prefix" /></span>
              </label>
              <button disabled={busy === table.id} onClick={() => updateTable(table.id, { walk_in_occupied: !table.walk_in_occupied })} className="mt-3 w-full rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-muted transition hover:border-lime hover:text-lime disabled:opacity-40">
                {table.walk_in_occupied ? "Mark available" : "Mark occupied for walk-in"}
              </button>
              <button disabled={busy === table.id} onClick={() => updateTable(table.id, { status: table.status === "Maintenance" ? "Available" : "Maintenance" })} className="mt-2 w-full rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-muted transition hover:border-white/30 hover:text-white disabled:opacity-40">
                {table.status === "Maintenance" ? "Return to service" : "Mark maintenance"}
              </button>
            </article>)}
          </div>
        </section>
        <section>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
            <div><p className="eyebrow mb-2">RESERVATIONS</p><h2 className="font-display text-3xl font-bold text-white">Bookings</h2></div>
            <div className="flex flex-wrap gap-2">
              <input aria-label="Filter bookings by date" type="date" value={date} onChange={(event) => setDate(event.target.value)} className="field w-auto" />
              <select aria-label="Filter bookings by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="field w-auto"><option>All</option><option>Pending</option><option>Confirmed</option><option>Cancelled</option></select>
              <button onClick={loadData} className="grid h-11 w-11 place-items-center rounded-xl border border-white/10 text-muted hover:text-lime" aria-label="Refresh bookings"><RefreshCw size={16} /></button>
            </div>
          </div>
          <div className="overflow-hidden rounded-2xl border border-white/10 bg-panel">
            {bookings.length ? <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-white/10 bg-white/[.025] text-[10px] uppercase tracking-wider text-muted"><tr><th className="px-5 py-4">Customer</th><th className="px-5 py-4">Table / time</th><th className="px-5 py-4">Payment</th><th className="px-5 py-4">Amount</th><th className="px-5 py-4">Status</th><th className="px-5 py-4">Actions</th></tr></thead>
              <tbody className="divide-y divide-white/[.06]">{bookings.map((booking) => <tr key={booking.id}>
                <td className="px-5 py-4"><p className="font-semibold text-white">{booking.customer_name}</p><p className="mt-1 text-xs text-muted">{booking.customer_phone}</p></td>
                <td className="px-5 py-4"><p className="font-semibold text-white">{booking.table_name}</p><p className="mt-1 text-xs text-muted">{booking.start_time.slice(0, 5)} · {booking.duration_hours}h</p></td>
                <td className="px-5 py-4 text-muted">{booking.payment_method}</td><td className="px-5 py-4 font-semibold text-white">${Number(booking.total_amount).toFixed(2)}</td>
                <td className="px-5 py-4"><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${booking.status === "Confirmed" ? "bg-lime/10 text-lime" : booking.status === "Cancelled" ? "bg-red-400/10 text-red-300" : "bg-amber-300/10 text-amber-200"}`}>{booking.status}</span></td>
                <td className="px-5 py-4"><div className="flex gap-2">
                  {booking.status === "Pending" && <button title="Confirm payment" disabled={busy === booking.id} onClick={() => updateBooking(booking.id, "Confirmed")} className="grid h-8 w-8 place-items-center rounded-lg bg-lime/10 text-lime hover:bg-lime hover:text-ink disabled:opacity-40"><Check size={16} /></button>}
                  {booking.status !== "Cancelled" && <button title="Cancel booking" disabled={busy === booking.id} onClick={() => updateBooking(booking.id, "Cancelled")} className="grid h-8 w-8 place-items-center rounded-lg bg-red-400/10 text-red-300 hover:bg-red-400 hover:text-white disabled:opacity-40"><X size={16} /></button>}
                </div></td>
              </tr>)}</tbody>
            </table></div> : <div className="px-5 py-14 text-center"><p className="font-semibold text-white">No bookings found</p><p className="mt-1 text-sm text-muted">Try another date or status filter.</p></div>}
          </div>
        </section>
      </section>
    </main>
  );
}
