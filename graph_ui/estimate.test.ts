import { describe, expect, it } from "vitest";
import {
  activity,
  approximate,
  duration,
  estimate,
  fill,
  leftLabel,
  timeLeft,
} from "./estimate";
import type { Loading } from "./storage";

const server = (members: number | null) => ({ id: "1", name: "A", members });
const minutes = (sizes: (number | null)[], limit?: number, sleep = 3) =>
  estimate(sizes.map(server), sleep, limit).seconds / 60;

describe("scan estimate", () => {
  it("adds the delays and the pause after every 100 members", () => {
    expect(minutes([84])).toBeCloseTo(4.2);
    // The scanner pauses only if more members remain.
    expect(minutes([100])).toBe(5);
    expect(minutes([101])).toBeCloseTo(10.05);
    expect(minutes([1000])).toBe(95);
    // It counts them across servers.
    expect(minutes([100, 100])).toBe(15);
    expect(minutes([1000], undefined, 6)).toBe(145);
  });
  it("applies the limit to each server", () => {
    expect(estimate([84, 12000].map(server), 3, 100)).toEqual({
      members: 184,
      seconds: 852,
      unknown: 0,
    });
  });
  it("counts servers of unknown size only when a limit bounds them", () => {
    expect(estimate([84, null].map(server), 3)).toMatchObject({
      members: 84,
      unknown: 1,
    });
    expect(estimate([84, null].map(server), 3, 100)).toMatchObject({
      members: 184,
      unknown: 0,
    });
  });
  it("reads naturally at every size", () => {
    expect([5, 60, 3600, 5700, 71952, 90000, 294852].map(duration)).toEqual([
      "1 minute",
      "1 minute",
      "1 hour",
      "1 hour 35 minutes",
      "20 hours",
      "1 day 1 hour",
      "3 days 10 hours",
    ]);
    expect([0, 999, 1049, 12034, 995000].map(approximate)).toEqual([
      "0",
      "999",
      "~1,000",
      "~12,000",
      "~1,000,000",
    ]);
  });
});

const at = (status: Partial<Loading>): Loading => ({
  state: "running",
  server: "A",
  done: 0,
  total: 1,
  ...status,
});

describe("scan progress", () => {
  it("moves all the way through a scan, pauses included, and never goes back", () => {
    // A server that Discord says has 900 members but lists only 250, then a smaller one.
    const sizes = [900, 60],
      listed = [250, 60],
      servers = sizes.map(server);
    let elapsed = 0,
      bar = 0;
    const bars: number[] = [],
      errors: number[] = [];
    const events: [number, Partial<Loading>][] = [];
    let asked = 0;
    listed.forEach((of, done) => {
      // The scanner has no measured speed until it has read someone.
      const known = (members: number) => (done || members ? 3.4 : undefined);
      events.push([4, { done, asked, rate: known(0) }]);
      for (let members = 0; members < of; members++) {
        if (asked && asked % 100 === 0)
          events.push([
            300,
            { done, members, of, asked, pause: 300, rate: 3.4 },
          ]);
        events.push([3.4, { done, members, of, asked, rate: known(members) }]);
        asked++;
      }
    });
    const total = events.reduce((sum, [seconds]) => sum + seconds, 0);
    for (const [seconds, status] of events)
      for (let age = 0; age < seconds; age += 1) {
        const left = timeLeft(at({ total: 2, ...status, age }), servers, 3);
        bar = fill(bar, elapsed + age, left);
        bars.push(bar);
        if (status.of) errors.push(Math.abs(left! - (total - elapsed - age)));
        if (age + 1 >= seconds) elapsed += seconds;
      }
    expect(bars).toEqual([...bars].sort((a, b) => a - b));
    expect(bars.at(-1)).toBeGreaterThan(0.99);
    // It's within a minute once the real member count is known.
    expect(Math.max(...errors)).toBeLessThan(60);
    // Even a pause doesn't hold it still.
    const longest = bars.reduce(
      ([run, max], b, i) => {
        run = i && b === bars[i - 1] ? run + 1 : 0;
        return [run, Math.max(max, run)];
      },
      [0, 0],
    )[1];
    expect(longest).toBeLessThan(5);
  });
  it("uses the limit, and waits for a size before guessing", () => {
    const left = (sizes: (number | null)[], limit?: number) =>
      timeLeft(at({}), sizes.map(server), 3, limit);
    expect(left([12000], 100)).toBeLessThan(400);
    expect(left([12000])).toBeGreaterThan(70000);
    expect(left([null])).toBeNull();
    expect(left([null], 100)).toBeLessThan(400);
    expect(left([50, null])).toBeGreaterThan(left([50])!);
    expect(leftLabel(null)).toBe("Estimating time left…");
    expect(leftLabel(20)).toBe("Less than a minute left");
    expect(leftLabel(2880)).toBe("About 48 minutes left");
  });
  it("doesn't look busy while Discord is silent", () => {
    const quiet = at({ found: 40, quiet: 25 });
    expect(timeLeft(quiet, [server(900)], 3)).toBeNull();
    expect(fill(0.02, 500, null)).toBe(0.02);
    expect(activity(quiet)).toBe(
      "Waiting for Discord to send the member list…",
    );
    expect(activity({ ...quiet, retry: true })).toContain("another way");
  });
  it("says what it is doing", () => {
    expect(activity(at({}))).toBe("Finding members…");
    expect(activity(at({ found: 2400, quiet: 1 }))).toBe(
      "Finding members… 2,400 so far",
    );
    expect(activity(at({ members: 312, of: 920, done: 1, total: 3 }))).toBe(
      "312 of 920 members · server 2 of 3",
    );
    expect(
      activity(at({ members: 100, of: 920, pause: 300, age: 99.5 })),
    ).toContain("Resuming in 3:21");
    const wait = at({ members: 7, of: 920, wait: 130, age: 0 });
    expect(activity(wait)).toBe(
      "Discord asked us to slow down. Resuming in 2:10",
    );
    expect(timeLeft(wait, [server(920)], 3)).toBeCloseTo(
      timeLeft({ ...wait, wait: undefined }, [server(920)], 3)! + 130,
    );
    expect(activity(at({ members: 1, of: 3, again: true }))).toBe(
      "Trying 3 members again",
    );
  });
});
