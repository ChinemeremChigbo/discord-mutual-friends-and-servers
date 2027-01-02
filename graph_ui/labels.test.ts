import { describe, expect, it } from "vitest";
import { placeNames, type Name, type Spot } from "./labels";

const name = (id: number, x: number, y: number, more = {}): Name => ({
  id,
  x,
  y,
  radius: 20,
  width: 60,
  height: 16,
  main: false,
  ...more,
});
const overlap = (n: Name, at: { x: number; y: number }, p: Spot) => {
  const dx =
      p.x - Math.max(at.x - n.width / 2, Math.min(p.x, at.x + n.width / 2)),
    dy = p.y - Math.max(at.y, Math.min(p.y, at.y + n.height));
  return Math.hypot(dx, dy) < p.radius;
};

describe("names in the graph", () => {
  it("go below, then on the first free side", () => {
    const a = name(1, 200, 200);
    const sides = (pictures: Spot[]) =>
      placeNames([a], [a, ...pictures], new Map())[0]?.side;
    const below = { id: 2, x: 200, y: 235, radius: 20 },
      above = { id: 3, x: 200, y: 165, radius: 20 },
      right = { id: 4, x: 250, y: 200, radius: 20 },
      left = { id: 5, x: 150, y: 200, radius: 20 };
    expect(sides([])).toBe(0);
    expect(sides([below])).toBe(1);
    expect(sides([below, above])).toBe(2);
    expect(sides([below, above, right])).toBe(3);
    expect(sides([below, above, right, left])).toBeUndefined();
  });
  it("always show for the person selected", () => {
    const crowd = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
      id: 10 + i,
      x: 200 + 40 * Math.cos(i),
      y: 200 + 40 * Math.sin(i),
      radius: 30,
    }));
    expect(placeNames([name(1, 200, 200)], crowd, new Map())).toHaveLength(0);
    expect(
      placeNames([name(1, 200, 200, { main: true })], crowd, new Map()),
    ).toHaveLength(1);
  });
  it("stay on the same side while it's free", () => {
    const a = name(1, 200, 200);
    expect(placeNames([a], [a], new Map([[1, 2]]))[0].side).toBe(2);
  });
  it("never cover a picture or each other in a crowd", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 40; round++) {
      const all = Array.from({ length: 50 }, (_, i) =>
        name(i, random() * 1000, random() * 700, {
          radius: 12 + random() * 30,
          width: 30 + random() * 90,
        }),
      );
      const placed = placeNames(all, all, new Map());
      expect(placed.length).toBeGreaterThan(5);
      for (const p of placed) {
        for (const other of all)
          if (other.id !== p.id)
            expect(overlap(all[p.id], p, other)).toBe(false);
        for (const q of placed)
          if (q.id > p.id)
            expect(
              Math.abs(p.x - q.x) < (all[p.id].width + all[q.id].width) / 2 &&
                Math.abs(p.y - q.y) < 16,
            ).toBe(false);
      }
    }
  });
});
