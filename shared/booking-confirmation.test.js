import test from "node:test";
import assert from "node:assert/strict";
import { buildBookingConfirmation } from "./booking-confirmation.js";

test("booking confirmation captures reference, table, schedule, and payment details", () => {
  assert.deepEqual(buildBookingConfirmation({
    id: "booking-123",
    table_name: "Table 4",
    booking_date: "2027-01-01",
    start_time: "20:31",
    booking_type: "Fixed",
    duration_hours: 2,
    payment_method: "Zaad",
  }), {
    reference: "booking-123",
    tableName: "Table 4",
    bookingDate: "2027-01-01",
    startTime: "20:31",
    bookingType: "Fixed",
    durationHours: 2,
    paymentMethod: "Zaad",
    status: "Pending",
  });
});
