import { timeToMinutes } from "../../shared/booking.js";
import { isHargeisaStartTimePast } from "../../shared/time.js";

export function isValidISODate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsedDate = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === date;
}

export function validateBookingWindow(
  { booking_date: date, start_time: startTime, duration_hours: duration, booking_type: bookingType },
  now = Date.now(),
  graceMinutes = 5,
) {
  if (!isValidISODate(date)) {
    return "A valid booking date is required.";
  }
  const start = timeToMinutes(startTime);
  if (start === null || (startTime.split(":").length === 3 && !startTime.endsWith(":00"))) {
    return "A valid start time is required.";
  }
  if (start % 15 !== 0) {
    return "Start time must be in 15-minute increments.";
  }
  if (!Number.isInteger(duration) || duration < 1 || duration > 12) {
    return "Duration must be a whole number between 1 and 12 hours.";
  }
  if (bookingType === "Open" && duration !== 1) return "Open Table bookings require a 1-hour deposit.";
  if (bookingType !== "Open" && start + duration * 60 > 24 * 60) return "The booking must end by midnight.";
  if (isHargeisaStartTimePast(date, startTime, now, graceMinutes)) {
    return "The booking start time must be now or in the future in Hargeisa time.";
  }
  return null;
}
