import { supabaseAuth } from "../supabase.js";

export async function requireOwner(req, res, next) {
  const authorization = req.get("authorization");
  const token = authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return res.status(401).json({ error: "Sign in as the hall owner to continue." });
  try {
    const { data, error } = await supabaseAuth.auth.getUser(token);
    if (error || !data.user) return res.status(401).json({ error: "Your session is invalid or expired. Please sign in again." });
    if (data.user.app_metadata?.role !== "owner") return res.status(403).json({ error: "Owner access is required." });
    req.owner = data.user;
    next();
  } catch (error) {
    next(error);
  }
}
