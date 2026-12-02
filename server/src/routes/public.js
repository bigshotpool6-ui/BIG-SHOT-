import { Router } from "express";
import { z } from "zod";
import { bookingOverlaps, BOOKING_CONFLICT_MESSAGE } from "../../../shared/booking.js";
import { isValidISODate, validateBookingWindow } from "../booking-time.js";
import { supabaseAdmin } from "../supabase.js";

const router = Router();
const bookingSchema = z.object({
  table_id: z.string().uuid(),
  customer_name: z.string().trim().min(1).max(100),
  customer_phone: z.string().trim().min(5).max(30),
  booking_date: z.string(),
  start_time: z.string(),
  duration_hours: z.number().int(),
  total_amount: z.number().positive(),
  payment_method: z.enum(["Zaad", "eDahab"]),
});

router.get("/tables", async (_req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("tables")
      .select("id, name, hourly_rate, status, walk_in_occupied")
      .order("name");
    if (error) throw error;
    data.sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true }));
    res.json({ tables: data });
  } catch (error) { next(error); }
});

router.get("/availability", async (req, res, next) => {
  const date = z.string().safeParse(req.query.booking_date);
  if (!date.success || !isValidISODate(date.data)) {
    return res.status(400).json({ error: "A valid booking_date query parameter is required." });
  }
  try {
    const { data, error } = await supabaseAdmin
      .from("bookings")
      .select("table_id, start_time, duration_hours, status")
      .eq("booking_date", date.data)
      .in("status", ["Pending", "Confirmed"]);
    if (error) throw error;
    res.set("Cache-Control", "no-store").json({ bookings: data });
  } catch (error) { next(error); }
});

router.post("/bookings", async (req, res, next) => {
  const parsed = bookingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid booking details." });
  const booking = parsed.data;
  const windowError = validateBookingWindow(booking);
  if (windowError) return res.status(400).json({ error: windowError });
  try {
    const [{ data: table, error: tableError }, { data: existing, error: bookingsError }] = await Promise.all([
      supabaseAdmin.from("tables").select("id, hourly_rate, status, walk_in_occupied").eq("id", booking.table_id).single(),
      supabaseAdmin.from("bookings").select("table_id, start_time, duration_hours, status").eq("booking_date", booking.booking_date).in("status", ["Pending", "Confirmed"]),
    ]);
    if (tableError?.code === "PGRST116") return res.status(404).json({ error: "The selected table was not found." });
    if (tableError) throw tableError;
    if (bookingsError) throw bookingsError;
    if (table.status !== "Available" || table.walk_in_occupied) {
      return res.status(409).json({ error: "This table is currently unavailable." });
    }
    const expectedTotal = Number((Number(table.hourly_rate) * booking.duration_hours).toFixed(2));
    if (Number(booking.total_amount.toFixed(2)) !== expectedTotal) {
      return res.status(400).json({ error: "The table price changed. Please review the updated total and try again." });
    }
    if (bookingOverlaps(existing, booking.table_id, booking.start_time, booking.duration_hours)) {
      return res.status(409).json({ error: BOOKING_CONFLICT_MESSAGE });
    }
    const { data, error } = await supabaseAdmin.from("bookings").insert({
      ...booking,
      total_amount: expectedTotal,
      status: "Pending",
    }).select("id, status, total_amount").single();
    if (error?.code === "23P01") return res.status(409).json({ error: BOOKING_CONFLICT_MESSAGE });
    if (error?.code === "22023") return res.status(409).json({ error: "The table availability or price changed. Please refresh and try again." });
    if (error) throw error;
    res.status(201).json({ booking: data });
  } catch (error) { next(error); }
});

export default router;
