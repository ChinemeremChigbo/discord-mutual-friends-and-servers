import type { Loading, Server } from "./storage";
import { quantity } from "./ui";

// The scanner's pace, as in pace.py: seconds between members, and a long pause after every batch.
const DELAY = 3;
export const BATCH = 100;
export const PAUSE = 300;
/** A profile request takes about this long on top of the delay, until the scan has measured it. */
const REQUEST = 0.2;
/** Warn about scans longer than this many seconds. */
export const LONG = 3600;

export function duration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.round(minutes / 60);
  // Minutes don't matter in a scan that takes many hours.
  const units: [number, string][] =
    minutes < 180
      ? [
          [Math.floor(minutes / 60), "hour"],
          [minutes % 60, "minute"],
        ]
      : [
          [Math.floor(hours / 24), "day"],
          [hours % 24, "hour"],
        ];
  return units
    .filter(([n]) => n)
    .map(([n, unit]) => quantity(n, unit))
    .join(" ");
}

/** Discord's counts are approximate, so don't show more precision than they have. */
export function approximate(members: number) {
  if (members < 1000) return members.toLocaleString();
  const step = 10 ** (Math.floor(Math.log10(members)) - 1);
  return "~" + (Math.round(members / step) * step).toLocaleString();
}
export const people = (members: number) =>
  approximate(members) + (members === 1 ? " member" : " members");

/**
 * How many members a scan should read, and about how long that takes. It can take longer if
 * Discord slows it down, or less if servers share members. Unknown sizes aren't counted.
 */
export function estimate(
  servers: Server[],
  limit?: number,
  each = DELAY + REQUEST,
) {
  let members = 0,
    unknown = 0;
  for (const server of servers) {
    if (server.members === null && !limit) unknown++;
    members += Math.min(server.members ?? limit ?? 0, limit ?? Infinity);
  }
  // The scanner pauses only if more members remain.
  const pauses = Math.floor(Math.max(0, members - 1) / BATCH);
  const seconds = members * each + pauses * PAUSE;
  return { members, seconds, unknown };
}

/** Getting a member list usually takes a few seconds. */
const LISTING = 10;
/** Discord has gone quiet if nobody new arrived in the list for this long. */
const QUIET = 10;
const waiting = (status: Loading) => (status.quiet ?? 0) >= QUIET;

/** Seconds left in a scan of these servers, in order. Null if there's nothing to go by yet. */
export function timeLeft(status: Loading, servers: Server[], limit?: number) {
  const each = status.rate ?? DELAY + REQUEST;
  const [current, ...rest] = servers.slice(status.done ?? 0);
  const later = rest.map((s) => ({ ...s, members: s.members ?? BATCH }));
  const listing = status.of === undefined;
  const here = estimate(listing && current ? [current] : [], limit, each);
  if (listing && (here.unknown || waiting(status))) return null;

  const asked = status.asked ?? 0;
  const remaining =
    (listing ? here.members : status.of! - (status.members ?? 0)) +
    estimate(later, limit, each).members;
  // Pauses come after every 100 requests, whichever servers they were in.
  const due = listing && asked > 0 && asked % BATCH === 0 ? 1 : 0;
  const pauses =
    Math.floor((asked + Math.max(1, remaining) - 1) / BATCH) -
    Math.floor(asked / BATCH) +
    due;
  const seconds =
    remaining * each +
    pauses * PAUSE +
    (later.length + (listing ? 1 : 0)) * LISTING;
  const stop = status.wait ?? status.pause,
    age = status.age ?? 0;
  if (stop) return seconds + Math.max(0, stop - age);
  return Math.max(0, seconds - (listing ? 0 : Math.min(age, each)));
}

/** How full the bar is. It follows time, so it keeps moving in pauses, and never goes back. */
export function fill(previous: number, elapsed: number, left: number | null) {
  return left === null
    ? previous
    : Math.max(previous, elapsed / (elapsed + left || 1));
}

export function leftLabel(left: number | null) {
  if (left === null) return "Estimating time left…";
  return left < 60 ? "Less than a minute left" : `About ${duration(left)} left`;
}

/** What the scan is doing right now. */
export function activity(status: Loading) {
  const { of, members = 0, found, retry, again, total = 1, done = 0 } = status;
  const stop = status.wait ?? status.pause;
  const server = total > 1 ? ` · server ${done + 1} of ${total}` : "";
  if (stop) {
    const left = Math.max(0, Math.ceil(stop - (status.age ?? 0)));
    const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    return `${status.wait ? "Discord asked us to slow down." : "Short break to stay within Discord’s limits."} Resuming in ${clock}`;
  }
  if (again && of) return `Trying ${quantity(of, "member")} again`;
  if (of !== undefined)
    return `${members.toLocaleString()} of ${quantity(of, "member")}${server}`;
  if (retry) return `Trying another way to get the member list…${server}`;
  if (waiting(status))
    return `Waiting for Discord to send the member list…${server}`;
  return `Finding members…${found ? ` ${found.toLocaleString()} so far` : ""}${server}`;
}
