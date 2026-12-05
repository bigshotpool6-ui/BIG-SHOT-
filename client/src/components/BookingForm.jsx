import { useMemo, useState } from "react";
import { ArrowRight, Check, Copy, LoaderCircle, Phone, Smartphone } from "lucide-react";
import { bookingOverlaps, buildPaymentDialDetails, formatCurrency, getUssdFormat, timeToMinutes } from "../../../shared/booking.js";

const paymentOptions = [
  { id: "Zaad" },
  { id: "eDahab" },
];

export default function BookingForm({ table, bookings, settings, bookingType, slot, onClose, onBooked }) {
  const [form, setForm] = useState({
    customer_name: "",
    customer_phone: "",
    payment_method: "Zaad",
    currency: "USD",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const duration = bookingType === "Open" ? 1 : slot.duration;
  const rate = form.currency === "USD" ? settings.hourly_rate_usd : settings.hourly_rate_slsh;
  const total = useMemo(() => Number(rate || 0) * duration, [rate, duration]);
  const merchantPrefix = form.payment_method === "Zaad" ? "zaad" : "edahab";
  const merchantNumber = settings[`${merchantPrefix}_merchant_${form.currency.toLowerCase()}`];
  const dialDetails = buildPaymentDialDetails(settings, {
    provider: form.payment_method,
    currency: form.currency,
    merchant: merchantNumber,
    amount: total,
  });
  const configuredFormat = getUssdFormat(settings, form.payment_method, form.currency)
    ?.replace("{amount}", total.toFixed(2))
    .replace("{merchant}", merchantNumber || "{merchant}");
  const isAvailable = !table.walk_in_occupied &&
    table.status === "Available" &&
    (bookingType === "Open" || timeToMinutes(slot.time) + duration * 60 <= 24 * 60) &&
    !bookingOverlaps(bookings, table.id, slot.time, duration, bookingType);

  function update(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
    setError("");
  }

  async function copyPaymentDetails() {
    if (!merchantNumber) {
      setError(`${form.payment_method} merchant number is not configured for ${form.currency}.`);
      return;
    }
    try {
      await navigator.clipboard.writeText(`${form.payment_method} · ${form.currency} · ${merchantNumber} · ${dialDetails?.dialCode || configuredFormat} — ${formatCurrency(total, form.currency)}`);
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
      setError(`${form.payment_method} merchant number is not configured for ${form.currency}. Please contact the hall.`);
      return;
    }
    if (rate === null || rate === undefined) {
      setError(`${form.currency} pricing has not been configured by the hall.`);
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
        booking_type: bookingType,
        currency: form.currency,
      });
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  const ussdHref = dialDetails?.href;

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-5" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="max-h-[94vh] w-full max-w-xl overflow-y-auto rounded-t-3xl border border-white/10 bg-panel p-6 sm:rounded-3xl sm:p-8" role="dialog" aria-modal="true" aria-labelledby="booking-title">
        <div className="mb-7 flex items-start justify-between">
          <div>
            <p className="eyebrow mb-2">RESERVE YOUR SPOT</p>
            <h2 id="booking-title" className="font-display text-4xl font-bold text-white">{table.name}</h2>
            <p className="mt-1 text-sm text-muted">{formatCurrency(rate, form.currency)} / hour</p>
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
            <span className="mx-2 text-white/20">·</span>{slot.time}<span className="mx-2 text-white/20">·</span>
            {bookingType === "Open" ? "Open Table · 1-hour deposit" : `${duration} ${duration === 1 ? "hour" : "hours"}`}
            {bookingType === "Open" && <span className="mt-2 block text-xs">No fixed end time; the hall will record your final total when play ends.</span>}
          </div>
          <div>
            <p className="field-label mb-2">Choose currency</p>
            <div className="grid grid-cols-2 gap-3">
              {["USD", "SLSH"].map((currency) => {
                const configured = currency === "USD" || settings.hourly_rate_slsh !== null;
                return <button key={currency} type="button" disabled={!configured}
                  onClick={() => setForm((current) => ({ ...current, currency }))}
                  className={`rounded-xl border px-4 py-3 text-left font-semibold transition ${form.currency === currency ? "border-lime bg-lime/10 text-lime" : "border-white/10 text-muted hover:border-white/30"} disabled:cursor-not-allowed disabled:opacity-40`}>
                  {currency === "USD" ? "USD ($)" : "Somaliland Shilling (SLSH)"}
                  {currency === "SLSH" && !configured && <span className="mt-1 block text-xs">Not configured</span>}
                </button>;
              })}
            </div>
          </div>
          <div>
            <p className="field-label mb-2">Choose your payment method</p>
            <div className="grid grid-cols-2 gap-3">
              {paymentOptions.map(({ id }) => {
                const providerKey = id === "Zaad" ? "zaad" : "edahab";
                const optionMerchant = settings[`${providerKey}_merchant_${form.currency.toLowerCase()}`];
                const optionDial = buildPaymentDialDetails(settings, {
                  provider: id,
                  currency: form.currency,
                  merchant: optionMerchant,
                  amount: total,
                });
                const optionFormat = getUssdFormat(settings, id, form.currency)
                  ?.replace("{amount}", total.toFixed(2))
                  .replace("{merchant}", optionMerchant || "{merchant}");
                return <button key={id} type="button" onClick={() => setForm((current) => ({ ...current, payment_method: id }))} className={`rounded-xl border px-4 py-3 text-left font-semibold transition ${form.payment_method === id ? "border-lime bg-lime/10 text-lime" : "border-white/10 text-muted hover:border-white/30"}`}>
                  <Smartphone size={17} className="mb-2" />{id}
                  <span className="mt-1 block truncate text-xs font-normal text-muted">{optionMerchant || `Merchant number in ${form.currency} not configured`}</span>
                  <span className="mt-1 block truncate text-[10px] font-normal text-muted">Dial {optionDial?.dialCode || optionFormat}</span>
                </button>;
              })}
            </div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-ink p-4">
            <div className="flex items-center justify-between">
              <div><p className="text-xs text-muted">{bookingType === "Open" ? "1-HOUR DEPOSIT" : "TOTAL TO PAY"}</p><p className="mt-1 font-display text-3xl font-bold text-white">{formatCurrency(total, form.currency)}</p></div>
              <button type="button" onClick={copyPaymentDetails} className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-muted hover:border-lime hover:text-lime">
                {copied ? <Check size={15} /> : <Copy size={15} />}{copied ? "Copied" : "Copy details"}
              </button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted">Send {formatCurrency(total, form.currency)} via {form.payment_method} in {form.currency} to {merchantNumber || `${form.payment_method} merchant number (not configured for ${form.currency})`}. Dial code: <span className="font-mono text-white">{dialDetails?.dialCode || configuredFormat}</span>. Then tap “I Have Paid” to request your booking.</p>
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
