export type Spot = { id: number; x: number; y: number; radius: number };
export type Name = Spot & {
  width: number;
  height: number;
  /** Selected or pointed at, so its name always shows. */
  main: boolean;
};
export type Placed = { id: number; x: number; y: number; side: number };

/**
 * How far a name that's showing may slip over something before it goes, and the
 * room it needs to come back while the graph moves. The difference stops flicker.
 */
const SLACK = 5,
  ROOM = 4;

/** The middle and top of a name that's below, above, right or left of its picture. */
export function beside(name: Name, side: number): [number, number] {
  const { x, y, width, height } = name,
    away = name.radius + 4;
  if (side === 1) return [x, y - away - height];
  if (side === 2) return [x + away + width / 2, y - height / 2];
  if (side === 3) return [x - away - width / 2, y - height / 2];
  return [x, y + away];
}

/**
 * Choose which names to show, and where, without covering another picture or
 * name. The names that matter most come first. A name that's showing keeps its
 * side for as long as it shows, so names don't jump about as the graph turns.
 * @param showing The side of each name that's showing now.
 * @param resting Nothing is moving, so names with no room below may go elsewhere.
 */
export function placeNames(
  names: Name[],
  pictures: Spot[],
  showing: Map<number, number>,
  resting: boolean,
  limit = 60,
): Placed[] {
  const placed: Placed[] = [];
  const taken: [number, number, number, number][] = [];
  const order = (name: Name) => (name.main ? 0 : showing.has(name.id) ? 1 : 2);
  for (const name of [...names].sort((a, b) => order(a) - order(b))) {
    if (placed.length >= limit) break;
    const { id, width, height } = name,
      current = showing.get(id),
      slack = current !== undefined ? SLACK : resting ? 0 : -ROOM;
    const free = (side: number) => {
      const [x, y] = beside(name, side);
      const left = x - width / 2 + slack,
        right = x + width / 2 - slack,
        top = y + slack,
        bottom = y + height - slack;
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
    const choices =
      current !== undefined ? [current] : resting ? [0, 1, 2, 3] : [0];
    let side = choices.find(free);
    if (side === undefined) {
      if (!name.main) continue;
      side = choices[0];
    }
    const [x, y] = beside(name, side);
    taken.push([x - width / 2 - 2, y, x + width / 2 + 2, y + height]);
    placed.push({ id, x, y, side });
  }
  return placed;
}
