import { z } from "zod";

export function normalizeBookingStartTime(time) {
  const match = typeof time === "string" ? time.trim().match(/^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/) : null;
  if (!match || Number(match[2]) % 15 !== 0) return null;
  return `${match[1]}:${match[2]}`;
}

export const bookingModificationSchema = z.object({
  booking_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
  start_time: z.string().trim().transform(normalizeBookingStartTime),
  duration_hours: z.union([z.number(), z.string()])
    .transform((value) => Number(value)),
  booking_type: z.enum(["Fixed", "Open"]).default("Fixed"),
}).refine(({ start_time: time }) => time !== null, {
  path: ["start_time"],
  message: "Invalid start time.",
}).refine(({ duration_hours: duration }) => Number.isInteger(duration) && duration >= 1 && duration <= 12, {
  path: ["duration_hours"],
  message: "Invalid duration.",
});
