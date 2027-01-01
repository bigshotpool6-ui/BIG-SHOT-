const CURRENCIES = ["USD", "SLSH"];
const PAYMENT_METHODS = ["Zaad", "eDahab", "Cash"];

export function createRevenueTotals() {
  return {
    USD: { Zaad: 0, eDahab: 0, Cash: 0 },
    SLSH: { Zaad: 0, eDahab: 0, Cash: 0 },
  };
}

export function getHargeisaDate(timestamp) {
  if (!timestamp) return null;
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Mogadishu",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(timestamp)).reduce((values, part) => {
    if (part.type !== "literal") values[part.type] = part.value;
    return values;
  }, {});
  return `${date.year}-${date.month}-${date.day}`;
}

function addAmount(totals, currency, paymentMethod, amount) {
  if (!CURRENCIES.includes(currency) || !PAYMENT_METHODS.includes(paymentMethod)) return;
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) return;
  totals[currency][paymentMethod] += value;
}

export function buildRevenueSummary(bookings, poolSessions, date) {
  const summary = createRevenueTotals();
  const confirmed = createRevenueTotals();
  const completed = createRevenueTotals();
  const walkIns = createRevenueTotals();

  for (const booking of bookings || []) {
    const createdDate = getHargeisaDate(booking.created_at);
    const endedDate = getHargeisaDate(booking.session_ended_at);
    const isOpen = booking.booking_type === "Open";
    const isConfirmed = booking.status === "Confirmed";
    const isCompleted = booking.status === "Completed";

    if (isConfirmed || isCompleted) {
      const amount = isOpen ? booking.deposit_amount : booking.total_amount;
      if (createdDate === date) {
        addAmount(summary, booking.currency, booking.payment_method, amount);
        addAmount(confirmed, booking.currency, booking.payment_method, amount);
      }
    }

    if (isCompleted) {
      const finalAmount = isOpen
        ? (booking.final_total ?? booking.total_amount)
        : booking.total_amount;
      if (endedDate === date || (!isOpen && createdDate === date)) {
        addAmount(completed, booking.currency, booking.payment_method, finalAmount);
      }

      if (isOpen && endedDate === date) {
        const remainingAmount = Number(finalAmount || 0) - Number(booking.deposit_amount || 0);
        addAmount(summary, booking.currency, booking.payment_method, Math.max(0, remainingAmount));
      }
    }
  }

  for (const session of poolSessions || []) {
    const sessionDate = getHargeisaDate(session.ended_at || session.started_at);
    if (sessionDate !== date) continue;
    const amount = session.total_amount ?? session.deposit_amount;
    addAmount(summary, session.currency, session.payment_method, amount);
    addAmount(walkIns, session.currency, session.payment_method, amount);
  }

  return { summary, breakdown: { confirmed, completed, walkIns } };
}
