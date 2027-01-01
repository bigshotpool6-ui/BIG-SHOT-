import test from "node:test";
import assert from "node:assert/strict";
import {
  formatHargeisaDate,
  formatHargeisaTime,
  getHargeisaBookingEndEpoch,
  getHargeisaDateTime,
  getUpcomingHargeisaHourSlots,
  hargeisaDateTimeToEpoch,
  HARGEISA_TIME_ZONE,
  isHargeisaStartTimePast,
} from "./time.js";

test("shared Hargeisa time helpers format and convert Hargeisa wall time", () => {
  const now = Date.parse("2026-12-28T16:22:00.000Z");
  assert.equal(HARGEISA_TIME_ZONE, "Africa/Mogadishu");
  assert.deepEqual(getHargeisaDateTime(now), {
    date: "2026-12-28",
    time: "19:22",
    timeWithSeconds: "19:22:00",
    year: 2026,
    month: 12,
    day: 28,
    hour: 19,
    minute: 22,
  });
  assert.equal(hargeisaDateTimeToEpoch("2026-12-28", "19:22"), now);
  assert.equal(formatHargeisaDate("2026-12-28", { weekday: "short", month: "short", day: "numeric" }), "Mon, Dec 28");
  assert.equal(formatHargeisaTime(now, { seconds: true }), "19:22:00");
});

test("booking start validation accepts the current Hargeisa minute but rejects past times", () => {
  const now = Date.parse("2026-12-28T16:22:45.000Z");
  assert.equal(isHargeisaStartTimePast("2026-12-28", "19:22", now), false);
  assert.equal(isHargeisaStartTimePast("2026-12-28", "19:21", now), false);
  assert.equal(isHargeisaStartTimePast("2026-12-28", "19:21", now, 0), true);
  assert.equal(isHargeisaStartTimePast("2026-12-29", "19:22", now), false);
  assert.equal(isHargeisaStartTimePast("2026-02-31", "19:22", now), true);
  assert.equal(isHargeisaStartTimePast("2026-12-28", "19:22:01", now), true);
  assert.equal(isHargeisaStartTimePast("2026-12-28", "19:17", now, 5), false);
  assert.equal(isHargeisaStartTimePast("2026-12-28", "19:16", now, 5), true);
});

test("booking end timestamps and upcoming hour slots use Hargeisa wall time", () => {
  const now = Date.parse("2026-12-28T16:22:00.000Z");
  assert.equal(
    getHargeisaBookingEndEpoch("2026-12-28", "19:22", 1),
    Date.parse("2026-12-28T17:22:00.000Z"),
  );
  assert.deepEqual(getUpcomingHargeisaHourSlots(now, 3), [
    { date: "2026-12-28", time: "20:00" },
    { date: "2026-12-28", time: "21:00" },
    { date: "2026-12-28", time: "22:00" },
  ]);
  assert.deepEqual(getUpcomingHargeisaHourSlots(Date.parse("2026-12-28T21:30:00Z"), 2), [
    { date: "2026-12-29", time: "01:00" },
    { date: "2026-12-29", time: "02:00" },
  ]);
});
