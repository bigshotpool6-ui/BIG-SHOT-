import { createRequire } from "node:module";
import { config } from "./config.js";
import { supabaseAdmin } from "./supabase.js";
import { getHargeisaBookingEndEpoch, getHargeisaDateTime } from "../../shared/time.js";

const webpush = createRequire(import.meta.url)("web-push");

let dispatchInProgress = false;

export function startTimeUpPushScheduler() {
  if (!config.vapidPublicKey || !config.vapidPrivateKey || !config.vapidSubject) {
    console.warn("Background booking alerts are disabled until VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT are configured.");
    return;
  }

  webpush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);

  async function dispatchTimeUpNotifications() {
    if (dispatchInProgress) return;
    dispatchInProgress = true;
    try {
      const now = Date.now();
      const { date } = getHargeisaDateTime(now);
      const { data: bookings, error: bookingsError } = await supabaseAdmin.from("bookings")
        .select("id, booking_date, start_time, duration_hours, status, booking_type, tables(name)")
        .eq("booking_type", "Fixed")
        .eq("status", "Confirmed")
        .lte("booking_date", date);
      if (bookingsError) throw bookingsError;
      const overdue = bookings
        .map(({ tables, ...booking }) => ({
          ...booking,
          table_name: tables?.name || "Unknown table",
          end_epoch: getHargeisaBookingEndEpoch(booking.booking_date, booking.start_time, booking.duration_hours),
        }))
        .filter((booking) => Number.isFinite(booking.end_epoch) && booking.end_epoch <= now);
      if (!overdue.length) return;

      const { data: subscriptions, error: subscriptionsError } = await supabaseAdmin
        .from("admin_push_subscriptions")
        .select("id, subscription");
      if (subscriptionsError) throw subscriptionsError;
      if (!subscriptions.length) return;

      const { data: delivered, error: deliveriesError } = await supabaseAdmin
        .from("booking_time_up_push_deliveries")
        .select("booking_id, subscription_id")
        .in("booking_id", overdue.map((booking) => booking.id));
      if (deliveriesError) throw deliveriesError;
      const deliveredKeys = new Set(delivered.map(({ booking_id, subscription_id }) => `${booking_id}:${subscription_id}`));

      for (const booking of overdue) {
        for (const subscription of subscriptions) {
          if (deliveredKeys.has(`${booking.id}:${subscription.id}`)) continue;
          try {
            await webpush.sendNotification(subscription.subscription, JSON.stringify({
              title: `${booking.table_name} time is up`,
              body: `${booking.table_name}'s booking has ended. Please check the owner dashboard.`,
              tag: `time-up-${booking.id}`,
              url: "/admin",
            }));
          } catch (error) {
            if (error.statusCode === 404 || error.statusCode === 410) {
              const { error: deleteError } = await supabaseAdmin
                .from("admin_push_subscriptions").delete().eq("id", subscription.id);
              if (deleteError) console.error("Could not remove expired push subscription:", deleteError);
            } else {
              console.error("Could not send booking time-up push notification:", error);
            }
            continue;
          }

          const { error: deliveryError } = await supabaseAdmin.from("booking_time_up_push_deliveries")
            .upsert({ booking_id: booking.id, subscription_id: subscription.id }, {
              onConflict: "booking_id,subscription_id",
              ignoreDuplicates: true,
            });
          if (deliveryError) throw deliveryError;
          deliveredKeys.add(`${booking.id}:${subscription.id}`);
        }
      }
    } catch (error) {
      console.error("Background booking alert check failed:", error);
    } finally {
      dispatchInProgress = false;
    }
  }

  void dispatchTimeUpNotifications();
  return setInterval(() => void dispatchTimeUpNotifications(), 30_000);
}
