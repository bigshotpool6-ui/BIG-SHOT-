export function buildBookingConfirmation(input) {
  return {
    reference: input.id || input.booking_id || null,
    tableName: input.table_name || input.tableName || null,
    bookingDate: input.booking_date || input.bookingDate || null,
    startTime: input.start_time || input.startTime || null,
    bookingType: input.booking_type || input.bookingType || "Fixed",
    durationHours: input.duration_hours || input.durationHours || 1,
    paymentMethod: input.payment_method || input.paymentMethod || null,
    status: "Pending",
  };
}
