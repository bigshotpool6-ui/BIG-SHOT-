import test from "node:test";
import assert from "node:assert/strict";
import {
  bookingOverlaps,
  buildPaymentDialDetails,
  DEFAULT_USSD_FORMATS,
  formatCurrency,
  getUssdFormat,
  intervalsOverlap,
  isValidUssdFormat,
  normalizeStartTimeToQuarterHour,
  timeToMinutes,
} from "./booking.js";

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

test("start times round to 15-minute increments", () => {
  assert.equal(normalizeStartTimeToQuarterHour("09:13"), "09:15");
  assert.equal(normalizeStartTimeToQuarterHour("09:07"), "09:00");
  assert.equal(normalizeStartTimeToQuarterHour("23:59"), "23:45");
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

test("open bookings block later times and active sessions block every slot", () => {
  const bookings = [
    { table_id: "one", start_time: "10:00:00", duration_hours: 1, booking_type: "Open", status: "Confirmed" },
    { table_id: "one", start_time: "18:00:00", duration_hours: 2, booking_type: "Fixed", status: "Confirmed" },
  ];
  assert.equal(bookingOverlaps(bookings, "one", "11:00", 1), true);
  assert.equal(bookingOverlaps(bookings, "one", "09:00", 1), false);
  assert.equal(bookingOverlaps([{ ...bookings[0], session_status: "Active" }], "one", "09:00", 1), true);
  assert.equal(bookingOverlaps([{ ...bookings[0], session_status: "Ended" }], "one", "12:00", 1), false);
  assert.equal(bookingOverlaps([{ table_id: "one", start_time: "11:00", duration_hours: 1, status: "Confirmed" }], "one", "10:00", 1, "Open"), true);
  assert.equal(bookingOverlaps(bookings, "one", "19:00", 1, "Open"), true);
  assert.equal(bookingOverlaps([{ ...bookings[1], status: "Completed" }], "one", "19:00", 1), false);
});

test("currency formatting distinguishes USD from Somaliland shillings", () => {
  assert.equal(formatCurrency(12.5, "USD"), "$12.50");
  assert.equal(formatCurrency(12500, "SLSH"), "SLSH 12,500.00");
});

test("currency and provider have independent safe USSD formats with standard fallbacks", () => {
  assert.equal(isValidUssdFormat("*880*{merchant}*{amount}#"), true);
  assert.equal(isValidUssdFormat("javascript:alert({merchant})"), false);
  assert.equal(isValidUssdFormat("*880*{merchant}#"), false);
  assert.equal(getUssdFormat({}, "Zaad", "USD"), DEFAULT_USSD_FORMATS.zaad_ussd_format_usd);
  assert.equal(getUssdFormat({}, "Zaad", "SLSH"), DEFAULT_USSD_FORMATS.zaad_ussd_format_slsh);
  assert.equal(getUssdFormat({}, "eDahab", "USD"), DEFAULT_USSD_FORMATS.edahab_ussd_format_usd);
  assert.equal(getUssdFormat({}, "eDahab", "SLSH"), DEFAULT_USSD_FORMATS.edahab_ussd_format_slsh);
  const details = buildPaymentDialDetails({
    zaad_ussd_format_slsh: "*881*{amount}*{merchant}#",
  }, {
    provider: "Zaad",
    currency: "SLSH",
    merchant: "+252 61-1234567",
    amount: 12500,
  });
  assert.deepEqual(details, {
    dialCode: "*881*12500*252611234567#",
    href: "tel:*881*12500*252611234567%23",
  });
  assert.equal(buildPaymentDialDetails({}, {
    provider: "Zaad",
    currency: "USD",
    merchant: "252611234567",
    amount: 2.5,
  }).dialCode, "*880*252611234567*2*5#");
  assert.equal(buildPaymentDialDetails({}, {
    provider: "Zaad",
    currency: "USD",
    merchant: "252611234567",
    amount: 2,
  }).dialCode, "*880*252611234567*2#");
  assert.equal(buildPaymentDialDetails({}, {
    provider: "Zaad",
    currency: "USD",
    merchant: "252611234567",
    amount: 2.05,
  }).dialCode, "*880*252611234567*2*05#");
  assert.equal(getUssdFormat({ edahab_ussd_format_usd: "invalid" }, "eDahab", "USD"), DEFAULT_USSD_FORMATS.edahab_ussd_format_usd);
});
