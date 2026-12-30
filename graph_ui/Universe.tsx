import { useEffect, useRef, useState } from "react";
import type Sigma from "sigma";
import type { Network, Positions } from "./model";
import { colors, type View } from "./ui";

export type UniverseControl = {
  zoom: (factor: number) => void;
  reset: () => void;
};
type Props = {
  net: Network;
  dark: boolean;
  positions?: Positions;
  clusters: Record<string, number>;
  select: (id: string) => void;
  selected?: string;
  control: React.RefObject<UniverseControl | null>;
  camera: View["sigma"];
  onCamera: (cam: NonNullable<View["sigma"]>) => void;
  failed: boolean;
};

export default function Universe(props: Props) {
  const { net, dark, positions, clusters, control, failed } = props;
  const holder = useRef<HTMLDivElement>(null);
  const renderer = useRef<Sigma | null>(null);
  const next = useRef(props);
  next.current = props;
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!positions) return;
    let live = true;
    async function start() {
      const { default: Sigma } = await import("sigma");
      if (!live || !holder.current) return;
      const g = net.graph.copy();
      const text = dark ? "#f5f4ff" : "#292836",
        edge = dark ? "#44475e" : "#d2d6e6";
      for (const item of net.nodes.values()) {
        g.mergeNodeAttributes(item.id, {
          ...positions![item.id],
          label: item.name,
          size:
            item.kind === "server"
              ? 12
              : Math.min(8, 3 + Math.sqrt(g.degree(item.id))),
          color: colors[clusters[item.id] % colors.length],
          forceLabel: item.kind === "server" && net.servers.length < 40,
        });
      }
      let hover: string | undefined;
      const selection = () => hover ?? next.current.selected;
      const sigma = new Sigma(g, holder.current, {
        labelFont: "Inter Variable, sans-serif",
        labelWeight: "550",
        labelColor: { color: text },
        labelRenderedSizeThreshold: 6,
        labelSize: 13,
        stagePadding: 65,
        defaultEdgeColor: edge,
        zIndex: true,
        hideEdgesOnMove: g.size > 3000,
        nodeReducer: (id, data) => {
          const on = selection();
          if (!on) return data;
          if (id === on)
            return {
              ...data,
              forceLabel: true,
              zIndex: 2,
              size: data.size + 4,
            };
          if (!g.hasEdge(on, id))
            return { ...data, color: edge, label: "", forceLabel: false };
          return { ...data, zIndex: 1, forceLabel: g.degree(on) < 30 };
        },
        edgeReducer: (id, data) => {
          const on = selection();
          if (!on) return data;
          return g.hasExtremity(id, on)
            ? { ...data, color: "#8661e2", size: 2 }
            : { ...data, hidden: true };
        },
      });
      renderer.current = sigma;
      const camera = sigma.getCamera();
      if (next.current.camera) camera.setState(next.current.camera);
      camera.on("updated", (state) => next.current.onCamera(state));
      control.current = {
        zoom: (factor) => {
          void camera.animatedZoom({ factor });
        },
        reset: () => {
          void camera.animatedReset();
        },
      };
      sigma.on("clickNode", ({ node }) => next.current.select(node));
      sigma.on("enterNode", ({ node }) => {
        hover = node;
        sigma.refresh();
      });
      sigma.on("leaveNode", () => {
        hover = undefined;
        sigma.refresh();
      });
    }
    start().catch(() => {
      if (live) setError(true);
    });
    return () => {
      live = false;
      renderer.current?.kill();
      renderer.current = null;
      control.current = null;
    };
  }, [net, dark, positions, clusters, control]);
  useEffect(() => {
    renderer.current?.refresh();
  }, [props.selected]);
  if (error || failed)
    return (
      <div className="placeholder">
        Universe couldn’t load. Use search to explore individual connections, or
        return to the server map.
      </div>
    );
  return (
    <>
      <div className="universe" ref={holder} />
      {!positions && <div className="placeholder">Arranging the network…</div>}
    </>
  );
}
