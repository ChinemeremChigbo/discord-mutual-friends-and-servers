export type Spot = { id: number; x: number; y: number; radius: number };
export type Name = Spot & {
  width: number;
  height: number;
  /** Selected or pointed at, so its name always shows. */
  main: boolean;
};
export type Placed = { id: number; x: number; y: number; side: number };

/**
 * Put each name below, above, right or left of its picture, without covering
 * another picture or name. The names that matter most come first. A name with
 * no free side is left out.
 * @param last The side each name used before, tried first so names don't jump about.
 */
export function placeNames(
  names: Name[],
  pictures: Spot[],
  last: Map<number, number>,
  limit = 60,
): Placed[] {
  const placed: Placed[] = [];
  const taken: [number, number, number, number][] = [];
  for (const name of names) {
    if (placed.length >= limit) break;
    const { id, x, y, width, height } = name,
      away = name.radius + 4;
    // Each is the middle of the text and its top, which is how it's drawn.
    const sides = [
      [x, y + away],
      [x, y - away - height],
      [x + away + width / 2, y - height / 2],
      [x - away - width / 2, y - height / 2],
    ];
    const free = ([cx, top]: number[]) => {
      const left = cx - width / 2,
        right = cx + width / 2,
        bottom = top + height;
      return (
        !taken.some(
          (b) => b[0] < right && b[2] > left && b[1] < bottom && b[3] > top,
        ) &&
        !pictures.some((p) => {
          if (p.id === id) return false;
          const dx = p.x - Math.max(left, Math.min(p.x, right)),
            dy = p.y - Math.max(top, Math.min(p.y, bottom));
          return Math.hypot(dx, dy) < p.radius;
        })
      );
    };
    const before = last.get(id);
    const order = [0, 1, 2, 3];
    if (before) order.sort((a, b) => +(b === before) - +(a === before));
    let side = order.find((i) => free(sides[i]));
    if (side === undefined) {
      if (!name.main) continue;
      side = 0;
    }
    const [cx, top] = sides[side];
    taken.push([cx - width / 2 - 2, top, cx + width / 2 + 2, top + height]);
    placed.push({ id, x: cx, y: top, side });
  }
  return placed;
}
