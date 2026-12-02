import { Link } from "react-router-dom";
import { CircleDot } from "lucide-react";

export default function TopBar({ admin = false }) {
  return (
    <header className="flex items-center justify-between border-b border-white/10 px-5 py-5 sm:px-10">
      <Link to="/" className="flex items-center gap-3" aria-label="BIG-SHOT home">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-lime text-ink">
          <CircleDot size={23} strokeWidth={2.5} />
        </span>
        <span className="font-display text-2xl font-bold tracking-wide text-white">
          BIG<span className="text-lime">-</span>SHOT
          <span className="ml-2 hidden text-[10px] font-medium tracking-[.24em] text-muted sm:inline">POOL HALL</span>
        </span>
      </Link>
      <Link to={admin ? "/" : "/admin"} className="text-sm font-semibold text-muted transition hover:text-lime">
        {admin ? "← Back to bookings" : "Owner login"}
      </Link>
    </header>
  );
}
