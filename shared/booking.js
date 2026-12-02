export function timeToMinutes(time) {
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) {
    return null;
  }
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

export function intervalsOverlap(startA, durationA, startB, durationB) {
  const minutesA = timeToMinutes(startA);
  const minutesB = timeToMinutes(startB);
  if (minutesA === null || minutesB === null || !Number.isFinite(durationA) || !Number.isFinite(durationB)) {
    return false;
  }
  return minutesA < minutesB + durationB * 60 && minutesB < minutesA + durationA * 60;
}

export function bookingOverlaps(existingBookings, tableId, startTime, durationHours) {
  return existingBookings.some((booking) =>
    booking.table_id === tableId &&
    ["Pending", "Confirmed"].includes(booking.status) &&
    intervalsOverlap(startTime, durationHours, booking.start_time, booking.duration_hours)
  );
}

export const BOOKING_CONFLICT_MESSAGE = "This table is already booked for the selected time slot.";
