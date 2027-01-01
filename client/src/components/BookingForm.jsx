import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, LoaderCircle, Phone, Smartphone } from "lucide-react";
import { bookingOverlaps, buildPaymentDialDetails, formatCurrency, normalizeStartTimeToQuarterHour, timeToMinutes } from "../../../shared/booking.js";
import { formatHargeisaDate, getHargeisaDateTime, isHargeisaStartTimePast, normalizeBookingStartGraceMinutes } from "../../../shared/time.js";
import { apiRequest } from "../lib/api.js";

const paymentOptions = [
  { id: "Zaad" },
  { id: "eDahab" },
];

export default function BookingForm({
  table,
  bookings,
  settings,
  bookingType,
  slot,
  now,
  onClose,
  onBooked,
  trackedBooking,
  onCancelTrackedBooking,
  onTrackedBookingUpdated,
}) {
  const checkoutKey = "bigshot:checkout";
  const [checkout, setCheckout] = useState(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(checkoutKey) || "null");
      if (stored?.table_id === table.id) return stored;
    } catch {
      // Ignore invalid saved checkout state.
    }
    return null;
  });
  const [form, setForm] = useState(() => checkout?.form || {
    customer_name: "",
    customer_phone: "",
    payment_method: "Zaad",
    currency: "USD",
  });
  const [step, setStep] = useState(() => checkout?.step || "details");
  const formRef = useRef(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingTrackedBooking, setEditingTrackedBooking] = useState(false);
  const [trackedEdit, setTrackedEdit] = useState(null);
  const [trackedEditError, setTrackedEditError] = useState("");
  const [draftSlot, setDraftSlot] = useState({
    date: slot.date,
    time: slot.time,
    duration: slot.duration,
  });
  const [draftBookingType, setDraftBookingType] = useState(bookingType);
  const duration = draftBookingType === "Open" ? 1 : draftSlot.duration;
  const bookingStartGraceMinutes = normalizeBookingStartGraceMinutes(import.meta.env.VITE_BOOKING_START_GRACE_MINUTES);
  const startTimeIsPast = isHargeisaStartTimePast(
    draftSlot.date,
    draftSlot.time,
    now,
    bookingStartGraceMinutes,
  );
  const unavailableMessage = startTimeIsPast
    ? "This start time has already passed in Hargeisa time."
    : "This table is already booked for the selected time slot.";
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
  const isAvailable = !table.walk_in_occupied &&
    table.status === "Available" &&
    !startTimeIsPast &&
    (draftBookingType === "Open" || timeToMinutes(draftSlot.time) + duration * 60 <= 24 * 60) &&
    !bookingOverlaps(bookings, table.id, draftSlot.time, duration, draftBookingType);
  const ussdHref = dialDetails?.href || null;
  const serverBookingId = trackedBooking?.id || checkout?.booking_id || null;
  const hasTrackedBooking = Boolean(serverBookingId);

  function beginTrackedBookingEdit() {
    setTrackedEdit(hasTrackedBooking ? {
      booking_date: trackedBooking?.booking_date || draftSlot.date,
      start_time: trackedBooking?.start_time || draftSlot.time,
      duration_hours: trackedBooking?.duration_hours || draftSlot.duration,
      booking_type: trackedBooking?.booking_type || draftBookingType,
    } : {
      booking_date: draftSlot.date,
      start_time: draftSlot.time,
      duration_hours: draftSlot.duration,
      booking_type: draftBookingType,
    });
    setTrackedEditError("");
    setEditingTrackedBooking(true);
  }

  function useCurrentHargeisaTime() {
    const current = getHargeisaDateTime();
    setTrackedEdit((currentEdit) => ({
      ...currentEdit,
      booking_date: current.date,
      start_time: current.time,
    }));
  }

  async function saveTrackedBookingEdit(event) {
    event.preventDefault();
    setBusy(true);
    setTrackedEditError("");
    try {
      if (serverBookingId) {
        const result = await apiRequest(`/api/bookings/${serverBookingId}`, {
          method: "PATCH",
          body: JSON.stringify({
            ...trackedEdit,
            start_time: trackedEdit.start_time?.slice(0, 5),
            duration_hours: Number(trackedEdit.duration_hours),
          }),
        });
        onTrackedBookingUpdated?.(result.booking);
      } else {
        setDraftSlot({
          date: trackedEdit.booking_date,
          time: trackedEdit.start_time,
          duration: trackedEdit.duration_hours,
        });
        setDraftBookingType(trackedEdit.booking_type);
      }
      setEditingTrackedBooking(false);
    } catch (reason) {
      setTrackedEditError(reason.message || "The booking could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelBooking() {
    if (serverBookingId) {
      await onCancelTrackedBooking?.();
    }
    sessionStorage.removeItem(checkoutKey);
    onClose();
  }

  useEffect(() => {
    sessionStorage.setItem(checkoutKey, JSON.stringify({
      table_id: table.id,
      booking_id: checkout?.booking_id || null,
      provider: form.payment_method,
      currency: form.currency,
      amount: total,
      step,
      form,
    }));
  }, [table.id, checkout?.booking_id, form, step, total]);

  function markPaymentStep() {
    setStep("dial");
  }

  function update(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
    setError("");
  }

  function validatePayment() {
    setError("");
    if (!formRef.current?.reportValidity()) return false;
    if (!isAvailable) {
      setError(unavailableMessage);
      return false;
    }
    if (!merchantNumber) {
      setError(`${form.payment_method} merchant number is not configured for ${form.currency}. Please contact the hall.`);
      return false;
    }
    if (rate === null || rate === undefined) {
      setError(`${form.currency} pricing has not been configured by the hall.`);
      return false;
    }
    if (!ussdHref) {
      setError("A payment dial code could not be prepared. Please contact the hall.");
      return false;
    }
    return true;
  }

  function startPayment() {
    if (validatePayment()) {
      markPaymentStep();
      window.location.href = ussdHref;
    }
  }

  function followDialLink(event) {
    if (busy || !validatePayment()) event.preventDefault();
    else markPaymentStep();
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    if (!isAvailable) {
      setError(unavailableMessage);
      return;
    }
    if (isHargeisaStartTimePast(
      draftSlot.date,
      draftSlot.time,
      Date.now(),
      bookingStartGraceMinutes,
    )) {
      setError("This start time has already passed in Hargeisa time.");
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
      const booking = await onBooked({
        table_id: table.id,
        ...form,
        booking_date: draftSlot.date,
        start_time: draftSlot.time,
        duration_hours: duration,
        total_amount: total,
        booking_type: draftBookingType,
        currency: form.currency,
      });
      setStep("paid");
      sessionStorage.setItem(checkoutKey, JSON.stringify({
        table_id: table.id,
        booking_id: booking?.id || null,
        provider: form.payment_method,
        currency: form.currency,
        amount: total,
        step: "paid",
        form,
      }));
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-ink/85 p-0 backdrop-blur-sm md:items-center md:p-5" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="max-h-[100dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-3xl border border-white/10 bg-panel p-5 pb-6 md:max-h-[94vh] md:rounded-3xl md:p-8" role="dialog" aria-modal="true" aria-labelledby="booking-title">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <p className="eyebrow mb-2">RESERVE YOUR SPOT</p>
            <h2 id="booking-title" className="font-display text-3xl font-bold text-white md:text-4xl">{table.name}</h2>
            <p className="mt-1 text-sm text-muted"><span className="tabular-nums">{formatCurrency(rate, form.currency)}</span> / hour</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full px-3 py-1 text-xl text-muted hover:bg-white/10 hover:text-white" aria-label="Close booking">×</button>
        </div>
        <form id="booking-form" ref={formRef} onSubmit={submit} className="space-y-4 pb-36 md:flex md:flex-col md:gap-5 md:space-y-0 md:pb-0">
          <div className="rounded-2xl border border-white/[.08] bg-ink/70 p-3 md:order-2 md:p-4">
            <p className="eyebrow mb-3">BOOKING SUMMARY</p>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-white">{table.name}</p>
                <p className="mt-1 text-xs leading-5 text-muted md:text-sm">
                  {formatHargeisaDate(draftSlot.date, { weekday: "short", month: "short", day: "numeric" })}
                  <span className="mx-2 text-white/20">·</span><span className="tabular-nums">{draftSlot.time}</span>
                  <span className="mx-2 text-white/20">·</span>
                  {draftBookingType === "Open" ? "Open Table · no fixed end" : `${duration} ${duration === 1 ? "hour" : "hours"}`}
                </p>
              </div>
              <div className="shrink-0 text-right md:self-end">
                <p className="text-[10px] font-bold tracking-wider text-muted md:text-xs">{bookingType === "Open" ? "1-HOUR DEPOSIT" : "TOTAL"}</p>
                <p className="tabular-nums mt-0.5 font-display text-xl font-bold text-white md:text-2xl">{formatCurrency(total, form.currency)}</p>
              </div>
            </div>
            {draftBookingType === "Open" && <p className="mt-2 text-[11px] leading-4 text-muted md:mt-3 md:text-xs md:leading-5">The hall will record your final total when play ends.</p>}
            <button type="button" onClick={beginTrackedBookingEdit} className="mt-3 min-h-10 w-full rounded-xl border border-lime/30 px-4 text-sm font-bold text-lime transition hover:bg-lime hover:text-ink">Modify Time</button>
            {editingTrackedBooking && <form onSubmit={saveTrackedBookingEdit} className="mt-3 grid gap-3 border-t border-white/10 pt-3">
              <div className="grid grid-cols-2 gap-3">
                <label className="field-label">Date (Hargeisa)<input type="date" required value={trackedEdit?.booking_date || ""} onChange={(event) => setTrackedEdit((current) => ({ ...current, booking_date: event.target.value }))} className="field mt-1" /></label>
                <label className="field-label">Start time (UTC+3)<input type="time" required step="900" value={trackedEdit?.start_time || ""} onChange={(event) => setTrackedEdit((current) => ({ ...current, start_time: normalizeStartTimeToQuarterHour(event.target.value) || event.target.value }))} className="field mt-1" /></label>
              </div>
              <label className="field-label">Session type<select value={trackedEdit?.booking_type || "Fixed"} onChange={(event) => setTrackedEdit((current) => ({
                ...current,
                booking_type: event.target.value,
                duration_hours: event.target.value === "Open" ? 1 : current.duration_hours,
              }))} className="field mt-1"><option value="Fixed">Fixed time</option><option value="Open">Open Table</option></select></label>
              {trackedEdit?.booking_type !== "Open" && <label className="field-label">Duration<select value={trackedEdit?.duration_hours || 1} onChange={(event) => setTrackedEdit((current) => ({ ...current, duration_hours: Number(event.target.value) }))} className="field mt-1">{[1, 2, 3, 4, 5, 6, 8, 10, 12].map((hours) => <option key={hours} value={hours}>{hours}h</option>)}</select></label>}
              {trackedEditError && <p role="alert" className="text-sm text-red-300">{trackedEditError}</p>}
              {startTimeIsPast && <button type="button" onClick={useCurrentHargeisaTime} className="min-h-10 rounded-xl border border-white/10 px-3 text-sm font-bold text-white">Use current Hargeisa time</button>}
              <div className="grid grid-cols-2 gap-2">
                <button type="submit" disabled={busy} className="min-h-10 rounded-xl bg-lime px-3 text-sm font-bold text-ink disabled:opacity-50">{busy ? "Saving…" : "Save Changes"}</button>
                <button type="button" disabled={busy} onClick={() => setEditingTrackedBooking(false)} className="min-h-10 rounded-xl border border-white/10 px-3 text-sm font-bold text-white">Close</button>
              </div>
            </form>}
          </div>
          <div className="grid gap-3 md:order-1 md:grid-cols-2">
            <label className="field-label">Your name
              <input required name="customer_name" value={form.customer_name} onChange={update} maxLength="100" autoComplete="name" className="field" placeholder="Full name" />
            </label>
            <label className="field-label">Phone number
              <input required name="customer_phone" value={form.customer_phone} onChange={update} maxLength="30" inputMode="tel" autoComplete="tel" className="field min-h-12 md:min-h-[44px]" placeholder="+252 ..." />
            </label>
          </div>
          <div className="md:order-3">
            <p className="field-label mb-2">Choose currency</p>
            <div className="grid grid-cols-2 gap-3">
              {["USD", "SLSH"].map((currency) => {
                const configured = currency === "USD" || settings.hourly_rate_slsh !== null;
                return <button key={currency} type="button" disabled={!configured}
                  onClick={() => setForm((current) => ({ ...current, currency }))}
                  aria-pressed={form.currency === currency}
                  className={`min-h-12 rounded-xl border px-3 py-2 text-left font-bold transition md:min-h-0 md:px-4 md:py-3 ${form.currency === currency ? "border-lime bg-lime text-ink md:bg-lime/10 md:text-lime" : "border-white/20 bg-white/[.03] text-white hover:border-white/50 md:border-white/10 md:bg-transparent md:text-muted md:hover:border-white/30"} disabled:cursor-not-allowed disabled:opacity-40`}>
                  <span className="block">{currency === "USD" ? "USD ($)" : "SLSH"}</span>
                  {currency === "SLSH" && <span className={`mt-0.5 block text-[10px] font-semibold ${form.currency === currency ? "text-ink/70 md:text-lime/70" : "text-muted"}`}>{configured ? "Somaliland Shilling" : "Not configured"}</span>}
                </button>;
              })}
            </div>
          </div>
          <div className="md:order-4">
            <p className="field-label mb-2">Choose your payment method</p>
            <div className="grid grid-cols-2 gap-3">
              {paymentOptions.map(({ id }) => {
                const providerKey = id === "Zaad" ? "zaad" : "edahab";
                const optionMerchant = settings[`${providerKey}_merchant_${form.currency.toLowerCase()}`];
                return <button key={id} type="button" onClick={() => setForm((current) => ({ ...current, payment_method: id }))} aria-pressed={form.payment_method === id} className={`min-h-12 rounded-xl border px-3 py-2 text-left font-bold transition md:min-h-0 md:px-4 md:py-3 ${form.payment_method === id ? "border-lime bg-lime text-ink md:bg-lime/10 md:text-lime" : "border-white/20 bg-white/[.03] text-white hover:border-white/50 md:border-white/10 md:bg-transparent md:text-muted md:hover:border-white/30"}`}>
                  <span className="flex items-center gap-2"><Smartphone size={16} />{id}</span>
                  <span className={`mt-0.5 block truncate text-[10px] font-semibold ${form.payment_method === id ? "text-ink/70 md:text-lime/70" : "text-muted"}`}>{optionMerchant || `Merchant number in ${form.currency} not configured`}</span>
                </button>;
              })}
            </div>
          </div>
          <div className="rounded-xl border border-white/[.08] bg-ink/70 px-3 py-2.5 md:order-5 md:rounded-2xl md:p-4">
            <p className="text-xs font-semibold text-white">{form.payment_method} · {form.currency} <span className="font-normal text-muted">· Merchant {merchantNumber || "not configured"}</span></p>
            <p className="mt-1 text-[11px] leading-4 text-muted">Review the amount in your phone dialer, then return here to submit for hall confirmation.</p>
          </div>
          {!isAvailable && <p className="rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-300 md:order-6">{unavailableMessage}</p>}
          {error && <p role="alert" className="rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-300 md:order-6">{error}</p>}
          <div className="hidden space-y-3 md:order-7 md:block">
            <button type="button" disabled={busy || !isAvailable || !ussdHref || rate === null || rate === undefined} onClick={startPayment} className="flex w-full items-center justify-center gap-2 rounded-xl bg-lime px-5 py-4 font-bold text-ink transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50">
              <Phone size={18} /> Pay with {form.payment_method}
            </button>
            <button type="submit" disabled={busy || !isAvailable} className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 px-5 py-3.5 text-sm font-bold text-white transition hover:border-lime/40 hover:bg-white/[.04] disabled:cursor-not-allowed disabled:opacity-50">
              {busy ? <LoaderCircle size={18} className="animate-spin" /> : <>I’ve paid <ArrowRight size={17} /></>}
            </button>
            <button type="button" onClick={cancelBooking} className="flex min-h-12 w-full items-center justify-center rounded-xl border border-red-300/30 px-4 font-bold text-red-200 transition hover:bg-red-300/10">Cancel Booking</button>
          </div>
          <p className="hidden text-center text-[11px] leading-relaxed text-muted md:order-8 md:block">After paying in the dialer, return and tap “I’ve paid.” Your reservation stays pending until the hall confirms your payment.</p>
        </form>
      </section>
      <div className="fixed bottom-0 inset-x-0 z-30 grid grid-cols-2 gap-2 border-t border-white/10 bg-panel/95 px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgb(0_0_0/.25)] backdrop-blur md:hidden">
        <a href={ussdHref || "#"} onClick={followDialLink} aria-disabled={busy || !isAvailable || !ussdHref || rate === null || rate === undefined} className="flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-lime px-2 text-center text-sm font-bold text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-50">
          <Phone size={17} /> Dial {form.payment_method}
        </a>
        <button type="submit" form="booking-form" disabled={busy || !isAvailable} className="flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/[.03] px-2 text-sm font-bold text-white transition hover:border-lime/40 hover:bg-white/[.04] disabled:cursor-not-allowed disabled:opacity-50">
          {busy ? <LoaderCircle size={17} className="animate-spin" /> : <>I’ve paid <ArrowRight size={16} /></>}
        </button>
        <button type="button" onClick={cancelBooking} className="col-span-2 flex min-h-12 items-center justify-center rounded-xl border border-red-300/30 px-2 text-sm font-bold text-red-200">Cancel Booking</button>
      </div>
    </div>
  );
}
