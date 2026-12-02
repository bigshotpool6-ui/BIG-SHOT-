import { Router } from "express";
import { z } from "zod";
import { requireOwner } from "../middleware/owner.js";
import { supabaseAdmin } from "../supabase.js";
import { isValidISODate } from "../booking-time.js";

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

router.patch("/tables/:id", async (req, res, next) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const changes = z.object({
    hourly_rate: z.number().positive().max(10000).optional(),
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
    status: z.enum(["Pending", "Confirmed", "Cancelled"]).optional(),
  }).safeParse(req.query);
  if (!query.success || !isValidISODate(query.data.date)) {
    return res.status(400).json({ error: "A valid date filter is required." });
  }
  try {
    let request = supabaseAdmin.from("bookings")
      .select("id, table_id, customer_name, customer_phone, booking_date, start_time, duration_hours, total_amount, payment_method, status, tables(name)")
      .eq("booking_date", query.data.date)
      .order("start_time");
    if (query.data.status) request = request.eq("status", query.data.status);
    const { data, error } = await request;
    if (error) throw error;
    const bookings = data.map(({ tables, ...booking }) => ({ ...booking, table_name: tables?.name || "Unknown table" }));
    res.json({ bookings });
  } catch (error) { next(error); }
});

router.patch("/bookings/:id/status", async (req, res, next) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({ status: z.enum(["Confirmed", "Cancelled"]) }).safeParse(req.body);
  if (!id.success || !body.success) return res.status(400).json({ error: "Invalid booking status update." });
  try {
    const { data: current, error: fetchError } = await supabaseAdmin.from("bookings").select("id, status").eq("id", id.data).single();
    if (fetchError?.code === "PGRST116") return res.status(404).json({ error: "Booking not found." });
    if (fetchError) throw fetchError;
    if (current.status === "Cancelled") return res.status(409).json({ error: "A cancelled booking cannot be changed." });
    if (body.data.status === "Confirmed" && current.status !== "Pending") {
      return res.status(409).json({ error: "Only pending bookings can be confirmed." });
    }
    const { data, error } = await supabaseAdmin.from("bookings").update({ status: body.data.status }).eq("id", id.data)
      .select("id, status").single();
    if (error) throw error;
    res.json({ booking: data });
  } catch (error) { next(error); }
});

export default router;
