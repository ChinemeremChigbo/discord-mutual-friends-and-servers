// The package has no types of its own. Only what the layout uses is declared.
declare module "d3-force-3d" {
  export type Body = { x: number; y: number; z: number; server: boolean };
  type Force = {
    strength(value: number | ((body: Body) => number)): Force;
    distance(value: (link: { target: Body; source: Body }) => number): Force;
    distanceMax(value: number): Force;
    theta(value: number): Force;
  };
  type Simulation = {
    alphaDecay(value: number): Simulation;
    velocityDecay(value: number): Simulation;
    force(name: string, force: Force | null): Simulation;
    stop(): Simulation;
    tick(count?: number): Simulation;
  };
  export function forceSimulation(bodies: Body[], dimensions: 3): Simulation;
  export function forceLink(links: { source: number; target: number }[]): Force;
  export function forceManyBody(): Force;
  export function forceX(): Force;
  export function forceY(): Force;
  export function forceZ(): Force;
}
