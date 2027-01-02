import { useEffect, useRef } from "react";
import type { Entity, Network } from "./model";
import { Scene, type GraphControl, type Lit } from "./scene";

type Props = {
  net: Network;
  dark: boolean;
  /** Who to bring forward. Everyone else fades back. */
  lit?: Lit;
  /** Show only this server and its members. */
  within?: string;
  /** Space on the right that a panel covers. */
  inset: number;
  paused: boolean;
  select: (id?: string) => void;
  control: React.RefObject<GraphControl | null>;
  failed: () => void;
  /** No profile picture could load. */
  noPictures: () => void;
};

/** The 3D graph. Everything that moves lives in Scene, outside React. */
export default function Graph(props: Props) {
  const { net, dark, lit, within, inset, paused, control } = props;
  const holder = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | null>(null);
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    let made: Scene;
    try {
      made = new Scene(
        holder.current!,
        net,
        (id) => latest.current.select(id),
        () => latest.current.failed(),
        () => latest.current.noPictures(),
      );
    } catch (e) {
      console.warn("The 3D graph couldn't start.", e);
      latest.current.failed();
      return;
    }
    scene.current = control.current = made;
    const worker = new Worker(
      new URL("./analysis.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.onmessage = ({ data }) => made.place(data.positions, data.done);
    worker.onerror = () => latest.current.failed();
    worker.postMessage(made.layout());
    return () => {
      worker.terminate();
      made.dispose();
      scene.current = control.current = null;
    };
  }, [net, control]);
  useEffect(() => scene.current?.theme(dark), [net, dark]);
  useEffect(() => scene.current?.filter(within), [net, within]);
  useEffect(() => scene.current?.setInset(inset), [net, inset]);
  useEffect(() => scene.current?.light(lit), [net, lit]);
  useEffect(() => scene.current?.pause(paused), [net, paused]);
  return (
    <div
      className="graph"
      ref={holder}
      role="img"
      aria-label="3D graph of people and the servers they share. Use search or the list to open someone with the keyboard."
    />
  );
}

/** Someone and everyone they connect to. */
export function around(net: Network, item: Entity): Lit {
  const ids = [item.id, ...item.people, ...item.servers].filter(
    (id) => id !== net.viewer,
  );
  return { main: [item.id], ids: new Set(ids), strong: [] };
}

/** Two people or servers, what they share, and the path between them. */
export function between(
  net: Network,
  a: Entity,
  b: Entity,
  friendsOnly?: boolean,
): Lit {
  const { shared, servers, path } = net.compare(a, b, friendsOnly);
  return {
    main: [a.id, b.id],
    ids: new Set([a.id, b.id, ...(path ?? []), ...shared, ...servers]),
    strong: path ?? [],
  };
}
