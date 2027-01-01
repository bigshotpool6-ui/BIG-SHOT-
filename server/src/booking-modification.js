import { z } from "zod";

export const bookingModificationSchema = z.object({
  booking_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
  start_time: z.string().trim().transform((time) => time.slice(0, 5)),
  duration_hours: z.union([z.number(), z.string()])
    .transform((value) => Number(value)),
  booking_type: z.enum(["Fixed", "Open"]).default("Fixed"),
}).refine(({ start_time: time }) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time), {
  path: ["start_time"],
  message: "Invalid start time.",
}).refine(({ duration_hours: duration }) => Number.isInteger(duration) && duration >= 1 && duration <= 12, {
  path: ["duration_hours"],
  message: "Invalid duration.",
});
