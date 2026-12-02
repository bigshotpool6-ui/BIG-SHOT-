import { useMemo, useState } from "react";
import { ArrowRight, Check, Copy, LoaderCircle, Phone, Smartphone } from "lucide-react";
import { bookingOverlaps, timeToMinutes } from "../../../shared/booking.js";

const paymentOptions = [
  { id: "Zaad", prefix: "*880*" },
  { id: "eDahab", prefix: "*110*" },
];

export default function BookingForm({ table, bookings, slot, onClose, onBooked }) {
  const [form, setForm] = useState({
    customer_name: "",
    customer_phone: "",
    payment_method: "Zaad",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const duration = slot.duration;
  const total = useMemo(() => Number(table.hourly_rate) * duration, [table.hourly_rate, duration]);
  const merchantNumber = form.payment_method === "Zaad"
    ? import.meta.env.VITE_ZAAD_MERCHANT_NUMBER
    : import.meta.env.VITE_EDAHAB_MERCHANT_NUMBER;
  const isAvailable = !table.walk_in_occupied &&
    table.status === "Available" &&
    timeToMinutes(slot.time) + duration * 60 <= 24 * 60 &&
    !bookingOverlaps(bookings, table.id, slot.time, duration);

  function update(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
    setError("");
  }

  async function copyPaymentDetails() {
    if (!merchantNumber) {
      setError(`${form.payment_method} merchant number is not configured.`);
      return;
    }
    try {
      await navigator.clipboard.writeText(`${merchantNumber} — ${total.toFixed(2)}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Could not copy payment details. Please copy the number and amount manually.");
    }
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    if (!isAvailable) {
      setError("This table is already booked for the selected time slot.");
      return;
    }
    if (!merchantNumber) {
      setError(`${form.payment_method} merchant number is not configured. Please contact the hall.`);
      return;
    }
    setBusy(true);
    try {
      await onBooked({
        table_id: table.id,
        ...form,
        booking_date: slot.date,
        start_time: slot.time,
        duration_hours: duration,
        total_amount: total,
      });
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  const ussdHref = merchantNumber
    ? `tel:${paymentOptions.find((option) => option.id === form.payment_method).prefix}${merchantNumber}*${total.toFixed(2)}%23`
    : undefined;

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-5" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="max-h-[94vh] w-full max-w-xl overflow-y-auto rounded-t-3xl border border-white/10 bg-panel p-6 sm:rounded-3xl sm:p-8" role="dialog" aria-modal="true" aria-labelledby="booking-title">
        <div className="mb-7 flex items-start justify-between">
          <div>
            <p className="eyebrow mb-2">RESERVE YOUR SPOT</p>
            <h2 id="booking-title" className="font-display text-4xl font-bold text-white">{table.name}</h2>
            <p className="mt-1 text-sm text-muted">${Number(table.hourly_rate).toFixed(2)} / hour</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full px-3 py-1 text-xl text-muted hover:bg-white/10 hover:text-white" aria-label="Close booking">×</button>
        </div>
        <form onSubmit={submit} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="field-label">Your name
              <input required name="customer_name" value={form.customer_name} onChange={update} maxLength="100" autoComplete="name" className="field" placeholder="Full name" />
            </label>
            <label className="field-label">Phone number
              <input required name="customer_phone" value={form.customer_phone} onChange={update} maxLength="30" autoComplete="tel" className="field" placeholder="+252 ..." />
            </label>
          </div>
          <div className="rounded-xl border border-white/10 bg-ink px-4 py-3 text-sm text-muted">
            {new Date(`${slot.date}T00:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", year: "numeric" })}
            <span className="mx-2 text-white/20">·</span>{slot.time}<span className="mx-2 text-white/20">·</span>{duration} {duration === 1 ? "hour" : "hours"}
          </div>
          <div>
            <p className="field-label mb-2">Choose your payment method</p>
            <div className="grid grid-cols-2 gap-3">
              {paymentOptions.map(({ id }) => (
                <button key={id} type="button" onClick={() => setForm((current) => ({ ...current, payment_method: id }))} className={`rounded-xl border px-4 py-3 text-left font-semibold transition ${form.payment_method === id ? "border-lime bg-lime/10 text-lime" : "border-white/10 text-muted hover:border-white/30"}`}>
                  <Smartphone size={17} className="mb-2" />{id}
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-ink p-4">
            <div className="flex items-center justify-between">
              <div><p className="text-xs text-muted">TOTAL TO PAY</p><p className="mt-1 font-display text-3xl font-bold text-white">${total.toFixed(2)}</p></div>
              <button type="button" onClick={copyPaymentDetails} className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-muted hover:border-lime hover:text-lime">
                {copied ? <Check size={15} /> : <Copy size={15} />}{copied ? "Copied" : "Copy details"}
              </button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted">Send ${total.toFixed(2)} to {merchantNumber || `${form.payment_method} merchant number (not configured)`}, then tap “I Have Paid” to request your booking.</p>
            {ussdHref && <a href={ussdHref} className="mt-3 inline-flex items-center gap-2 text-sm font-bold text-lime"><Phone size={15} /> Open {form.payment_method} dialer</a>}
          </div>
          {!isAvailable && <p className="rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-300">This table is already booked for the selected time slot.</p>}
          {error && <p role="alert" className="rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-300">{error}</p>}
          <button disabled={busy || !isAvailable} className="flex w-full items-center justify-center gap-2 rounded-xl bg-lime px-5 py-4 font-bold text-ink transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? <LoaderCircle size={18} className="animate-spin" /> : <>I Have Paid <ArrowRight size={17} /></>}
          </button>
          <p className="text-center text-[11px] leading-relaxed text-muted">Your reservation will be pending until the hall confirms your payment.</p>
        </form>
      </section>
    </div>
  );
}
