import {
  useEffect,
  useRef,
  useState,
  useMemo,
  type PointerEvent as ReactPointer,
  type KeyboardEvent,
} from "react";
import type { Network, Entity, Point, Positions } from "./model";
import { glyph, tone, type View, type CameraState } from "./ui";

const preset = [
  [162, 160],
  [450, 248],
  [168, 486],
  [731, 160],
  [731, 486],
  [450, 545],
];
function serverPlace(i: number, n: number): Point {
  if (n === 1) return { x: 450, y: 320 };
  if (n === 6) return { x: preset[i][0], y: preset[i][1] };
  const theta = (2 * Math.PI * i) / n - (n === 2 ? 0 : Math.PI / 2);
  const radius = n <= 9 ? 1 : i % 2 ? 0.63 : 1;
  return {
    x: 450 + Math.cos(theta) * 315 * radius,
    y: 333 + Math.sin(theta) * 230 * radius,
  };
}
const short = (s: string, n = 20) =>
  s.length > n ? s.slice(0, n - 1) + "…" : s;
type Spot = Point & { item: Entity; central?: boolean };
type Link = { a: Spot; b: Spot; count?: number; friend?: boolean };
function scene(
  net: Network,
  v: Pick<View, "id" | "other" | "mode" | "friendsOnly">,
  pins: Positions,
) {
  const spots: Spot[] = [],
    links: Link[] = [];
  const add = (item: Entity, p: Point, central = false) => {
    const pos = { item, central, ...p };
    spots.push(pos);
    return pos;
  };
  if (v.mode === "focus" && v.id) {
    const item = net.get(v.id);
    const center = add(item, { x: 450, y: 327 }, true);
    const ids = [...item.people];
    const sides =
      item.kind === "person"
        ? [[...item.servers], ids]
        : [ids.slice(0, 5), ids.slice(5)];
    sides.forEach((side, i) => {
      const shown = side.slice(0, 5);
      shown.forEach((id, j) => {
        const y =
          shown.length === 1 ? 320 : 92 + (472 * j) / (shown.length - 1);
        links.push({
          a: center,
          b: add(net.get(id), { x: i ? 732 : 168, y }),
          friend: item.kind === "person" && i === 1,
        });
      });
    });
    return {
      spots,
      links,
      extra: item.servers.size + item.people.size - spots.length + 1,
    };
  }
  if (v.mode === "path" && v.id && v.other) {
    const path = net.path(net.get(v.id), net.get(v.other), v.friendsOnly);
    const ids = path ?? [v.id, v.other];
    const n = ids.length,
      cols = Math.min(4, n),
      rows = Math.ceil(n / cols);
    ids.slice(0, 16).forEach((id, i) => {
      const col = i % cols,
        row = Math.floor(i / cols);
      const x =
        cols === 1
          ? 450
          : 120 + ((row % 2 ? cols - 1 - col : col) * 660) / (cols - 1);
      const y = rows === 1 ? 326 : 110 + (row * 450) / (Math.min(4, rows) - 1);
      const b = add(net.get(id), { x, y });
      if (i && path) {
        const a = spots[i - 1];
        links.push({
          a,
          b,
          friend: a.item.kind === "person" && b.item.kind === "person",
        });
      }
    });
    return { spots, links, extra: Math.max(0, n - 16) };
  }
  const shown = net.servers.slice(0, 16);
  for (const id of [v.id, v.other]) {
    if (!id) continue;
    const item = net.get(id);
    if (item.kind === "server" && !shown.includes(item))
      shown.splice(id === v.id ? 0 : 1, 1, item);
  }
  const byId = new Map(
    shown.map((item, i) => [
      item.id,
      add(item, pins[item.id] ?? serverPlace(i, shown.length)),
    ]),
  );
  for (const { a, b, shared } of net.overlaps) {
    const first = byId.get(a.id),
      second = byId.get(b.id);
    if (first && second)
      links.push({ a: first, b: second, count: shared.length });
  }
  return { spots, links, extra: net.servers.length - shown.length };
}

type Props = {
  net: Network;
  v: View;
  dark: boolean;
  sample: boolean;
  pins: Positions;
  showPeople: boolean;
  camera: (next: CameraState) => void;
  pin: (id: string, p: Point) => void;
  open: (id: string, focus?: boolean) => void;
  pair: (a: string, b: string) => void;
};
export default function MapView({
  net,
  v,
  pins,
  sample,
  dark,
  camera,
  pin,
  open,
  pair,
  showPeople,
}: Props) {
  const ref = useRef<SVGSVGElement>(null);
  const [over, hover] = useState<string>();
  const drag = useRef<{
    start: Point;
    target?: Spot;
    cam: CameraState;
    moved: boolean;
  } | null>(null);
  const { id, other, mode, friendsOnly } = v;
  const { spots, links, extra } = useMemo(
    () => scene(net, { id, other, mode, friendsOnly }, pins),
    [net, id, other, mode, friendsOnly, pins],
  );
  useEffect(() => hover(undefined), [id, other]);
  const cam = v.camera;
  const bg = dark ? "#20222f" : "#ffffff",
    ink = dark ? "#f2f2fb" : "#262941";
  const onMap = v.mode === "map";
  function local(clientX: number, clientY: number) {
    const el = ref.current!;
    const point = new DOMPoint(clientX, clientY).matrixTransform(
      el.getScreenCTM()!.inverse(),
    );
    return { x: point.x - 450, y: point.y - 340 };
  }
  useEffect(() => {
    const el = ref.current!;
    function wheel(e: WheelEvent) {
      e.preventDefault();
      const { x, y } = local(e.clientX, e.clientY);
      const zoom = Math.max(
        0.35,
        Math.min(
          4.5,
          cam.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)),
        ),
      );
      camera({
        zoom,
        x: x - ((x - cam.x) * zoom) / cam.zoom,
        y: y - ((y - cam.y) * zoom) / cam.zoom,
      });
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [cam, camera]);
  function begin(e: ReactPointer<SVGSVGElement>) {
    if (e.button !== 0) return;
    const id = (e.target as Element)
      .closest("[data-node]")
      ?.getAttribute("data-node");
    const target = onMap ? spots.find((s) => s.item.id === id) : undefined;
    drag.current = {
      start: local(e.clientX, e.clientY),
      target,
      cam,
      moved: false,
    };
  }
  function move(e: ReactPointer<SVGSVGElement>) {
    const d = drag.current;
    if (!d || !(e.buttons & 1)) return;
    const now = local(e.clientX, e.clientY);
    const dx = now.x - d.start.x,
      dy = now.y - d.start.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    d.moved = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (d.target)
      pin(d.target.item.id, {
        x: d.target.x + dx / d.cam.zoom,
        y: d.target.y + dy / d.cam.zoom,
      });
    else camera({ ...d.cam, x: d.cam.x + dx, y: d.cam.y + dy });
  }
  const key = (fn: () => void) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fn();
    }
  };
  const active = (id: string) => v.id === id || v.other === id;
  const high = (l: Link) =>
    over
      ? l.a.item.id === over || l.b.item.id === over
      : v.other
        ? active(l.a.item.id) && active(l.b.item.id)
        : active(l.a.item.id) || active(l.b.item.id);
  const focusSet = over
    ? new Set([
        over,
        ...links.filter(high).flatMap((l) => [l.a.item.id, l.b.item.id]),
      ])
    : null;
  const dense = onMap && spots.length > 9;
  const shownLinks = links.filter((l, i) => !dense || high(l) || i < 18);
  return (
    <>
      <svg
        ref={ref}
        className="network"
        viewBox="0 0 900 680"
        aria-label="Interactive network"
        onPointerDown={begin}
        onPointerMove={move}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onClickCapture={(e) => {
          if (drag.current?.moved) {
            e.stopPropagation();
            drag.current = null;
          }
        }}
      >
        <defs>
          <filter id="shadow" x="-50%" y="-50%" width="200%" height="210%">
            <feDropShadow
              dx="0"
              dy="3"
              stdDeviation="5"
              floodColor="#172044"
              floodOpacity=".13"
            />
          </filter>
        </defs>
        <g
          transform={
            "translate(" +
            (450 + cam.x) +
            " " +
            (340 + cam.y) +
            ") scale(" +
            cam.zoom +
            ") translate(-450 -340)"
          }
        >
          {onMap &&
            showPeople &&
            !dense &&
            spots.map((s) => {
              const color = tone(s.item);
              const people = [...s.item.people]
                .filter((id) => id !== net.viewer)
                .slice(0, 24);
              return (
                <g
                  key={s.item.id}
                  opacity={focusSet && !focusSet.has(s.item.id) ? 0.25 : 1}
                >
                  <circle
                    cx={s.x}
                    cy={s.y}
                    r={110}
                    fill={color}
                    opacity=".05"
                  />
                  <circle
                    cx={s.x}
                    cy={s.y}
                    r={88}
                    stroke={color}
                    strokeOpacity=".24"
                    strokeDasharray="2 6"
                    fill="none"
                  />
                  {people.map((id, i) => {
                    const angle = (2 * Math.PI * i) / people.length + 0.2;
                    const r = 85 + ((i * 37 + s.item.index * 19) % 25);
                    const x = s.x + r * Math.cos(angle),
                      y = s.y + r * Math.sin(angle);
                    const p = net.get(id);
                    return (
                      <g
                        key={id}
                        className="satellite"
                        onClick={() => open(id, true)}
                      >
                        <title>{p.name + " · " + s.item.name}</title>
                        <line
                          x1={s.x}
                          y1={s.y}
                          x2={x}
                          y2={y}
                          stroke={color}
                          strokeOpacity=".2"
                          pointerEvents="none"
                        />
                        <circle
                          cx={x}
                          cy={y}
                          r={5 + (i % 3)}
                          fill={color}
                          fillOpacity={0.48 + (i % 3) * 0.15}
                          stroke={bg}
                          strokeWidth="1.6"
                        />
                        {cam.zoom > 1.6 && (
                          <text
                            x={x}
                            y={y - 9}
                            fill={ink}
                            fontSize="9"
                            textAnchor="middle"
                            stroke={bg}
                            strokeWidth="2"
                            paintOrder="stroke"
                          >
                            {short(p.name, 12)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })}
          {shownLinks.map((l) => {
            const { a, b, count, friend } = l,
              on = high(l);
            const action = () => pair(a.item.id, b.item.id);
            const lineColor = on
              ? "#8766eb"
              : friend
                ? "#b986dc"
                : dark
                  ? "#646982"
                  : "#b8c1d6";
            const weight = count
              ? Math.min(9, 2 + Math.sqrt(count) * 1.5)
              : 2.6;
            return (
              <g
                key={JSON.stringify([a.item.id, b.item.id])}
                className="connection"
                role="button"
                tabIndex={0}
                aria-label={
                  a.item.name +
                  " and " +
                  b.item.name +
                  (count
                    ? ", " + count + " shared members"
                    : friend
                      ? ", friends"
                      : ", membership")
                }
                onClick={action}
                onKeyDown={key(action)}
                opacity={over && !on ? 0.32 : 1}
              >
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={lineColor}
                  strokeWidth={weight}
                  strokeDasharray={friend ? "7 6" : undefined}
                />
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke="transparent"
                  strokeWidth="18"
                />
                {count && (
                  <g
                    transform={
                      "translate(" +
                      (a.x + b.x) / 2 +
                      " " +
                      (a.y + b.y) / 2 +
                      ")"
                    }
                  >
                    <rect
                      x="-19"
                      y="-15"
                      width="38"
                      height="30"
                      rx="15"
                      fill={on ? "#7555df" : bg}
                      stroke={on ? "#7555df" : lineColor}
                      strokeWidth="1.4"
                    />
                    <text
                      fontSize={count >= 1000 ? 10 : 14}
                      fontWeight="650"
                      fill={on ? "#fff" : ink}
                      textAnchor="middle"
                      y="5"
                    >
                      {count > 9999 ? "9k+" : count}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
          {spots.map(({ x, y, item, central }) => {
            const Icon = glyph(item, sample),
              color = tone(item);
            const r = dense ? 23 : central ? 40 : 35;
            const size = item.kind === "person" ? r : r * 0.62;
            const selected = active(item.id) || item.id === over || central;
            const name = short(item.name, dense ? 12 : 20);
            const labelWidth = Math.max(
              58,
              Math.min(210, name.length * 9 + 24),
            );
            const go = () =>
              open(item.id, !onMap || (item.id === v.id && !v.other));
            return (
              <g
                key={item.id}
                transform={"translate(" + x + " " + y + ")"}
                data-node={item.id}
                role="button"
                tabIndex={0}
                aria-label={item.name}
                className="graph-node"
                opacity={focusSet && !focusSet.has(item.id) ? 0.35 : 1}
                onPointerEnter={() => hover(item.id)}
                onPointerLeave={() => hover(undefined)}
                onClick={go}
                onKeyDown={key(go)}
                onDoubleClick={() => open(item.id, true)}
              >
                <title>{item.name}</title>
                {selected && (
                  <rect
                    x={-r - 6}
                    y={-r - 6}
                    width={2 * r + 12}
                    height={2 * r + 12}
                    rx={size + 6}
                    fill={bg}
                    stroke={color}
                    strokeWidth="2.5"
                  />
                )}
                <rect
                  x={-r}
                  y={-r}
                  width={2 * r}
                  height={2 * r}
                  rx={size}
                  fill={color}
                  filter="url(#shadow)"
                />
                {item.kind === "server" ? (
                  <Icon
                    x={-r * 0.52}
                    y={-r * 0.52}
                    color="#fff"
                    size={r * 1.04}
                    strokeWidth={1.8}
                  />
                ) : (
                  <text
                    textAnchor="middle"
                    fill="#fff"
                    fontWeight="650"
                    fontSize={r * 0.78}
                    y={r * 0.28}
                  >
                    {Array.from(item.name)[0].toUpperCase()}
                  </text>
                )}
                <rect
                  x={-labelWidth / 2}
                  y={r + 10}
                  width={labelWidth}
                  height="28"
                  rx="9"
                  fill={bg}
                  filter="url(#shadow)"
                />
                <text
                  textAnchor="middle"
                  y={r + 29.5}
                  fontSize={dense ? 13 : 16}
                  fontWeight="640"
                  fill={ink}
                >
                  {name}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
      {extra > 0 && (
        <div className="extra">
          {extra} more · {onMap ? "Search or open Universe" : "See details"}
        </div>
      )}
    </>
  );
}
