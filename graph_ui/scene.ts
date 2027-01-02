import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { LayoutRequest } from "./analysis.worker";
import type { Entity, Network } from "./model";
import { beside, placeNames } from "./labels";
import { initial, pictureUrl } from "./pictures";

export type Lit = {
  main: string[];
  ids: Set<string>;
  /** A path, in order, drawn with heavier lines. */
  strong: string[];
};
export type GraphControl = {
  zoom: (factor: number) => void;
  reset: () => void;
  picture: () => HTMLCanvasElement;
};

const themes = {
  dark: { back: "#1c1c1b", line: "#a9a7a1", mark: "#ffffff", blank: "#3a3a37" },
  light: {
    back: "#f3f2ef",
    line: "#77756f",
    mark: "#171716",
    blank: "#d3d1cb",
  },
};
const ATLAS = 4096;
const FOV = 42;
/** Big networks skip the slow turn, so they don't keep the computer busy. */
const LARGE = 3000;

// A picture drawn flat to the camera, with a gap and an optional ring around it.
const nodeVertex = `
attribute vec3 place;
attribute vec4 look; // size, server, ring, lit
attribute vec2 cell;
uniform vec2 depths;
varying vec2 at;
varying vec2 tile;
varying vec3 state;
varying float far;
void main() {
  at = position.xy * 1.2;
  tile = cell;
  state = look.yzw;
  vec4 p = modelViewMatrix * vec4(place, 1.0);
  far = smoothstep(depths.x, depths.y, -p.z);
  p.xy += at * look.x;
  gl_Position = projectionMatrix * p;
}`;
const nodeFragment = `
uniform sampler2D atlas;
uniform float cellSize;
uniform vec3 back;
uniform vec3 mark;
varying vec2 at;
varying vec2 tile;
varying vec3 state;
varying float far;
void main() {
  float round = length(at) - 1.0;
  vec2 q = abs(at) - vec2(0.9 - 0.34);
  float square = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.34;
  float d = mix(round, square, state.x);
  float soft = fwidth(d);
  float edge = state.y > 0.5 ? 0.17 : 0.07;
  float shape = 1.0 - smoothstep(edge - soft, edge, d);
  if (shape < 0.01) discard;
  vec2 uv = (tile + clamp(vec2(at.x, -at.y) * 0.5 + 0.5, 0.02, 0.98)) * cellSize;
  vec3 color = texture2D(atlas, vec2(uv.x, 1.0 - uv.y)).rgb;
  color = mix(color, back, smoothstep(-soft, 0.0, d));
  if (state.y > 0.5) color = mix(color, mark, smoothstep(0.08 - soft, 0.08, d));
  vec3 faint = mix(back, vec3(dot(color, vec3(0.3, 0.59, 0.11))), 0.2);
  color = mix(color, back, far * 0.3);
  gl_FragColor = vec4(mix(faint, color, state.z), shape);
}`;
// Each line is a thin strip that keeps its width in pixels at any distance.
const lineVertex = `
attribute vec3 a;
attribute vec3 b;
attribute vec2 look; // width, strength
uniform vec2 screen;
uniform vec2 depths;
varying float side;
varying float halfWidth;
varying float strength;
void main() {
  vec4 from = projectionMatrix * modelViewMatrix * vec4(a, 1.0);
  vec4 to = projectionMatrix * modelViewMatrix * vec4(b, 1.0);
  if (from.w < 1.0) from = mix(to, from, clamp((to.w - 1.0) / (to.w - from.w), 0.0, 1.0));
  if (to.w < 1.0) to = mix(from, to, clamp((from.w - 1.0) / (from.w - to.w), 0.0, 1.0));
  vec2 along = (to.xy / to.w - from.xy / from.w) * screen;
  along = length(along) > 0.0001 ? normalize(along) : vec2(1.0, 0.0);
  vec4 p = mix(from, to, position.x);
  halfWidth = look.x * 0.5 + 1.0;
  side = position.y * halfWidth;
  p.xy += vec2(-along.y, along.x) * side * 2.0 / screen * p.w;
  strength = look.y * (1.0 - 0.72 * smoothstep(depths.x, depths.y, p.w));
  gl_Position = p;
}`;
const lineFragment = `
uniform vec3 tint;
varying float side;
varying float halfWidth;
varying float strength;
void main() {
  float cover = clamp(halfWidth - abs(side) - 0.25, 0.0, 1.0);
  gl_FragColor = vec4(tint, strength * cover);
}`;

type Node = {
  item: Entity;
  size: number;
  friend: boolean;
  links: number;
};

function instanced(
  quad: number[],
  capacity: number,
  sizes: Record<string, number>,
) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(quad, 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const arrays: Record<string, Float32Array> = {};
  for (const [name, size] of Object.entries(sizes)) {
    const attribute = new THREE.InstancedBufferAttribute(
      new Float32Array(Math.max(1, capacity) * size),
      size,
    );
    attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attribute);
    arrays[name] = attribute.array as Float32Array;
  }
  geometry.instanceCount = 0;
  return { geometry, arrays };
}
const changed = (geometry: THREE.BufferGeometry, ...names: string[]) => {
  for (const name of names) geometry.getAttribute(name).needsUpdate = true;
};
const shorten = (name: string) =>
  name.length > 26 ? name.slice(0, 25).trim() + "…" : name;
const ease = (t: number) => 1 - Math.pow(1 - t, 4);
const still = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Scene implements GraphControl {
  private nodes: Node[] = [];
  private index = new Map<string, number>();
  private links: { a: number; b: number; friends: boolean }[] = [];
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 1, 20000);
  private orbit: OrbitControls;
  private uniforms: Record<string, THREE.IUniform>;
  // Two layers, so faded people never cover the ones brought forward.
  private nodeLayers: ReturnType<typeof instanced>[] = [];
  private lineLayers: ReturnType<typeof instanced>[] = [];
  private labels = new Map<number, HTMLButtonElement>();
  /** The side of each name that's showing. */
  private sides = new Map<number, number>();
  /** When each name last went, so it doesn't blink as someone passes in front. */
  private gone = new Map<number, number>();
  private resting = false;
  private labelBox = document.createElement("div");
  private atlas: HTMLCanvasElement;
  private texture: THREE.CanvasTexture;
  private cells: number;
  private from: Float32Array;
  private to: Float32Array;
  private now: Float32Array;
  private moveStart = 0;
  private moveTime = 0;
  private placed = false;
  private lit?: Lit;
  private hover?: number;
  private within?: Set<string>;
  private glow: Float32Array;
  private inset = 0;
  private shownInset = 0;
  private fly?: {
    start: number;
    time: number;
    from: [THREE.Vector3, THREE.Vector3];
    to: [THREE.Vector3, THREE.Vector3];
  };
  private colors = themes.dark;
  private turning = true;
  private paused = false;
  private frame = 0;
  private stale = true;
  private alive = true;
  private timer = 0;
  private press?: { x: number; y: number };
  private watcher: ResizeObserver;

  constructor(
    private holder: HTMLElement,
    private net: Network,
    private select: (id?: string) => void,
    failed: () => void,
    private noPictures: () => void,
  ) {
    const viewer = net.viewer ? net.get(net.viewer) : undefined;
    for (const item of [...net.servers, ...net.people]) {
      if (item === viewer) continue;
      // A server with nobody else recorded says nothing, and would float off alone.
      if (item.kind === "server" && !net.size(item)) continue;
      const links =
        item.people.size +
        item.servers.size -
        Number(!!viewer && item.people.has(viewer.id));
      this.index.set(item.id, this.nodes.length);
      this.nodes.push({
        item,
        links,
        friend: !!viewer?.people.has(item.id),
        size:
          item.kind === "server"
            ? 9 + Math.min(9, Math.sqrt(links) * 1.1)
            : 7.5 + Math.min(7, Math.sqrt(links) * 1.5),
      });
    }
    net.graph.forEachEdge((_, __, a, b) => {
      const i = this.index.get(a),
        j = this.index.get(b);
      if (i === undefined || j === undefined) return;
      this.links.push({
        a: i,
        b: j,
        friends:
          this.nodes[i].item.kind === "person" &&
          this.nodes[j].item.kind === "person",
      });
    });
    const count = this.nodes.length;
    this.from = new Float32Array(count * 3);
    this.to = new Float32Array(count * 3);
    this.now = new Float32Array(count * 3);
    this.glow = new Float32Array(count).fill(1);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.debug.onShaderError = failed;
    // Pictures and colours are already in screen colours.
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    holder.append(this.renderer.domElement, this.labelBox);
    this.labelBox.className = "labels";
    this.labelBox.setAttribute("aria-hidden", "true");

    // Everyone's picture goes in one sheet, so drawing stays quick.
    const cell = [256, 128, 64].find((c) => (ATLAS / c) ** 2 > count) ?? 64;
    const across = Math.min(
      ATLAS / cell,
      Math.max(2, Math.ceil(Math.sqrt(count + 1))),
    );
    this.cells = across;
    this.atlas = document.createElement("canvas");
    this.atlas.width = this.atlas.height = across * cell;
    this.texture = new THREE.CanvasTexture(this.atlas);
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.anisotropy = 4;

    this.uniforms = {
      atlas: { value: this.texture },
      cellSize: { value: 1 / across },
      back: { value: new THREE.Color() },
      mark: { value: new THREE.Color() },
      tint: { value: new THREE.Color() },
      screen: { value: new THREE.Vector2(1, 1) },
      depths: { value: new THREE.Vector2(1, 1000) },
    };
    const material = (vertexShader: string, fragmentShader: string) =>
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: this.uniforms,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    const nodeMaterial = material(nodeVertex, nodeFragment),
      lineMaterial = material(lineVertex, lineFragment);
    for (let layer = 0; layer < 2; layer++) {
      const lines = instanced(
        [0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0],
        this.links.length,
        { a: 3, b: 3, look: 2 },
      );
      const nodes = instanced([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], count, {
        place: 3,
        look: 4,
        cell: 2,
      });
      this.lineLayers.push(lines);
      this.nodeLayers.push(nodes);
      [
        new THREE.Mesh(lines.geometry, lineMaterial),
        new THREE.Mesh(nodes.geometry, nodeMaterial),
      ].forEach((mesh, i) => {
        mesh.frustumCulled = false;
        mesh.renderOrder = layer * 2 + i;
        this.scene.add(mesh);
      });
    }

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.09;
    this.orbit.zoomToCursor = true;
    this.orbit.autoRotateSpeed = 0.55;
    this.orbit.minDistance = 40;
    this.camera.position.set(0, 60, 900);
    this.orbit.addEventListener("start", this.touched);
    this.orbit.addEventListener("change", this.refresh);
    this.turning = count < LARGE && !still();

    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointermove", this.pointerMove);
    canvas.addEventListener("pointerdown", this.pointerDown);
    canvas.addEventListener("pointerup", this.pointerUp);
    canvas.addEventListener("pointerleave", this.pointerLeave);
    canvas.addEventListener("wheel", this.touched, { passive: true });
    document.addEventListener("visibilitychange", this.refresh);
    this.watcher = new ResizeObserver(this.resize);
    this.watcher.observe(holder);
    this.resize();
    this.theme(true);
  }

  layout(): LayoutRequest {
    return {
      servers: this.nodes.map((n) => n.item.kind === "server"),
      links: this.links.map(({ a, b }) => [a, b]),
    };
  }

  /** Move everyone to new places. The first time, they spread out from the middle. */
  place(positions: Float32Array, done: boolean) {
    const first = !this.placed;
    this.placed = true;
    this.from.set(this.now);
    this.to = positions;
    this.moveStart = performance.now();
    this.moveTime = still() ? 0 : first ? 1900 : 700;
    if (first || done) this.frameAll(still() ? 0 : first ? 2100 : 900, first);
    // Draw once even in a hidden window, so the window check can rely on it.
    this.draw(this.moveStart);
    this.holder.dataset.ready = String(done);
    this.refresh();
  }

  theme(dark: boolean) {
    this.colors = dark ? themes.dark : themes.light;
    const set = (name: string, value: string) =>
      this.uniforms[name].value.setStyle(value, THREE.LinearSRGBColorSpace);
    set("back", this.colors.back);
    set("mark", this.colors.mark);
    set("tint", this.colors.line);
    this.renderer.setClearColor(
      new THREE.Color().setStyle(this.colors.back, THREE.LinearSRGBColorSpace),
    );
    this.drawPictures();
    this.refresh();
  }

  light(lit?: Lit) {
    const before = this.lit;
    this.lit = lit;
    this.hover = undefined;
    if (lit && this.placed) this.frameLit();
    else if (before) this.frameAll(900);
    this.refresh();
  }

  filter(server?: string) {
    if (!server && !this.within) return;
    this.within = server
      ? new Set([server, ...this.net.get(server).people])
      : undefined;
    if (this.placed && !this.lit) this.frameAll(900);
    this.refresh();
  }

  setInset(pixels: number) {
    this.inset = pixels;
    this.refresh();
  }

  pause(paused: boolean) {
    this.paused = paused;
    if (!paused) this.resize();
  }

  zoom(factor: number) {
    this.touched();
    const offset = this.camera.position.clone().sub(this.orbit.target);
    this.travel(
      this.orbit.target.clone(),
      this.orbit.target.clone().add(offset.divideScalar(factor)),
      250,
    );
  }

  reset() {
    if (this.lit) this.frameLit();
    else this.frameAll(700);
  }

  /** The view as an image, with the names drawn in. */
  picture() {
    this.draw(performance.now());
    const source = this.renderer.domElement,
      canvas = document.createElement("canvas"),
      scale = source.width / this.holder.clientWidth;
    canvas.width = source.width;
    canvas.height = source.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(source, 0, 0);
    context.scale(scale, scale);
    context.textAlign = "center";
    context.textBaseline = "top";
    context.fillStyle = this.colors.mark;
    for (const i of this.sides.keys()) {
      const label = this.labels.get(i)!;
      const style = getComputedStyle(label);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      context.fillText(
        label.textContent!,
        Number(label.dataset.x),
        Number(label.dataset.y),
      );
    }
    return canvas;
  }

  dispose() {
    this.alive = false;
    delete this.holder.dataset.ready;
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    this.watcher.disconnect();
    document.removeEventListener("visibilitychange", this.refresh);
    this.orbit.dispose();
    for (const { geometry } of [...this.nodeLayers, ...this.lineLayers])
      geometry.dispose();
    this.texture.dispose();
    this.renderer.dispose();
    // Free the 3D context now. Browsers allow only a few at once.
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.labelBox.remove();
  }

  // Pictures

  private cellOf(i: number): [number, number] {
    // Anyone past the end of the sheet shares the last, blank square.
    const slot = Math.min(i, this.cells * this.cells - 1);
    return [slot % this.cells, Math.floor(slot / this.cells)];
  }

  private loaded = new Map<number, HTMLImageElement>();
  private order?: number[];
  private slots: number[] = [];

  private paint(i: number) {
    const size = this.atlas.width / this.cells,
      [x, y] = this.cellOf(this.slots[i]),
      context = this.atlas.getContext("2d")!,
      image = this.loaded.get(i);
    if (image) {
      context.drawImage(image, x * size, y * size, size, size);
      return;
    }
    context.fillStyle = this.colors.blank;
    context.fillRect(x * size, y * size, size, size);
    if (this.slots[i] >= this.cells * this.cells - 1) return;
    context.fillStyle = this.colors.mark;
    context.globalAlpha = 0.85;
    context.font = `600 ${size * 0.42}px system-ui, sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(
      initial(this.nodes[i].item),
      (x + 0.5) * size,
      (y + 0.53) * size,
    );
    context.globalAlpha = 1;
  }

  private drawPictures() {
    const first = !this.order;
    if (first) {
      // Best connected first, as they're drawn largest.
      this.order = this.nodes
        .map((_, i) => i)
        .sort((a, b) => this.nodes[b].size - this.nodes[a].size);
      this.order.forEach((i, slot) => (this.slots[i] = slot));
    }
    for (const i of this.order!) this.paint(i);
    this.texture.needsUpdate = true;
    if (first) this.load();
  }

  private load() {
    const size = this.atlas.width / this.cells;
    const waiting = this.order!.slice(0, this.cells * this.cells - 1)
      .map((i) => ({ i, url: pictureUrl(this.nodes[i].item, size as 64) }))
      .filter((x) => x.url)
      .reverse();
    let left = waiting.length;
    const finished = () => {
      // One picture can be missing because someone changed theirs. All of them means no connection.
      if (!--left && !this.loaded.size && this.alive) this.noPictures();
    };
    const next = () => {
      const job = waiting.pop();
      if (!job || !this.alive) return;
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.referrerPolicy = "no-referrer";
      image.onload = () => {
        if (!this.alive) return;
        this.loaded.set(job.i, image);
        this.paint(job.i);
        // Sending the sheet to the graphics card is slow, so gather a few first.
        this.timer ||= window.setTimeout(() => {
          this.timer = 0;
          this.texture.needsUpdate = true;
          this.refresh();
        }, 120);
        finished();
        next();
      };
      // The initial stays.
      image.onerror = () => {
        finished();
        next();
      };
      image.src = job.url!;
    };
    for (let i = 0; i < 8; i++) next();
  }

  // Camera

  private visible(i: number) {
    return !this.within || this.within.has(this.nodes[i].item.id);
  }

  private travel(target: THREE.Vector3, position: THREE.Vector3, time: number) {
    if (still() || !time) {
      this.fly = undefined;
      this.orbit.target.copy(target);
      this.camera.position.copy(position);
      this.refresh();
      return;
    }
    this.fly = {
      start: performance.now(),
      time,
      from: [this.orbit.target.clone(), this.camera.position.clone()],
      to: [target, position],
    };
    this.refresh();
  }

  /** Face these people from the current side, close enough to fill the window. */
  private frameNodes(ids: number[], time: number, center?: number, pad = 1.12) {
    if (!ids.length) return;
    const point = (i: number) => new THREE.Vector3().fromArray(this.to, i * 3);
    const view = this.camera.position.clone().sub(this.orbit.target);
    if (view.lengthSq() < 1) view.set(0, 0.1, 1);
    view.normalize();
    // Level out steep views, as looking straight down is disorienting.
    view.y = Math.max(-0.35, Math.min(0.35, view.y));
    view.normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(view).normalize(),
      up = view.clone().cross(right);
    const middle = new THREE.Vector3();
    if (center === undefined)
      // The middle of what's seen, not the average, so no side is left empty.
      for (const axis of [right, up, view]) {
        const along = ids.map((i) => point(i).dot(axis));
        middle.addScaledVector(
          axis,
          (along.reduce((a, b) => Math.min(a, b)) +
            along.reduce((a, b) => Math.max(a, b))) /
            2,
        );
      }
    else middle.copy(point(center));
    const width = Math.max(200, this.holder.clientWidth - this.inset),
      height = Math.max(200, this.holder.clientHeight - 90);
    const tall =
        Math.tan(((FOV / 2) * Math.PI) / 180) *
        (height / this.holder.clientHeight),
      wide = tall * (width / height);
    // Skip the few furthest out, which would push the camera away from everyone else.
    const fit = () => {
      const needed = ids
        .map((i) => {
          const p = point(i).sub(middle),
            size = this.nodes[i].size * 1.3;
          return (
            p.dot(view) +
            Math.max(
              (Math.abs(p.dot(right)) + size) / wide,
              (Math.abs(p.dot(up)) + size) / tall,
            )
          );
        })
        .sort((a, b) => a - b);
      return needed[
        Math.floor((needed.length - 1) * (ids.length > 300 ? 0.98 : 1))
      ];
    };
    let distance = fit();
    // Closer people look further from the middle, so nudge until the sides match.
    for (let round = 0; center === undefined && round < 4; round++) {
      for (const axis of [right, up]) {
        const seen = ids.map((i) => {
          const p = point(i).sub(middle);
          return p.dot(axis) / Math.max(1, distance - p.dot(view));
        });
        const low = seen.reduce((a, b) => Math.min(a, b)),
          high = seen.reduce((a, b) => Math.max(a, b));
        middle.addScaledVector(axis, ((low + high) / 2) * distance);
      }
      distance = fit();
    }
    this.travel(
      middle,
      middle.clone().addScaledVector(view, Math.max(90, distance * pad)),
      time,
    );
  }

  private frameAll(time: number, first = false) {
    const ids = this.nodes.map((_, i) => i).filter((i) => this.visible(i));
    if (!first) return this.frameNodes(ids, time, undefined, 1.02);
    // Work out the finished view, then start close and turned away from it, so
    // the camera pulls back as everyone spreads out.
    this.orbit.target.set(0, 0, 0);
    this.camera.position.set(0.25, 0.16, 1);
    this.frameNodes(ids, 0, undefined, 1.04);
    if (!time) return;
    const target = this.orbit.target.clone(),
      position = this.camera.position.clone();
    this.orbit.target.set(0, 0, 0);
    this.camera.position
      .copy(position)
      .sub(target)
      .multiplyScalar(0.55)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), -1.1);
    this.travel(target, position, time);
  }

  private frameLit() {
    const ids = [...this.lit!.ids]
      .map((id) => this.index.get(id))
      .filter((i): i is number => i !== undefined);
    const main = this.lit!.main.map((id) => this.index.get(id));
    this.frameNodes(ids, 1100, main.length === 1 ? main[0] : undefined);
  }

  // Pointer

  private touched = () => {
    this.turning = false;
    this.fly = undefined;
    this.refresh();
  };

  private find(event: PointerEvent) {
    const box = this.holder.getBoundingClientRect(),
      x = event.clientX - box.left,
      y = event.clientY - box.top;
    let best: number | undefined,
      nearest = Infinity;
    const p = new THREE.Vector3();
    for (let i = 0; i < this.nodes.length; i++) {
      if (!this.visible(i)) continue;
      // Once someone is selected, only people brought forward are on top.
      const faded = this.lit && !this.lit.ids.has(this.nodes[i].item.id);
      const spot = this.project(i, p);
      if (!spot) continue;
      const reach = Math.max(7, spot.radius);
      if (Math.hypot(spot.x - x, spot.y - y) > reach) continue;
      const depth =
        spot.depth +
        (faded ? 1e6 : 0) +
        (this.nodes[i].item.kind === "server" ? 1e5 : 0);
      if (depth < nearest) {
        nearest = depth;
        best = i;
      }
    }
    return best;
  }

  private pointerMove = (event: PointerEvent) => {
    if (event.buttons) return;
    const found = this.find(event);
    this.renderer.domElement.style.cursor =
      found === undefined ? "grab" : "pointer";
    if (found === this.hover) return;
    this.hover = found;
    this.refresh();
  };
  private pointerDown = (event: PointerEvent) => {
    this.press = { x: event.clientX, y: event.clientY };
  };
  private pointerUp = (event: PointerEvent) => {
    const { press } = this;
    this.press = undefined;
    this.refresh();
    if (!press || event.button) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5)
      return;
    const found = this.find(event);
    this.select(found === undefined ? undefined : this.nodes[found].item.id);
  };
  private pointerLeave = () => {
    if (this.hover === undefined) return;
    this.hover = undefined;
    this.refresh();
  };

  // Drawing

  private refresh = () => {
    this.stale = true;
    if (!this.frame && this.alive)
      this.frame = requestAnimationFrame(this.step);
  };

  private resize = () => {
    const { clientWidth: width, clientHeight: height } = this.holder;
    if (!width || !height) return;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.uniforms.screen.value.set(width, height);
    this.shownInset = this.inset;
    this.aim();
    this.refresh();
  };

  /** Keep the middle of the graph in the middle of the space the panel leaves. */
  private aim() {
    const { clientWidth: width, clientHeight: height } = this.holder;
    this.camera.setViewOffset(
      width,
      height,
      this.shownInset / 2,
      0,
      width,
      height,
    );
  }

  private step = (time: number) => {
    this.frame = 0;
    if (!this.alive || this.paused || document.hidden) return;
    this.stale = false;
    const eye = this.camera.position.clone();
    let moving = this.orbit.update(),
      sliding = false;
    if (this.fly) {
      const t = Math.min(1, (time - this.fly.start) / this.fly.time),
        k = ease(Math.max(0, t));
      const [target, position] = this.fly.from;
      this.orbit.target.copy(target).lerp(this.fly.to[0], k);
      // Swing around rather than cutting straight through the graph.
      const a = position.clone().sub(target),
        b = this.fly.to[1].clone().sub(this.fly.to[0]);
      const length = a.length() * (1 - k) + b.length() * k;
      a.normalize().lerp(b.normalize(), k).normalize().multiplyScalar(length);
      this.camera.position.copy(this.orbit.target).add(a);
      if (t >= 1) this.fly = undefined;
      moving = true;
    }
    this.orbit.autoRotate = this.turning && !this.fly && !this.lit;
    if (Math.abs(this.inset - this.shownInset) > 0.5) {
      this.shownInset += (this.inset - this.shownInset) * (still() ? 1 : 0.14);
      this.aim();
      moving = sliding = true;
    }
    // After a drag it drifts for a while, too slowly to see.
    const { position } = this.camera;
    this.resting =
      !this.fly &&
      !sliding &&
      !this.press &&
      !this.orbit.autoRotate &&
      eye.distanceTo(position) < position.distanceTo(this.orbit.target) / 2000;
    this.draw(time);
    if (moving || this.orbit.autoRotate || this.stale || this.settling)
      this.refresh();
  };
  private settling = false;

  private draw(time: number) {
    const { nodes, now, from, to, glow } = this;
    this.settling = false;
    const t = this.moveTime
      ? Math.min(1, Math.max(0, (time - this.moveStart) / this.moveTime))
      : 1;
    const k = ease(t);
    for (let i = 0; i < now.length; i++)
      now[i] = from[i] + (to[i] - from[i]) * k;
    if (t < 1) this.settling = true;

    const hovered =
      this.hover !== undefined ? nodes[this.hover].item : undefined;
    const near = (id: string) =>
      !hovered ||
      hovered.id === id ||
      hovered.people.has(id) ||
      hovered.servers.has(id);
    const forward = (i: number) => {
      const { id } = nodes[i].item;
      if (this.lit) return this.lit.ids.has(id) || hovered?.id === id;
      return near(id);
    };
    const choosing = !!this.lit || !!hovered;
    const speed = still() ? 1 : 0.16;
    for (let i = 0; i < nodes.length; i++) {
      const goal = !choosing || forward(i) ? 1 : 0;
      const gap = goal - glow[i];
      if (Math.abs(gap) < 0.01) glow[i] = goal;
      else {
        glow[i] += gap * speed;
        this.settling = true;
      }
    }

    this.camera.updateMatrixWorld();
    const view = this.camera.matrixWorldInverse.elements;
    const depth = new Float32Array(nodes.length);
    let closest = Infinity,
      furthest = 0;
    for (let i = 0; i < nodes.length; i++) {
      depth[i] = -(
        view[2] * now[i * 3] +
        view[6] * now[i * 3 + 1] +
        view[10] * now[i * 3 + 2] +
        view[14]
      );
      if (!this.visible(i)) continue;
      closest = Math.min(closest, depth[i]);
      furthest = Math.max(furthest, depth[i]);
    }
    const span = Math.max(60, furthest - Math.max(1, closest));
    this.uniforms.depths.value.set(
      Math.max(1, closest) + span * 0.25,
      Math.max(1, closest) + span * 1.1,
    );

    const sorted = nodes
      .map((_, i) => i)
      .filter((i) => this.visible(i))
      // Furthest first, with servers behind, so nothing covers a face but a closer one.
      .sort(
        (a, b) =>
          Number(nodes[b].item.kind === "server") -
            Number(nodes[a].item.kind === "server") || depth[b] - depth[a],
      );
    const grow = this.placed ? Math.min(1, k * 1.15) : 0;
    const counts = [0, 0];
    for (const i of sorted) {
      const layer = choosing && !forward(i) ? 0 : 1,
        { arrays } = this.nodeLayers[layer],
        n = counts[layer]++,
        node = nodes[i];
      const main = this.lit?.main.includes(node.item.id) || i === this.hover;
      arrays.place.set(now.subarray(i * 3, i * 3 + 3), n * 3);
      const first = from[0] === 0 && from[1] === 0;
      arrays.look.set(
        [
          node.size * (main ? 1.3 : 1) * (first ? grow : 1),
          Number(node.item.kind === "server"),
          Number(node.friend || !!this.lit?.main.includes(node.item.id)),
          glow[i],
        ],
        n * 4,
      );
      arrays.cell.set(this.cellOf(this.slots[i]), n * 2);
    }
    this.nodeLayers.forEach(({ geometry }, layer) => {
      geometry.instanceCount = counts[layer];
      changed(geometry, "place", "look", "cell");
    });

    // Busy networks need fainter lines, or they turn into a solid mass.
    const calm = Math.max(
      0.16,
      Math.min(1, Math.sqrt(260 / this.links.length)),
    );
    const path = new Map(this.lit?.strong.map((id, i) => [id, i]));
    const lines = [0, 0];
    for (const { a, b, friends } of this.links) {
      if (!this.visible(a) || !this.visible(b)) continue;
      const one = nodes[a].item.id,
        two = nodes[b].item.id;
      const step = path.size
        ? Math.abs((path.get(one) ?? -9) - (path.get(two) ?? 9))
        : 0;
      const main = this.lit
        ? this.lit.main.includes(one) || this.lit.main.includes(two)
        : hovered && (hovered.id === one || hovered.id === two);
      const shown =
        !choosing || (main && forward(a) && forward(b)) || step === 1;
      const layer = shown ? 1 : 0,
        { arrays } = this.lineLayers[layer],
        n = lines[layer]++;
      arrays.a.set(now.subarray(a * 3, a * 3 + 3), n * 3);
      arrays.b.set(now.subarray(b * 3, b * 3 + 3), n * 3);
      // Lines mean friendship. Who is in a server shows when it matters, on selection.
      const plain = friends ? 0.6 * calm : 0.1 * calm;
      let width = friends ? 1.1 : 0.9,
        strength = plain;
      if (choosing) {
        strength = shown ? (friends ? 0.85 : 0.5) : plain * 0.16;
        if (shown && friends) width = 1.5;
      }
      if (step === 1) {
        width = 3.2;
        strength = 1.35;
      }
      arrays.look.set([width, strength * grow], n * 2);
    }
    this.lineLayers.forEach(({ geometry }, layer) => {
      geometry.instanceCount = lines[layer];
      changed(geometry, "a", "b", "look");
    });
    this.renderer.render(this.scene, this.camera);
    this.drawLabels(sorted, forward, t);
  }

  private project(i: number, p: THREE.Vector3) {
    p.fromArray(this.now, i * 3).applyMatrix4(this.camera.matrixWorldInverse);
    const depth = -p.z;
    if (depth < 1) return undefined;
    const { clientWidth: width, clientHeight: height } = this.holder;
    p.applyMatrix4(this.camera.projectionMatrix);
    return {
      depth,
      x: ((p.x + 1) / 2) * width,
      y: ((1 - p.y) / 2) * height,
      radius:
        ((this.nodes[i].size / depth) * height) /
        2 /
        Math.tan(((FOV / 2) * Math.PI) / 180),
    };
  }

  private drawLabels(
    sorted: number[],
    forward: (i: number) => boolean,
    arrived: number,
  ) {
    const mains = new Set(this.lit?.main);
    const choosing = !!this.lit || this.hover !== undefined;
    const rank = (i: number) => {
      const { item, links } = this.nodes[i];
      if (i === this.hover) return 1e7;
      if (mains.has(item.id)) return 1e6;
      if (this.lit?.strong.includes(item.id)) return 1e5;
      if (!choosing)
        return (
          links +
          (item.kind === "server" ? 1000 : this.nodes[i].friend ? 500 : 0)
        );
      return forward(i) ? links + (item.kind === "server" ? 1000 : 0) : -1;
    };
    const wanted =
      arrived < 0.55
        ? []
        : sorted
            .map((i) => ({ i, rank: rank(i) }))
            .filter((x) => x.rank >= 0)
            .sort((a, b) => b.rank - a.rank || a.i - b.i)
            .slice(0, 120);
    const { clientWidth: width, clientHeight: height } = this.holder;
    const p = new THREE.Vector3();
    const spot = (i: number) => {
      const at = this.project(i, p);
      if (!at || at.x < -60 || at.x > width + 60) return undefined;
      if (at.y < -60 || at.y > height + 60) return undefined;
      const main = mains.has(this.nodes[i].item.id) || i === this.hover;
      // Includes the ring and the gap around each picture.
      const edge =
        (main ? 1.3 : 1) * (this.nodes[i].friend || main ? 1.18 : 1.07);
      return { id: i, x: at.x, y: at.y, radius: at.radius * edge, main };
    };
    const names = wanted.flatMap(({ i }) => {
      const at = spot(i);
      if (!at) return [];
      const { item } = this.nodes[i],
        size = at.main ? 15 : item.kind === "server" ? 13 : 12,
        weight = at.main ? 650 : item.kind === "server" ? 600 : 400;
      return [
        {
          ...at,
          width: this.measure(shorten(item.name), size, weight),
          height: size * 1.35,
        },
      ];
    });
    const pictures = sorted
      .slice(-800)
      .filter(forward)
      .flatMap((i) => spot(i) ?? []);
    const resting = this.resting && !this.settling,
      time = performance.now();
    const placed = placeNames(
      names.filter(
        ({ id, main }) =>
          main || resting || time - (this.gone.get(id) ?? -1e9) > 600,
      ),
      pictures,
      this.sides,
      resting,
    );
    const before = this.sides;
    this.sides = new Map(placed.map(({ id, side }) => [id, side]));
    for (const i of before.keys())
      if (!this.sides.has(i)) this.gone.set(i, time);
    for (const name of names) {
      const { id } = name,
        side = this.sides.get(id);
      if (side === undefined && !this.labels.has(id)) continue;
      const { item } = this.nodes[id],
        label = this.labels.get(id) ?? this.makeLabel(id);
      // A name that's fading out still follows its picture.
      const last = side ?? before.get(id) ?? Number(label.dataset.side);
      const [x, y] = beside(name, last);
      label.className = name.main ? "main" : item.kind;
      label.dataset.side = String(last);
      label.dataset.x = String(x);
      label.dataset.y = String(y);
      label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translateX(-50%)`;
    }
    for (const [i, label] of this.labels) {
      const shows = this.sides.has(i);
      label.classList.toggle("off", !shows);
      if (!shows && this.labels.size > 200) {
        label.remove();
        this.labels.delete(i);
      }
    }
  }

  private widths = new Map<string, number>();
  private ruler = document.createElement("canvas").getContext("2d")!;
  private measure(text: string, size: number, weight: number) {
    const key = `${weight} ${size} ${text}`;
    let width = this.widths.get(key);
    if (width === undefined) {
      this.ruler.font = `${weight} ${size}px ${getComputedStyle(this.holder).fontFamily}`;
      width = this.ruler.measureText(text).width + 4;
      this.widths.set(key, width);
    }
    return width;
  }

  private makeLabel(i: number) {
    const { item } = this.nodes[i],
      label = document.createElement("button");
    label.tabIndex = -1;
    label.textContent = shorten(item.name);
    label.dataset.id = item.id;
    // Keeps the focus where it was.
    label.onpointerdown = (e) => e.preventDefault();
    label.onmousedown = (e) => e.preventDefault();
    label.onclick = () => this.select(item.id);
    this.labelBox.append(label);
    this.labels.set(i, label);
    return label;
  }
}
