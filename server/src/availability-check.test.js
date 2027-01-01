import test from "node:test";
import assert from "node:assert/strict";
import { requireAvailabilityRows } from "./availability-check.js";

test("availability checks reject Supabase errors and log Postgres details", () => {
  const logs = [];
  const error = {
    code: "42703",
    message: 'column bookings.session_status does not exist',
    details: null,
    hint: null,
  };

  assert.throws(
    () => requireAvailabilityRows({ data: null, error }, "PATCH conflicts", {
      error: (message, details) => logs.push({ message, details }),
    }),
    (reason) => reason.name === "AvailabilityCheckError",
  );
  assert.deepEqual(logs, [{
    message: "Supabase availability check failed: PATCH conflicts",
    details: {
      code: "42703",
      message: 'column bookings.session_status does not exist',
      details: null,
      hint: null,
    },
  }]);
});

test("availability checks reject null conflict data without iterating it", () => {
  assert.throws(
    () => requireAvailabilityRows({ data: null, error: null }, "POST conflicts", {
      error: () => {},
    }),
    (reason) => reason.name === "AvailabilityCheckError",
  );
});
