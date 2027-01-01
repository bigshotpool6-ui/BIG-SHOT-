import { Router } from "express";
import { z } from "zod";
import { bookingOverlaps, BOOKING_CONFLICT_MESSAGE } from "../../../shared/booking.js";
import { isValidISODate, validateBookingWindow } from "../booking-time.js";
import { config } from "../config.js";
import { supabaseAdmin } from "../supabase.js";
import { bookingModificationSchema } from "../booking-modification.js";

const router = Router();
const bookingSchema = z.object({
  table_id: z.string().uuid(),
  customer_name: z.string().trim().min(1).max(100),
  customer_phone: z.string().trim().min(5).max(30),
  booking_date: z.string(),
  start_time: z.string(),
  duration_hours: z.number().int(),
  total_amount: z.number().positive(),
  booking_type: z.enum(["Fixed", "Open"]),
  currency: z.enum(["USD", "SLSH"]),
  payment_method: z.enum(["Zaad", "eDahab"]),
});

router.get("/settings", async (_req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from("hall_settings")
      .select("hourly_rate_usd, hourly_rate_slsh, zaad_merchant_usd, zaad_merchant_slsh, edahab_merchant_usd, edahab_merchant_slsh, zaad_ussd_format_usd, zaad_ussd_format_slsh, edahab_ussd_format_usd, edahab_ussd_format_slsh")
      .eq("id", true).single();
    if (error) throw error;
    res.json({ settings: data });
  } catch (error) { next(error); }
});

router.get("/bookings/:id", async (req, res, next) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ error: "Invalid booking." });
  try {
    const { data, error } = await supabaseAdmin
      .from("bookings")
      .select("id, table_id, booking_date, start_time, duration_hours, booking_type, currency, total_amount, deposit_amount, payment_method, status, session_status")
      .eq("id", id.data).single();
    if (error?.code === "PGRST116") return res.status(404).json({ error: "Booking not found." });
    if (error) throw error;
    res.set("Cache-Control", "no-store").json({ booking: data });
  } catch (error) { next(error); }
});

router.patch("/bookings/:id", async (req, res, next) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ error: "Invalid booking." });
  const parsed = bookingModificationSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "A valid date, start time, and duration are required." });
  const changes = parsed.data;
  try {
    const { data: existing, error: existingError } = await supabaseAdmin
      .from("bookings")
      .select("id, table_id, booking_date, start_time, duration_hours, booking_type, currency, status, session_status, session_started_at, session_ended_at, final_total")
      .eq("id", id.data).single();
    if (existingError?.code === "PGRST116") return res.status(404).json({ error: "Booking not found." });
    if (existingError) throw existingError;
    if (!["Pending", "Confirmed"].includes(existing.status)) {
      return res.status(409).json({ error: "This booking can no longer be modified." });
    }
    if (existing.booking_type === "Open" && existing.session_status === "Active") {
      return res.status(409).json({ error: "An active Open Table session cannot be modified." });
    }
    const updatedBooking = {
      ...existing,
      ...changes,
      duration_hours: changes.booking_type === "Open" ? 1 : changes.duration_hours,
    };
    const windowError = validateBookingWindow(
      updatedBooking,
      Date.now(),
      config.bookingStartGraceMinutes,
    );
    if (windowError) return res.status(400).json({ error: windowError });
    const [{ data: settings, error: settingsError }, { data: conflicts, error: conflictsError }] = await Promise.all([
      supabaseAdmin.from("hall_settings").select("hourly_rate_usd, hourly_rate_slsh").eq("id", true).single(),
      supabaseAdmin.from("bookings")
        .select("id, table_id, start_time, duration_hours, booking_type, session_status, status")
        .eq("booking_date", updatedBooking.booking_date)
        .in("status", ["Pending", "Confirmed"]),
    ]);
    if (settingsError) {
      console.error("Failed to load pricing for booking PATCH:", {
        bookingId: id.data,
        code: settingsError.code,
        message: settingsError.message,
        details: settingsError.details,
        hint: settingsError.hint,
      });
      return res.status(503).json({ error: "Booking availability could not be verified. Please try again." });
    }
    if (conflictsError) {
      console.error("Failed to load booking conflicts for PATCH:", {
        bookingId: id.data,
        code: conflictsError.code,
        message: conflictsError.message,
        details: conflictsError.details,
        hint: conflictsError.hint,
      });
      return res.status(503).json({ error: "Booking availability could not be verified. Please try again." });
    }
    if (!Array.isArray(conflicts.data)) {
      console.error("Booking conflict query returned invalid data:", {
        bookingId: id.data,
        dataType: typeof conflicts.data,
      });
      return res.status(503).json({ error: "Booking availability could not be verified. Please try again." });
    }
    const activeSessions = await supabaseAdmin.from("bookings")
      .select("id, table_id, start_time, duration_hours, booking_type, session_status, status")
      .eq("table_id", existing.table_id)
      .eq("booking_type", "Open")
      .eq("session_status", "Active")
      .eq("status", "Confirmed");
    if (activeSessions.error) {
      console.error("Failed to load active Open Table sessions for booking PATCH:", {
        bookingId: id.data,
        code: activeSessions.error.code,
        message: activeSessions.error.message,
        details: activeSessions.error.details,
        hint: activeSessions.error.hint,
      });
      return res.status(503).json({ error: "Booking availability could not be verified. Please try again." });
    }
    if (!Array.isArray(activeSessions.data)) {
      console.error("Active Open Table session query returned invalid data:", {
        bookingId: id.data,
        dataType: typeof activeSessions.data,
      });
      return res.status(503).json({ error: "Booking availability could not be verified. Please try again." });
    }
    const hourlyRate = existing.currency === "USD" ? settings.hourly_rate_usd : settings.hourly_rate_slsh;
    if (hourlyRate === null) return res.status(400).json({ error: "Pricing is not configured for this booking." });
    const totalAmount = Number((Number(hourlyRate) * updatedBooking.duration_hours).toFixed(2));
    if (bookingOverlaps(
      [...conflicts.data, ...activeSessions.data].filter((booking) => booking.id !== id.data),
      existing.table_id,
      updatedBooking.start_time,
      updatedBooking.duration_hours,
      updatedBooking.booking_type,
    )) {
      return res.status(409).json({ error: BOOKING_CONFLICT_MESSAGE });
    }
    const { data, error } = await supabaseAdmin.from("bookings").update({
      booking_date: updatedBooking.booking_date,
      start_time: updatedBooking.start_time,
      duration_hours: updatedBooking.duration_hours,
      booking_type: updatedBooking.booking_type,
      total_amount: totalAmount,
      deposit_amount: updatedBooking.booking_type === "Open" ? totalAmount : null,
      session_started_at: updatedBooking.booking_type === "Fixed" ? null : existing.session_started_at,
      session_ended_at: updatedBooking.booking_type === "Fixed" ? null : existing.session_ended_at,
      session_status: updatedBooking.booking_type === "Fixed" ? null : existing.session_status,
      final_total: updatedBooking.booking_type === "Fixed" ? null : existing.final_total,
    }).eq("id", id.data).select("id, table_id, booking_date, start_time, duration_hours, booking_type, currency, total_amount, deposit_amount, payment_method, status, session_status").single();
    if (error?.code === "23P01") return res.status(409).json({ error: BOOKING_CONFLICT_MESSAGE });
    if (error?.code === "22023") return res.status(409).json({ error: "The table availability or price changed. Please refresh and try again." });
    if (error) throw error;
    res.set("Cache-Control", "no-store").json({ booking: data });
  } catch (error) {
    console.error("Booking PATCH failed:", {
      bookingId: id.data,
      code: error?.code,
      message: error?.message,
      details: error?.details,
      hint: error?.hint,
    });
    next(error);
  }
});

router.delete("/bookings/:id", async (req, res, next) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ error: "Invalid booking." });
  try {
    const { data: existing, error: existingError } = await supabaseAdmin
      .from("bookings")
      .select("id, status, booking_type, session_status")
      .eq("id", id.data).single();
    if (existingError?.code === "PGRST116") return res.status(404).json({ error: "Booking not found." });
    if (existingError) throw existingError;
    if (!["Pending", "Confirmed"].includes(existing.status)) {
      return res.status(409).json({ error: "This booking can no longer be cancelled." });
    }
    if (existing.booking_type === "Open" && existing.session_status === "Active") {
      return res.status(409).json({ error: "An active Open Table session cannot be cancelled from the booking page." });
    }
    const { data, error } = await supabaseAdmin.from("bookings").update({ status: "Cancelled" })
      .eq("id", id.data).select("id, status").single();
    if (error) throw error;
    res.set("Cache-Control", "no-store").json({ booking: data });
  } catch (error) { next(error); }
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
    const [datedBookings, activeSessions] = await Promise.all([
      supabaseAdmin.from("bookings")
        .select("id, table_id, start_time, duration_hours, booking_type, session_status, status")
        .eq("booking_date", date.data)
        .in("status", ["Pending", "Confirmed"]),
      supabaseAdmin.from("bookings")
        .select("id, table_id, start_time, duration_hours, booking_type, session_status, status")
        .eq("booking_type", "Open")
        .eq("session_status", "Active")
        .eq("status", "Confirmed"),
    ]);
    if (datedBookings.error) throw datedBookings.error;
    if (activeSessions.error) throw activeSessions.error;
    const uniqueBookings = new Map([...datedBookings.data, ...activeSessions.data].map((booking) => [booking.id, booking]));
    res.set("Cache-Control", "no-store").json({ bookings: [...uniqueBookings.values()] });
  } catch (error) { next(error); }
});

router.post("/bookings", async (req, res, next) => {
  const parsed = bookingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid booking details." });
  const booking = parsed.data;
  const windowError = validateBookingWindow(
    booking,
    Date.now(),
    config.bookingStartGraceMinutes,
  );
  if (windowError) return res.status(400).json({ error: windowError });
  try {
    const [{ data: table, error: tableError }, { data: existing, error: bookingsError }] = await Promise.all([
      supabaseAdmin.from("tables").select("id, status, walk_in_occupied").eq("id", booking.table_id).single(),
      supabaseAdmin.from("bookings")
        .select("table_id, start_time, duration_hours, booking_type, session_status, status")
        .eq("booking_date", booking.booking_date).in("status", ["Pending", "Confirmed"]),
    ]);
    if (tableError?.code === "PGRST116") return res.status(404).json({ error: "The selected table was not found." });
    if (tableError) throw tableError;
    if (bookingsError) throw bookingsError;
    if (table.status !== "Available" || table.walk_in_occupied) {
      return res.status(409).json({ error: "This table is currently unavailable." });
    }
    const [{ data: settings, error: settingsError }, { data: activeSessions, error: sessionsError }] = await Promise.all([
      supabaseAdmin.from("hall_settings").select("hourly_rate_usd, hourly_rate_slsh").eq("id", true).single(),
      supabaseAdmin.from("bookings").select("table_id, start_time, duration_hours, booking_type, session_status, status")
        .eq("table_id", booking.table_id).eq("booking_type", "Open").eq("session_status", "Active").eq("status", "Confirmed"),
    ]);
    if (settingsError) throw settingsError;
    if (sessionsError) throw sessionsError;
    const hourlyRate = booking.currency === "USD" ? settings.hourly_rate_usd : settings.hourly_rate_slsh;
    if (hourlyRate === null) {
      return res.status(400).json({ error: "SLSH pricing has not been configured by the hall." });
    }
    const expectedTotal = Number((Number(hourlyRate) * booking.duration_hours).toFixed(2));
    if (Number(booking.total_amount.toFixed(2)) !== expectedTotal) {
      return res.status(400).json({ error: "The price changed. Please review the updated total and try again." });
    }
    if (bookingOverlaps([...existing, ...activeSessions], booking.table_id, booking.start_time, booking.duration_hours, booking.booking_type)) {
      return res.status(409).json({ error: BOOKING_CONFLICT_MESSAGE });
    }
    const finalWindowError = validateBookingWindow(
      booking,
      Date.now(),
      config.bookingStartGraceMinutes,
    );
    if (finalWindowError) return res.status(400).json({ error: finalWindowError });
    const { data, error } = await supabaseAdmin.from("bookings").insert({
      ...booking,
      total_amount: expectedTotal,
      deposit_amount: booking.booking_type === "Open" ? expectedTotal : null,
      status: "Pending",
    }).select("id, table_id, booking_date, start_time, duration_hours, status, total_amount, currency, booking_type, deposit_amount, payment_method").single();
    if (error?.code === "23P01") return res.status(409).json({ error: BOOKING_CONFLICT_MESSAGE });
    if (error?.code === "22023") return res.status(409).json({ error: "The table availability or price changed. Please refresh and try again." });
    if (error) throw error;
    res.status(201).json({ booking: data });
  } catch (error) { next(error); }
});

export default router;
