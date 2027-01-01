import test from "node:test";
import assert from "node:assert/strict";
import { validateBookingWindow } from "./booking-time.js";

test("booking window validation enforces valid dates and a same-day end time", () => {
  const now = Date.parse("2026-12-02T07:00:00Z");
  assert.equal(validateBookingWindow({ booking_date: "2026-12-02", start_time: "21:00", duration_hours: 3 }, now), null);
  assert.equal(validateBookingWindow({ booking_date: "not-a-date", start_time: "10:00", duration_hours: 1 }, now), "A valid booking date is required.");
  assert.equal(validateBookingWindow({ booking_date: "2026-02-31", start_time: "10:00", duration_hours: 1 }, now), "A valid booking date is required.");
  assert.equal(validateBookingWindow({ booking_date: "2026-12-02", start_time: "23:00", duration_hours: 2 }, now), "The booking must end by midnight.");
  assert.equal(validateBookingWindow({ booking_date: "2026-12-02", start_time: "23:00", duration_hours: 1, booking_type: "Open" }, now), null);
  assert.equal(validateBookingWindow({ booking_date: "2026-12-02", start_time: "10:00", duration_hours: 2, booking_type: "Open" }, now), "Open Table bookings require a 1-hour deposit.");
});

test("booking validation allows the current Hargeisa minute and rejects past starts", () => {
  const now = Date.parse("2026-12-02T07:22:45Z");
  assert.equal(validateBookingWindow({
    booking_date: "2026-12-02",
    start_time: "10:15",
    duration_hours: 1,
  }, now), "The booking start time must be now or in the future in Hargeisa time.");
});

test("booking validation accepts exact non-quarter-hour start times", () => {
  const now = Date.parse("2026-12-02T07:22:45Z");
  assert.equal(validateBookingWindow({
    booking_date: "2026-12-02",
    start_time: "10:31",
    duration_hours: 1,
  }, now), null);
  assert.equal(validateBookingWindow({
    booking_date: "2026-12-02",
    start_time: "10:15",
    duration_hours: 1,
  }, now), "The booking start time must be now or in the future in Hargeisa time.");
  assert.equal(validateBookingWindow({
    booking_date: "2026-12-02",
    start_time: "10:15",
    duration_hours: 1,
  }, now, 0), "The booking start time must be now or in the future in Hargeisa time.");
  assert.equal(validateBookingWindow({
    booking_date: "2026-12-01",
    start_time: "10:15",
    duration_hours: 1,
  }, now), "The booking start time must be now or in the future in Hargeisa time.");
  assert.equal(validateBookingWindow({
    booking_date: "2026-12-02",
    start_time: "10:22:30",
    duration_hours: 1,
  }, now), "A valid start time is required.");
  assert.equal(validateBookingWindow({
    booking_date: "2026-12-02",
    start_time: "10:15",
    duration_hours: 1,
    booking_type: "Open",
  }, now, 5), "The booking start time must be now or in the future in Hargeisa time.");
  assert.equal(validateBookingWindow({
    booking_date: "2026-12-02",
    start_time: "10:15",
    duration_hours: 1,
  }, now, 5), "The booking start time must be now or in the future in Hargeisa time.");
  assert.equal(validateBookingWindow({
    booking_date: "2026-12-02",
    start_time: "10:15",
    duration_hours: 1,
  }, now, 5), "The booking start time must be now or in the future in Hargeisa time.");
});
