import test from "node:test";
import assert from "node:assert/strict";
import { bookingOverlaps, intervalsOverlap, timeToMinutes } from "./booking.js";

test("booking intervals overlap only when their time ranges intersect", () => {
  assert.equal(intervalsOverlap("10:00", 2, "11:30", 1), true);
  assert.equal(intervalsOverlap("10:00", 2, "12:00", 1), false);
  assert.equal(intervalsOverlap("10:00", 2, "09:00", 1), false);
});

test("time parser accepts database and form time values and rejects invalid input", () => {
  assert.equal(timeToMinutes("08:30"), 510);
  assert.equal(timeToMinutes("08:30:00"), 510);
  assert.equal(timeToMinutes("25:00"), null);
});

test("availability considers only active bookings on the selected table", () => {
  const bookings = [
    { table_id: "one", start_time: "10:00:00", duration_hours: 2, status: "Confirmed" },
    { table_id: "one", start_time: "12:00:00", duration_hours: 1, status: "Cancelled" },
  ];
  assert.equal(bookingOverlaps(bookings, "one", "11:00", 1), true);
  assert.equal(bookingOverlaps(bookings, "one", "12:00", 1), false);
  assert.equal(bookingOverlaps(bookings, "two", "11:00", 1), false);
});
