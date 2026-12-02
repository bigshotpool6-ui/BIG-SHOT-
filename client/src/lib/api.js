const configuredApiUrl = import.meta.env.VITE_API_URL || "";
const pointsToLocalApi = import.meta.env.DEV &&
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(?:\/|$)/.test(configuredApiUrl);
const API_URL = pointsToLocalApi ? "" : configuredApiUrl;

export async function apiRequest(path, { token, ...options } = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options?.headers,
    },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Something went wrong. Please try again.");
  return result;
}
