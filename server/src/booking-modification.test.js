import test from "node:test";
import assert from "node:assert/strict";
import { bookingModificationSchema } from "./booking-modification.js";

test("booking modification accepts filled browser date, time, and duration values", () => {
  const parsed = bookingModificationSchema.safeParse({
    booking_date: "2027-01-01",
    start_time: "21:15",
    duration_hours: "1",
    booking_type: "Fixed",
  });

  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.data, {
    booking_date: "2027-01-01",
    start_time: "21:15",
    duration_hours: 1,
    booking_type: "Fixed",
  });
});

test("booking modification accepts exact non-quarter-hour start times", () => {
  const parsed = bookingModificationSchema.safeParse({
    booking_date: "2027-01-01",
    start_time: "20:31",
    duration_hours: "1",
    booking_type: "Fixed",
  });

  assert.equal(parsed.success, true);
  assert.equal(parsed.data.start_time, "20:31");
});
