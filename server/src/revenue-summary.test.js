import assert from "node:assert/strict";
import test from "node:test";
import { buildRevenueSummary, getHargeisaDate } from "./revenue-summary.js";

test("uses Hargeisa dates for collection timestamps", () => {
  assert.equal(getHargeisaDate("2027-01-01T20:59:59Z"), "2027-01-01");
  assert.equal(getHargeisaDate("2027-01-01T21:00:00Z"), "2027-01-02");
});

test("includes confirmed fixed sales and open deposits in collected totals", () => {
  const result = buildRevenueSummary([
    {
      currency: "USD",
      payment_method: "Zaad",
      total_amount: 10,
      deposit_amount: null,
      final_total: null,
      status: "Confirmed",
      booking_type: "Fixed",
      created_at: "2027-01-01T10:00:00Z",
      session_ended_at: null,
    },
    {
      currency: "SLSH",
      payment_method: "Cash",
      total_amount: 30,
      deposit_amount: 10,
      final_total: null,
      status: "Confirmed",
      booking_type: "Open",
      created_at: "2027-01-01T11:00:00Z",
      session_ended_at: null,
    },
  ], [], "2027-01-01");

  assert.equal(result.summary.USD.Zaad, 10);
  assert.equal(result.summary.SLSH.Cash, 10);
  assert.equal(result.breakdown.confirmed.USD.Zaad, 10);
  assert.equal(result.breakdown.confirmed.SLSH.Cash, 10);
});

test("adds only an open session's remaining final amount to collected totals", () => {
  const result = buildRevenueSummary([
    {
      currency: "USD",
      payment_method: "eDahab",
      total_amount: 30,
      deposit_amount: 10,
      final_total: 30,
      status: "Completed",
      booking_type: "Open",
      created_at: "2027-01-01T10:00:00Z",
      session_ended_at: "2027-01-01T12:00:00Z",
    },
  ], [], "2027-01-01");

  assert.equal(result.summary.USD.eDahab, 30);
  assert.equal(result.breakdown.completed.USD.eDahab, 30);
});

test("includes walk-in totals using their session start or end date", () => {
  const result = buildRevenueSummary([], [
    {
      currency: "USD",
      payment_method: "Cash",
      total_amount: 12,
      deposit_amount: 5,
      started_at: "2027-01-01T10:00:00Z",
      ended_at: null,
    },
  ], "2027-01-01");

  assert.equal(result.summary.USD.Cash, 12);
  assert.equal(result.breakdown.walkIns.USD.Cash, 12);
});
