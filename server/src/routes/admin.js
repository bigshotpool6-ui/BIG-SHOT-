import { Router } from "express";
import { z } from "zod";
import { requireOwner } from "../middleware/owner.js";
import { supabaseAdmin } from "../supabase.js";
import { config } from "../config.js";
import { isValidISODate } from "../booking-time.js";
import { DEFAULT_USSD_FORMATS, isValidUssdFormat } from "../../../shared/booking.js";
import { getHargeisaBookingEndEpoch } from "../../../shared/time.js";

const router = Router();
router.use(requireOwner);

router.get("/tables", async (_req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from("tables").select("id, name, hourly_rate, status, walk_in_occupied").order("name");
    if (error) throw error;
    data.sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true }));
    res.json({ tables: data });
  } catch (error) { next(error); }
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

router.get("/push/status", (req, res) => {
  const configured = Boolean(config.vapidPublicKey && config.vapidPrivateKey && config.vapidSubject);
  res.json({ configured, publicKey: configured ? config.vapidPublicKey : null });
});

router.post("/push/subscriptions", async (req, res, next) => {
  const subscription = z.object({
    endpoint: z.string().url().refine((value) => new URL(value).protocol === "https:", "A secure push endpoint is required."),
    expirationTime: z.number().nullable().optional(),
    keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }).strict(),
  }).strict().safeParse(req.body);
  if (!subscription.success) {
    return res.status(400).json({ error: subscription.error.issues[0]?.message || "Invalid push subscription." });
  }
  if (!config.vapidPublicKey || !config.vapidPrivateKey || !config.vapidSubject) {
    return res.status(503).json({ error: "Background alerts are not configured on the booking server." });
  }
  try {
    const { error } = await supabaseAdmin.from("admin_push_subscriptions").upsert({
      user_id: req.owner.id,
      endpoint: subscription.data.endpoint,
      subscription: subscription.data,
    }, { onConflict: "user_id,endpoint" });
    if (error) throw error;
    res.status(201).json({ subscribed: true });
  } catch (error) { next(error); }
});

router.delete("/push/subscriptions", async (req, res, next) => {
  const endpoint = z.string().url().safeParse(req.body?.endpoint);
  if (!endpoint.success) return res.status(400).json({ error: "A valid push endpoint is required." });
  try {
    const { error } = await supabaseAdmin.from("admin_push_subscriptions")
      .delete().eq("user_id", req.owner.id).eq("endpoint", endpoint.data);
    if (error) throw error;
    res.json({ subscribed: false });
  } catch (error) { next(error); }
});

router.patch("/settings", async (req, res, next) => {
  const settings = z.object({
    hourly_rate_usd: z.number().positive().max(99999999).optional(),
    hourly_rate_slsh: z.number().positive().max(99999999).nullable().optional(),
    zaad_merchant_usd: z.string().trim().max(100).nullable().optional(),
    zaad_merchant_slsh: z.string().trim().max(100).nullable().optional(),
    edahab_merchant_usd: z.string().trim().max(100).nullable().optional(),
    edahab_merchant_slsh: z.string().trim().max(100).nullable().optional(),
    zaad_ussd_format_usd: z.string().trim().max(160).refine((value) => value === "" || isValidUssdFormat(value), "Use a USSD format with {merchant} and {amount} placeholders.").optional(),
    zaad_ussd_format_slsh: z.string().trim().max(160).refine((value) => value === "" || isValidUssdFormat(value), "Use a USSD format with {merchant} and {amount} placeholders.").optional(),
    edahab_ussd_format_usd: z.string().trim().max(160).refine((value) => value === "" || isValidUssdFormat(value), "Use a USSD format with {merchant} and {amount} placeholders.").optional(),
    edahab_ussd_format_slsh: z.string().trim().max(160).refine((value) => value === "" || isValidUssdFormat(value), "Use a USSD format with {merchant} and {amount} placeholders.").optional(),
  }).strict().refine((value) => Object.keys(value).length > 0, "Provide at least one setting to update.")
    .transform((value) => Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        typeof item === "string" && item.length === 0
          ? DEFAULT_USSD_FORMATS[key] || null
          : item,
      ]),
    )).safeParse(req.body);
  if (!settings.success) return res.status(400).json({ error: settings.error.issues[0]?.message || "Invalid hall settings." });
  try {
    const { data, error } = await supabaseAdmin.from("hall_settings").update({
      ...settings.data,
      updated_at: new Date().toISOString(),
    }).eq("id", true)
      .select("hourly_rate_usd, hourly_rate_slsh, zaad_merchant_usd, zaad_merchant_slsh, edahab_merchant_usd, edahab_merchant_slsh, zaad_ussd_format_usd, zaad_ussd_format_slsh, edahab_ussd_format_usd, edahab_ussd_format_slsh")
      .single();
    if (error) throw error;
    res.json({ settings: data });
  } catch (error) { next(error); }
});

router.patch("/tables/:id", async (req, res, next) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const changes = z.object({
    walk_in_occupied: z.boolean().optional(),
    status: z.enum(["Available", "Maintenance"]).optional(),
  }).strict().refine((value) => Object.keys(value).length > 0, "Provide at least one table field to update.").safeParse(req.body);
  if (!id.success || !changes.success) return res.status(400).json({ error: changes.error?.issues[0]?.message || "Invalid table update." });
  try {
    const { data, error } = await supabaseAdmin.from("tables").update(changes.data).eq("id", id.data)
      .select("id, name, hourly_rate, status, walk_in_occupied").single();
    if (error?.code === "PGRST116") return res.status(404).json({ error: "The selected table was not found." });
    if (error) throw error;
    res.json({ table: data });
  } catch (error) { next(error); }
});

router.get("/bookings", async (req, res, next) => {
  const query = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    status: z.enum(["Pending", "Confirmed", "Cancelled", "Completed"]).optional(),
  }).safeParse(req.query);
  if (!query.success || !isValidISODate(query.data.date)) {
    return res.status(400).json({ error: "A valid date filter is required." });
  }
  try {
    let request = supabaseAdmin.from("bookings")
      .select("id, table_id, customer_name, customer_phone, booking_date, start_time, duration_hours, booking_type, currency, total_amount, deposit_amount, final_total, session_started_at, session_ended_at, session_status, payment_method, status, tables(name)")
      .eq("booking_date", query.data.date)
      .order("start_time");
    if (query.data.status) request = request.eq("status", query.data.status);
    const [datedBookings, activeSessions] = await Promise.all([
      request,
      supabaseAdmin.from("bookings")
        .select("id, table_id, customer_name, customer_phone, booking_date, start_time, duration_hours, booking_type, currency, total_amount, deposit_amount, final_total, session_started_at, session_ended_at, session_status, payment_method, status, tables(name)")
        .eq("booking_type", "Open").eq("session_status", "Active").eq("status", "Confirmed")
        .order("start_time"),
    ]);
    if (datedBookings.error) throw datedBookings.error;
    if (activeSessions.error) throw activeSessions.error;
    const uniqueBookings = new Map([...datedBookings.data, ...activeSessions.data].map((booking) => [booking.id, booking]));
    const bookings = [...uniqueBookings.values()].map(({ tables, ...booking }) => ({ ...booking, table_name: tables?.name || "Unknown table" }))
      .sort((left, right) => left.booking_date.localeCompare(right.booking_date) || left.start_time.localeCompare(right.start_time));
    res.json({ bookings });
  } catch (error) { next(error); }
});

router.get("/bookings/monitor", async (_req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from("bookings")
      .select("id, table_id, booking_date, start_time, duration_hours, booking_type, status, tables(name)")
      .eq("booking_type", "Fixed")
      .eq("status", "Confirmed");
    if (error) throw error;
    const bookings = data.map(({ tables, ...booking }) => ({
      ...booking,
      table_name: tables?.name || "Unknown table",
    }));
    res.json({ bookings });
  } catch (error) { next(error); }
});

router.patch("/bookings/:id/status", async (req, res, next) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({ status: z.enum(["Confirmed", "Cancelled", "Completed"]) }).safeParse(req.body);
  if (!id.success || !body.success) return res.status(400).json({ error: "Invalid booking status update." });
  try {
    const { data: current, error: fetchError } = await supabaseAdmin.from("bookings")
      .select("id, status, booking_type, booking_date, start_time, duration_hours, session_status")
      .eq("id", id.data).single();
    if (fetchError?.code === "PGRST116") return res.status(404).json({ error: "Booking not found." });
    if (fetchError) throw fetchError;
    if (current.status === "Cancelled") return res.status(409).json({ error: "A cancelled booking cannot be changed." });
    if (current.status === "Completed") return res.status(409).json({ error: "A completed booking cannot be changed." });
    if (body.data.status === "Cancelled" && current.session_status === "Active") {
      return res.status(409).json({ error: "End the active Open Table session before changing its booking status." });
    }
    if (body.data.status === "Completed") {
      const endTime = current.booking_type === "Fixed"
        ? getHargeisaBookingEndEpoch(current.booking_date, current.start_time, current.duration_hours)
        : Number.NaN;
      if (current.status !== "Confirmed" || !Number.isFinite(endTime) || endTime > Date.now()) {
        return res.status(409).json({ error: "Only a confirmed timed booking whose Hargeisa end time has passed can be completed." });
      }
    }
    if (body.data.status === "Confirmed" && current.status !== "Pending") {
      return res.status(409).json({ error: "Only pending bookings can be confirmed." });
    }
    const { data, error } = await supabaseAdmin.from("bookings").update({ status: body.data.status }).eq("id", id.data)
      .select("id, status").single();
    if (error) throw error;
    res.json({ booking: data });
  } catch (error) { next(error); }
});

router.post("/bookings/:id/session/start", async (req, res, next) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ error: "Invalid booking." });
  try {
    const { data, error } = await supabaseAdmin.from("bookings").update({
      session_status: "Active",
      session_started_at: new Date().toISOString(),
    }).eq("id", id.data).eq("booking_type", "Open").eq("status", "Confirmed").is("session_status", null)
      .select("id, session_status, session_started_at").single();
    if (error?.code === "PGRST116") return res.status(409).json({ error: "Only a confirmed Open Table booking that has not started can begin a session." });
    if (error) throw error;
    res.json({ booking: data });
  } catch (error) { next(error); }
});

router.post("/bookings/:id/session/end", async (req, res, next) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({ final_total: z.number().min(0).max(99999999) }).strict().safeParse(req.body);
  if (!id.success || !body.success) return res.status(400).json({ error: body.error?.issues[0]?.message || "Enter a valid final total." });
  try {
    const { data, error } = await supabaseAdmin.from("bookings").update({
      session_status: "Ended",
      session_ended_at: new Date().toISOString(),
      final_total: body.data.final_total,
    }).eq("id", id.data).eq("booking_type", "Open").eq("status", "Confirmed").eq("session_status", "Active")
      .select("id, session_status, session_started_at, session_ended_at, final_total, deposit_amount, currency").single();
    if (error?.code === "PGRST116") return res.status(409).json({ error: "Only an active Open Table session can be ended." });
    if (error) throw error;
    res.json({ booking: data });
  } catch (error) { next(error); }
});

export default router;
