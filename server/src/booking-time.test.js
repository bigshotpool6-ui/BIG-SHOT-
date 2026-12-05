import test from "node:test";
import assert from "node:assert/strict";
import { validateBookingWindow } from "./booking-time.js";

test("booking window validation enforces valid dates and a same-day end time", () => {
  assert.equal(validateBookingWindow({ booking_date: "2026-12-02", start_time: "21:00", duration_hours: 3 }), null);
  assert.equal(validateBookingWindow({ booking_date: "not-a-date", start_time: "10:00", duration_hours: 1 }), "A valid booking date is required.");
  assert.equal(validateBookingWindow({ booking_date: "2026-02-31", start_time: "10:00", duration_hours: 1 }), "A valid booking date is required.");
  assert.equal(validateBookingWindow({ booking_date: "2026-12-02", start_time: "23:00", duration_hours: 2 }), "The booking must end by midnight.");
  assert.equal(validateBookingWindow({ booking_date: "2026-12-02", start_time: "23:00", duration_hours: 1, booking_type: "Open" }), null);
  assert.equal(validateBookingWindow({ booking_date: "2026-12-02", start_time: "10:00", duration_hours: 2, booking_type: "Open" }), "Open Table bookings require a 1-hour deposit.");
});
