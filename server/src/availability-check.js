export class AvailabilityCheckError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = "AvailabilityCheckError";
    this.cause = cause;
  }
}

export function requireAvailabilityRows(result, context, logger = console) {
  if (result?.error) {
    const error = result.error;
    logger.error(`Supabase availability check failed: ${context}`, {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    throw new AvailabilityCheckError("Booking availability could not be verified. Please try again.", error);
  }
  if (!Array.isArray(result?.data)) {
    logger.error(`Supabase availability check returned invalid data: ${context}`, {
      dataType: result?.data === null ? "null" : typeof result?.data,
    });
    throw new AvailabilityCheckError("Booking availability could not be verified. Please try again.");
  }
  return result.data;
}

export function requireAvailabilityRecord(result, context, logger = console) {
  if (result?.error) {
    const error = result.error;
    logger.error(`Supabase availability check failed: ${context}`, {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    throw new AvailabilityCheckError("Booking availability could not be verified. Please try again.", error);
  }
  if (!result?.data || typeof result.data !== "object" || Array.isArray(result.data)) {
    logger.error(`Supabase availability check returned invalid data: ${context}`, {
      dataType: result?.data === null ? "null" : typeof result?.data,
    });
    throw new AvailabilityCheckError("Booking availability could not be verified. Please try again.");
  }
  return result.data;
}

export function isAvailabilityCheckError(error) {
  return error instanceof AvailabilityCheckError;
}
