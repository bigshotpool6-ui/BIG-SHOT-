export const HARGEISA_TIME_ZONE = "Africa/Mogadishu";

export function normalizeBookingStartGraceMinutes(value, fallback = 5) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

const dateTimeFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: HARGEISA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function wallClockTimestamp(year, month, day, hour, minute) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, 0, 0);
  return date.getTime();
}

export function getHargeisaDateTime(now = Date.now()) {
  const values = Object.fromEntries(
    dateTimeFormatter.formatToParts(new Date(now))
      .filter(({ type }) => type !== "literal")
      .map(({ type, value }) => [type, value]),
  );
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
    timeWithSeconds: `${values.hour}:${values.minute}:${values.second}`,
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
  };
}

export function hargeisaDateTimeToEpoch(date, time) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return Number.NaN;
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(time)) return Number.NaN;

  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  let timestamp = wallClockTimestamp(year, month, day, hour, minute);
  const parsedDate = new Date(timestamp);
  if (
    parsedDate.getUTCFullYear() !== year ||
    parsedDate.getUTCMonth() + 1 !== month ||
    parsedDate.getUTCDate() !== day
  ) return Number.NaN;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const local = getHargeisaDateTime(timestamp);
    if (local.date === date && local.time === `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`) {
      return timestamp;
    }
    timestamp += wallClockTimestamp(year, month, day, hour, minute) -
      wallClockTimestamp(local.year, local.month, local.day, local.hour, local.minute);
  }
  return Number.NaN;
}

export function isHargeisaStartTimePast(date, time, now = Date.now(), graceMinutes = 5) {
  const start = hargeisaDateTimeToEpoch(date, time);
  if (!Number.isFinite(start)) return true;
  const graceMs = normalizeBookingStartGraceMinutes(graceMinutes) * 60_000;
  return start < Math.floor((now - graceMs) / 60_000) * 60_000;
}

export function getHargeisaBookingEndEpoch(date, time, durationHours) {
  const start = hargeisaDateTimeToEpoch(date, time);
  if (!Number.isFinite(start) || !Number.isFinite(durationHours)) return Number.NaN;
  return start + durationHours * 60 * 60 * 1000;
}

export function formatHargeisaDate(date, options = {}) {
  const midnight = hargeisaDateTimeToEpoch(date, "00:00");
  if (!Number.isFinite(midnight)) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: HARGEISA_TIME_ZONE,
    ...options,
  }).format(new Date(midnight));
}

export function formatHargeisaTime(timestamp, { seconds = false } = {}) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: HARGEISA_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
    hourCycle: "h23",
  }).format(new Date(timestamp));
}

export function getUpcomingHargeisaHourSlots(now = Date.now(), count = 3) {
  const current = getHargeisaDateTime(now);
  const nextHour = new Date(Date.UTC(current.year, current.month - 1, current.day, current.hour + 1));
  const slots = [];
  for (let index = 0; index < count; index += 1) {
    const date = nextHour.toISOString().slice(0, 10);
    const time = `${String(nextHour.getUTCHours()).padStart(2, "0")}:00`;
    slots.push({ date, time });
    nextHour.setUTCHours(nextHour.getUTCHours() + 1);
  }
  return slots;
}
