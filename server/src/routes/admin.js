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

router.get("/active-sessions", async (_req, res, next) => {
  try {
    const [fixed, open, walkIns] = await Promise.all([
      supabaseAdmin.from("bookings")
        .select("id, table_id, customer_name, booking_date, start_time, duration_hours, booking_type, currency, total_amount, deposit_amount, payment_method, status, session_started_at, session_status, tables(name)")
        .eq("status", "Confirmed")
        .eq("booking_type", "Fixed"),
      supabaseAdmin.from("bookings")
        .select("id, table_id, customer_name, booking_date, start_time, duration_hours, booking_type, currency, total_amount, deposit_amount, payment_method, status, session_started_at, session_status, tables(name)")
        .eq("status", "Confirmed")
        .eq("booking_type", "Open")
        .eq("session_status", "Active"),
      supabaseAdmin.from("pool_sessions")
        .select("id, table_id, duration_minutes, started_at, ended_at, status, currency, payment_method, total_amount, deposit_amount, tables(name)")
        .eq("status", "Active"),
    ]);
    const error = fixed.error || open.error || walkIns.error;
    if (error) throw error;
    const now = Date.now();
    const sessions = [
      ...fixed.data
        .filter((booking) => {
          const start = getHargeisaBookingEndEpoch(booking.booking_date, booking.start_time, 0);
          const end = getHargeisaBookingEndEpoch(booking.booking_date, booking.start_time, booking.duration_hours);
          return start <= now && end > now;
        })
        .map(({ tables: table, ...booking }) => ({
          id: booking.id,
          table_id: booking.table_id,
          table_name: table?.name || "Unknown table",
          session_type: "Timed",
          customer_name: booking.customer_name,
          started_at: getHargeisaBookingEndEpoch(booking.booking_date, booking.start_time, 0),
          duration_minutes: booking.duration_hours * 60,
          currency: booking.currency,
          payment_method: booking.payment_method,
          amount: booking.total_amount,
          status: "Active",
        })),
      ...open.data.map(({ tables: table, ...booking }) => ({
        id: booking.id,
        table_id: booking.table_id,
        table_name: table?.name || "Unknown table",
        session_type: "Open",
        customer_name: booking.customer_name,
        started_at: booking.session_started_at,
        duration_minutes: null,
        currency: booking.currency,
        payment_method: booking.payment_method,
        amount: booking.deposit_amount,
        status: "Active",
      })),
      ...walkIns.data.map(({ tables: table, ...session }) => ({
        id: session.id,
        table_id: session.table_id,
        table_name: table?.name || "Unknown table",
        session_type: "WalkIn",
        customer_name: "Walk-in",
        started_at: session.started_at,
        duration_minutes: session.duration_minutes,
        currency: session.currency,
        payment_method: session.payment_method,
        amount: session.total_amount,
        status: "Active",
      })),
    ];
    res.json({ sessions });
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
    const { data: current, error: currentError } = await supabaseAdmin
      .from("tables").select("id, status, walk_in_occupied").eq("id", id.data).single();
    if (currentError?.code === "PGRST116") return res.status(404).json({ error: "The selected table was not found." });
    if (currentError) throw currentError;

    if (changes.data.walk_in_occupied === true && !current.walk_in_occupied) {
      const { data: settings, error: settingsError } = await supabaseAdmin
        .from("hall_settings").select("hourly_rate_usd").eq("id", true).single();
      if (settingsError) throw settingsError;
      const { error: sessionError } = await supabaseAdmin.from("pool_sessions").insert({
        table_id: id.data,
        session_type: "WalkIn",
        customer_name: "Walk-in",
        currency: "USD",
        payment_method: "Cash",
        duration_minutes: 60,
        total_amount: settings.hourly_rate_usd,
        deposit_amount: settings.hourly_rate_usd,
      });
      if (sessionError) throw sessionError;
    }

    if (changes.data.walk_in_occupied === false && current.walk_in_occupied) {
      const { data: activeSession, error: activeError } = await supabaseAdmin
        .from("pool_sessions").select("id").eq("table_id", id.data).eq("status", "Active").single();
      if (activeError && activeError.code !== "PGRST116") throw activeError;
      if (activeSession) {
        const { error: endError } = await supabaseAdmin.from("pool_sessions").update({
          status: "Ended",
          ended_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }).eq("id", activeSession.id);
        if (endError) throw endError;
      }
    }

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

router.post("/active-sessions/:sessionType/:id/extend", async (req, res, next) => {
  const sessionType = z.enum(["Timed", "WalkIn"]).safeParse(req.params.sessionType);
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({ minutes: z.number().int().refine((value) => value === 60, "Only 1-hour extensions are supported.") }).safeParse(req.body);
  if (!sessionType.success || !id.success || !body.success) {
    return res.status(400).json({ error: body.error?.issues[0]?.message || "Invalid session extension." });
  }
  try {
    if (sessionType.data === "WalkIn") {
      const { data: current, error: fetchError } = await supabaseAdmin
        .from("pool_sessions").select("id, duration_minutes").eq("id", id.data).eq("status", "Active").single();
      if (fetchError?.code === "PGRST116") return res.status(404).json({ error: "This walk-in session was not found or is no longer active." });
      if (fetchError) {
        console.error("Failed to load walk-in session for extension:", fetchError);
        return res.status(500).json({ error: "The walk-in session could not be loaded for extension." });
      }
      const proposedMinutes = current.duration_minutes + body.data.minutes;
      if (proposedMinutes > 1440) {
        return res.status(400).json({ error: "The walk-in session cannot exceed 24 hours." });
      }
      const { data, error } = await supabaseAdmin.from("pool_sessions").update({
        duration_minutes: proposedMinutes,
        updated_at: new Date().toISOString(),
      }).eq("id", id.data).eq("status", "Active")
        .select("id, duration_minutes").single();
      if (error) {
        console.error("Failed to extend walk-in session:", error);
        return res.status(409).json({ error: error.message || "The walk-in session could not be extended." });
      }
      return res.json({ session: data });
    }
    const { data: current, error: fetchError } = await supabaseAdmin
      .from("bookings").select("id, table_id, booking_date, start_time, duration_hours, currency, status, booking_type").eq("id", id.data)
      .eq("status", "Confirmed").eq("booking_type", "Fixed").single();
    if (fetchError?.code === "PGRST116") return res.status(404).json({ error: "This timed booking was not found or is no longer confirmed." });
    if (fetchError) {
      console.error("Failed to load timed booking for extension:", fetchError);
      return res.status(500).json({ error: "The timed booking could not be loaded for extension." });
    }
    const durationHours = Number(current.duration_hours) + body.data.minutes / 60;
    if (durationHours > 12) {
      return res.status(400).json({ error: "A timed booking cannot exceed 12 hours." });
    }
    const { data: settings, error: settingsError } = await supabaseAdmin
      .from("hall_settings")
      .select("hourly_rate_usd, hourly_rate_slsh")
      .eq("id", true)
      .single();
    if (settingsError) {
      console.error("Failed to load hourly rate for timed booking extension:", settingsError);
      return res.status(500).json({ error: "The current hourly rate could not be loaded." });
    }
    const hourlyRate = current.currency === "USD" ? settings.hourly_rate_usd : settings.hourly_rate_slsh;
    if (hourlyRate === null || hourlyRate === undefined) {
      return res.status(409).json({ error: `Pricing for ${current.currency} is not configured.` });
    }
    const totalAmount = Number((Number(hourlyRate) * durationHours).toFixed(2));
    const startEpoch = getHargeisaBookingEndEpoch(current.booking_date, current.start_time, 0);
    const proposedEndEpoch = getHargeisaBookingEndEpoch(current.booking_date, current.start_time, durationHours);
    if (!Number.isFinite(startEpoch) || !Number.isFinite(proposedEndEpoch) || proposedEndEpoch <= startEpoch) {
      return res.status(400).json({ error: "The requested booking end time is invalid." });
    }
    const { data: competingBookings, error: competingError } = await supabaseAdmin
      .from("bookings")
      .select("id, booking_date, start_time, duration_hours, booking_type, session_status, status")
      .eq("table_id", current.table_id)
      .eq("booking_date", current.booking_date)
      .in("status", ["Pending", "Confirmed"]);
    if (competingError) {
      console.error("Failed to check timed booking overlap:", competingError);
      return res.status(500).json({ error: "The booking overlap check failed." });
    }
    const overlaps = (competingBookings || []).some((booking) => {
      if (booking.id === current.id) return false;
      const existingStart = getHargeisaBookingEndEpoch(booking.booking_date, booking.start_time, 0);
      const existingEnd = getHargeisaBookingEndEpoch(
        booking.booking_date,
        booking.start_time,
        booking.booking_type === "Open" ? 24 : Number(booking.duration_hours),
      );
      return Number.isFinite(existingStart) && Number.isFinite(existingEnd) &&
        startEpoch < existingEnd && existingStart < proposedEndEpoch;
    });
    if (overlaps) {
      return res.status(409).json({ error: "The 1-hour extension overlaps another booking or active session." });
    }
    const { data, error } = await supabaseAdmin.from("bookings").update({
      duration_hours: durationHours,
      total_amount: totalAmount,
    })
      .eq("id", id.data).eq("status", "Confirmed").eq("booking_type", "Fixed")
      .select("id, duration_hours, total_amount, currency").single();
    if (error) {
      console.error("Failed to extend timed booking:", error);
      if (error.code === "23P01") return res.status(409).json({ error: "The 1-hour extension overlaps another booking." });
      if (error.code === "22023" || error.code === "23514") return res.status(400).json({ error: "The 1-hour extension is outside the permitted booking window." });
      return res.status(500).json({ error: "The timed booking could not be extended." });
    }
    res.json({ session: data });
  } catch (error) {
    console.error("Unexpected timed/walk-in extension failure:", error);
    return res.status(500).json({ error: "The active session could not be extended." });
  }
});

router.post("/active-sessions/:sessionType/:id/transfer", async (req, res, next) => {
  const sessionType = z.enum(["Timed", "Open", "WalkIn"]).safeParse(req.params.sessionType);
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({ table_id: z.string().uuid() }).safeParse(req.body);
  if (!sessionType.success || !id.success || !body.success) {
    return res.status(400).json({ error: "A valid active session and destination table are required." });
  }
  try {
    const { data: destination, error: destinationError } = await supabaseAdmin
      .from("tables").select("id, name, status, walk_in_occupied").eq("id", body.data.table_id).single();
    if (destinationError?.code === "PGRST116") return res.status(404).json({ error: "The destination table was not found." });
    if (destinationError) throw destinationError;
    if (destination.status !== "Available" || destination.walk_in_occupied) {
      return res.status(409).json({ error: "The destination table is unavailable." });
    }

    if (sessionType.data === "WalkIn") {
      const { data: current, error: currentError } = await supabaseAdmin
        .from("pool_sessions").select("id, table_id").eq("id", id.data).eq("status", "Active").single();
      if (currentError?.code === "PGRST116") return res.status(409).json({ error: "This walk-in session is no longer active." });
      if (currentError) throw currentError;
      const { error: transferError } = await supabaseAdmin.from("pool_sessions").update({ table_id: body.data.table_id }).eq("id", id.data);
      if (transferError) throw transferError;
      await Promise.all([
        supabaseAdmin.from("tables").update({ walk_in_occupied: false }).eq("id", current.table_id),
        supabaseAdmin.from("tables").update({ walk_in_occupied: true }).eq("id", body.data.table_id),
      ]);
      return res.json({ transferred: true, table_id: body.data.table_id, table_name: destination.name });
    }

    const { data: current, error: currentError } = await supabaseAdmin
      .from("bookings").select("id, table_id, booking_type, status").eq("id", id.data)
      .eq("status", "Confirmed").eq("booking_type", sessionType.data === "Timed" ? "Fixed" : "Open").single();
    if (currentError?.code === "PGRST116") return res.status(409).json({ error: "This booking session is no longer active." });
    if (currentError) throw currentError;
    const { error: transferError } = await supabaseAdmin.from("bookings").update({ table_id: body.data.table_id }).eq("id", id.data);
    if (transferError) throw transferError;
    res.json({ transferred: true, table_id: body.data.table_id, table_name: destination.name });
  } catch (error) { next(error); }
});

router.get("/revenue", async (req, res, next) => {
  const query = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    scope: z.enum(["today", "lifetime"]).default("today"),
    groupBy: z.enum(["day"]).optional(),
  }).safeParse(req.query);
  if (!query.success) return res.status(400).json({ error: "Invalid revenue query." });
  if (query.data.scope === "today" && (!query.data.date || !isValidISODate(query.data.date))) {
    return res.status(400).json({ error: "A valid date is required for today's revenue." });
  }
  if (query.data.scope === "lifetime" && query.data.groupBy !== "day") {
    return res.status(400).json({ error: "Lifetime revenue requires groupBy=day." });
  }
  try {
    if (query.data.scope === "lifetime") {
      const hargeisaDate = (timestamp) => {
        if (!timestamp) return null;
        const date = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Africa/Mogadishu",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).formatToParts(new Date(timestamp)).reduce((values, part) => {
          if (part.type !== "literal") values[part.type] = part.value;
          return values;
        }, {});
        return `${date.year}-${date.month}-${date.day}`;
      };
      const [bookingResult, poolResult, completedResult] = await Promise.all([
        supabaseAdmin.from("bookings")
          .select("id, currency, payment_method, total_amount, deposit_amount, final_total, booking_type, status, created_at, session_ended_at")
          .eq("payment_method", "Cash")
          .in("status", ["Confirmed", "Completed"]),
        supabaseAdmin.from("pool_sessions")
            .select("id, currency, payment_method, total_amount, deposit_amount, started_at, ended_at, status")
          .eq("payment_method", "Cash")
          .in("status", ["Active", "Ended"]),
        supabaseAdmin.from("completed_bookings")
          .select("id, currency, payment_method, total_amount, completed_at")
          .eq("payment_method", "Cash"),
      ]);
      if (bookingResult.error && bookingResult.error.code !== "PGRST205") throw bookingResult.error;
      if (poolResult.error) throw poolResult.error;
      if (completedResult.error && completedResult.error.code !== "PGRST205") throw completedResult.error;

      const rows = new Map();
      const addRow = (timestamp, currency, amount, count = 1) => {
        const day = hargeisaDate(timestamp);
        if (!day || !["USD", "SLSH"].includes(currency)) return;
        const current = rows.get(day) || { date: day, usd: 0, slsh: 0, count: 0 };
        current[currency.toLowerCase()] += Number(amount || 0);
        current.count += count;
        rows.set(day, current);
      };
      for (const booking of bookingResult.data || []) {
        const amount = booking.booking_type === "Open"
          ? (booking.final_total ?? booking.deposit_amount)
          : booking.total_amount;
        addRow(booking.session_ended_at || booking.created_at, booking.currency, amount);
      }
      for (const session of poolResult.data || []) {
        addRow(session.ended_at || session.started_at, session.currency, session.total_amount ?? session.deposit_amount);
      }
      for (const booking of completedResult.data || []) {
        addRow(booking.completed_at, booking.currency, booking.total_amount);
      }
      const daily = [...rows.values()].sort((left, right) => right.date.localeCompare(left.date));
      const lifetime = daily.reduce((totals, row) => ({
        usd: totals.usd + row.usd,
        slsh: totals.slsh + row.slsh,
      }), { usd: 0, slsh: 0 });
      return res.json({ scope: "lifetime", groupBy: "day", daily, lifetime });
    }

    const date = query.data.date;
    const dayStart = `${date}T00:00:00Z`;
    const nextDay = new Date(`${date}T00:00:00Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const dayEnd = nextDay.toISOString();
    const [completedBookings, walkIns] = await Promise.all([
      supabaseAdmin.from("bookings")
        .select("currency, payment_method, total_amount, final_total, status, booking_type")
        .in("status", ["Completed", "Confirmed"])
        .or(`booking_date.eq.${date}`),
      supabaseAdmin.from("pool_sessions")
        .select("currency, payment_method, total_amount, deposit_amount, ended_at")
        .in("status", ["Active", "Ended"]),
    ]);
    if (completedBookings.error) throw completedBookings.error;
    if (walkIns.error) throw walkIns.error;
    const summary = {
      USD: { Zaad: 0, eDahab: 0, Cash: 0 },
      SLSH: { Zaad: 0, eDahab: 0, Cash: 0 },
    };
    for (const booking of completedBookings.data) {
      const amount = booking.booking_type === "Open" ? booking.final_total : booking.total_amount;
      if (amount === null || booking.status === "Confirmed" && booking.booking_type === "Fixed") continue;
      summary[booking.currency][booking.payment_method] += Number(amount);
    }
    for (const walkIn of walkIns.data) {
      const collectedAt = walkIn.ended_at ? new Date(walkIn.ended_at).getTime() : Date.now();
      if (collectedAt < new Date(dayStart).getTime() || collectedAt >= new Date(dayEnd).getTime()) continue;
      summary[walkIn.currency][walkIn.payment_method] += Number(walkIn.total_amount ?? walkIn.deposit_amount ?? 0);
    }
    res.json({ summary });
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
