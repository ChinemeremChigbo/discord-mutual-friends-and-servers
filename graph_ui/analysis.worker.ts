import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  forceZ,
  type Body,
} from "d3-force-3d";

export type LayoutRequest = { servers: boolean[]; links: [number, number][] };

// Arranges the network in 3D away from the page, so the app stays responsive.
self.onmessage = ({ data }: { data: LayoutRequest }) => {
  const count = data.servers.length;
  const bodies = data.servers.map((server, i): Body => {
    // An even spread over a ball. The same network always gets the same layout.
    const radius = 12 * Math.cbrt(i + 1),
      height = 1 - (2 * (i + 0.5)) / count,
      turn = i * 2.4,
      ring = Math.sqrt(1 - height * height);
    return {
      server,
      x: radius * ring * Math.cos(turn),
      y: radius * height,
      z: radius * ring * Math.sin(turn),
    };
  });
  const degree = new Uint32Array(count);
  for (const [a, b] of data.links) {
    degree[a]++;
    degree[b]++;
  }
  const links = data.links.map(([source, target]) => ({ source, target }));
  const pull = count > 2000 ? 0.06 : 0.045;
  const ticks = count > 2000 ? 90 : 320;
  const layout = forceSimulation(bodies, 3)
    .alphaDecay(1 - Math.pow(0.001, 1 / ticks))
    .velocityDecay(0.35)
    .force(
      "link",
      forceLink(links).distance((link) =>
        link.source.server || link.target.server ? 72 : 58,
      ),
    )
    .force(
      "charge",
      forceManyBody()
        .strength((body) => (body.server ? -300 : -290))
        .theta(count > 2000 ? 1.3 : 0.9)
        .distanceMax(900),
    )
    .force("x", forceX().strength(pull))
    // Stronger up and down, so the graph is wide like the window.
    .force("y", forceY().strength(pull * 1.9))
    .force("z", forceZ().strength(pull * 2))
    .stop();
  function send(done: boolean) {
    const positions = new Float32Array(count * 3);
    bodies.forEach((body, i) => positions.set([body.x, body.y, body.z], i * 3));
    self.postMessage({ positions, done }, { transfer: [positions.buffer] });
  }
  for (let done = 0; done < ticks; done += 15) {
    layout.tick(15);
    // Large networks take a while, so show them taking shape.
    if (count > 2000 && done + 15 < ticks) send(false);
  }
  send(true);
};
