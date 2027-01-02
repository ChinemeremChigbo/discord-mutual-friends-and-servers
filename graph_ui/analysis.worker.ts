import { UndirectedGraph } from "graphology";
import louvain from "graphology-communities-louvain";
import forceAtlas2 from "graphology-layout-forceatlas2";
import type { Pair } from "./model";

self.onmessage = ({ data }: { data: { ids: string[]; edges: Pair[] } }) => {
  const graph = new UndirectedGraph();
  data.ids.forEach((id, i) => {
    const radius = Math.sqrt(i + 1);
    graph.addNode(id, {
      x: radius * Math.cos(i * 2.4),
      y: radius * Math.sin(i * 2.4),
    });
  });
  for (const [a, b] of data.edges) graph.addEdge(a, b);
  const clusters = louvain(graph, { randomWalk: false });
  self.postMessage({ clusters });
  const positions = forceAtlas2(graph, {
    iterations: graph.order > 2000 ? 55 : 130,
    settings: {
      ...forceAtlas2.inferSettings(graph),
      barnesHutOptimize: graph.order > 300,
      scalingRatio: 4,
      gravity: 0.5,
    },
  });
  self.postMessage({ positions });
};

export type LayoutRequest = { servers: boolean[]; links: [number, number][] };
