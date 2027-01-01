export function timeToMinutes(time) {
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) {
    return null;
  }

  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

export function normalizeStartTimeToQuarterHour(time) {
  const minutes = timeToMinutes(time);
  if (minutes === null) return null;
  const rounded = Math.round(minutes / 15) * 15;
  if (rounded >= 24 * 60) return "23:45";
  return `${String(Math.floor(rounded / 60)).padStart(2, "0")}:${String(rounded % 60).padStart(2, "0")}`;
}

export function intervalsOverlap(startA, durationA, startB, durationB) {
  const minutesA = timeToMinutes(startA);
  const minutesB = timeToMinutes(startB);
  if (minutesA === null || minutesB === null || !Number.isFinite(durationA) || !Number.isFinite(durationB)) {
    return false;
  }
  return minutesA < minutesB + durationB * 60 && minutesB < minutesA + durationA * 60;
}

export function bookingOverlaps(existingBookings, tableId, startTime, durationHours, bookingType = "Fixed") {
  const requestedStart = timeToMinutes(startTime);
  if (requestedStart === null) return false;
  const requestedEnd = bookingType === "Open" ? 24 * 60 : requestedStart + durationHours * 60;
  return existingBookings.some((booking) => {
    if (booking.table_id !== tableId || !["Pending", "Confirmed"].includes(booking.status)) return false;
    if (booking.booking_type === "Open" && booking.session_status === "Ended") return false;
    if (booking.session_status === "Active") return true;
    const existingStart = timeToMinutes(booking.start_time);
    if (existingStart === null) return false;
    const existingEnd = booking.booking_type === "Open"
      ? 24 * 60
      : existingStart + booking.duration_hours * 60;
    return requestedStart < existingEnd && existingStart < requestedEnd;
  });
}

export const BOOKING_CONFLICT_MESSAGE = "This table is already booked for the selected time slot.";

export const DEFAULT_USSD_FORMATS = Object.freeze({
  zaad_ussd_format_usd: "*880*{merchant}*{amount}#",
  zaad_ussd_format_slsh: "*880*{merchant}*{amount}#",
  edahab_ussd_format_usd: "*110*{merchant}*{amount}#",
  edahab_ussd_format_slsh: "*110*{merchant}*{amount}#",
});

export function isValidUssdFormat(template) {
  if (typeof template !== "string" || template.length < 1 || template.length > 160) return false;
  if (template.split("{merchant}").length !== 2 || template.split("{amount}").length !== 2) return false;
  const dialCode = template.replaceAll("{merchant}", "").replaceAll("{amount}", "");
  return /^[0-9*#]+$/.test(dialCode);
}

export function getUssdFormat(settings, provider, currency) {
  const key = `${provider.toLowerCase()}_ussd_format_${currency.toLowerCase()}`;
  const configured = settings?.[key];
  return isValidUssdFormat(configured) ? configured : DEFAULT_USSD_FORMATS[key] || null;
}

function formatUssdAmount(amount) {
  const [whole, fraction] = amount.toFixed(2).split(".");
  const significantFraction = fraction.replace(/0+$/, "");
  return significantFraction ? `${whole}*${significantFraction}` : whole;
}

export function buildPaymentDialDetails(settings, { provider, currency, merchant, amount }) {
  const template = getUssdFormat(settings, provider, currency);
  const merchantDigits = String(merchant ?? "").replace(/\D/g, "");
  const numericAmount = Number(amount);
  if (!template || !merchantDigits || !Number.isFinite(numericAmount) || numericAmount < 0) return null;
  const dialCode = template
    .replace("{merchant}", merchantDigits)
    .replace("{amount}", formatUssdAmount(numericAmount));
  return {
    dialCode,
    href: `tel:${dialCode.replaceAll("#", "%23")}`,
  };
}

export function formatCurrency(amount, currency = "USD") {
  const value = Number(amount);
  if (!Number.isFinite(value)) return `${currency} 0.00`;
  const formatted = value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === "USD" ? `$${formatted}` : `SLSH ${formatted}`;
}
