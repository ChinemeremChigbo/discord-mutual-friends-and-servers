import * as THREE from "three";
import type { Entity } from "./model";
import { initial, pictureUrl } from "./pictures";

// Everyone's picture goes on one sheet and everyone's name on another, so the
// graph can draw them all at once. Both expect the most important people first.
const LARGEST = 4096;
/** Names are drawn this large on their sheet, and scaled down in the graph. */
export const TEXT = 32,
  LINE = 46;

function texture(canvas: HTMLCanvasElement) {
  const made = new THREE.CanvasTexture(canvas);
  made.colorSpace = THREE.NoColorSpace;
  made.flipY = false;
  return made;
}

export class Pictures {
  /** Squares in each row. */
  readonly across: number;
  readonly texture: THREE.CanvasTexture;
  private canvas = document.createElement("canvas");
  private cell: 64 | 128 | 256;
  private images = new Map<number, HTMLImageElement>();
  private colors = { blank: "", mark: "" };
  private timer = 0;
  private alive = true;

  constructor(
    private items: Entity[],
    private changed: () => void,
    /** No picture could load. */
    private none: () => void,
  ) {
    const room = items.length + 1;
    this.cell =
      (import.meta.env.VITE_SMALL ? ([128, 64] as const) : ([256, 128, 64] as const)).find((c) => (LARGEST / c) ** 2 >= room) ?? 64;
    this.across = Math.min(
      LARGEST / this.cell,
      Math.max(2, Math.ceil(Math.sqrt(room))),
    );
    this.canvas.width = this.canvas.height = this.across * this.cell;
    this.texture = texture(this.canvas);
    this.load();
  }

  /** The square for this person, by column and row. */
  at(i: number): [number, number] {
    // Anyone past the end of the sheet shares the last, blank square.
    const square = Math.min(i, this.across ** 2 - 1);
    return [square % this.across, Math.floor(square / this.across)];
  }

  paint(colors: { blank: string; mark: string }) {
    this.colors = colors;
    this.items.forEach((_, i) => this.paintOne(i));
    this.texture.needsUpdate = true;
  }

  private paintOne(i: number) {
    const { cell } = this,
      [x, y] = this.at(i),
      context = this.canvas.getContext("2d")!,
      image = this.images.get(i);
    context.fillStyle = this.colors.blank;
    context.fillRect(x * cell, y * cell, cell, cell);
    if (image) return context.drawImage(image, x * cell, y * cell, cell, cell);
    if (i >= this.across ** 2 - 1) return;
    context.fillStyle = this.colors.mark;
    context.globalAlpha = 0.85;
    context.font = `600 ${cell * 0.42}px system-ui, sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(
      initial(this.items[i]),
      (x + 0.5) * cell,
      (y + 0.53) * cell,
    );
    context.globalAlpha = 1;
  }

  private load() {
    const waiting = this.items
      .slice(0, this.across ** 2 - 1)
      .map((item, i) => ({ i, url: pictureUrl(item, this.cell) }))
      .filter((job) => job.url)
      .reverse();
    let left = waiting.length;
    const next = () => {
      const job = waiting.pop();
      if (!job || !this.alive) return;
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.referrerPolicy = "no-referrer";
      image.onload = image.onerror = (event) => {
        if (!this.alive) return;
        // Without a picture, the initial stays.
        if ((event as Event).type === "load") this.show(job.i, image);
        // One can be missing because someone changed theirs. All of them means no connection.
        if (!--left && !this.images.size) this.none();
        next();
      };
      image.src = job.url!;
    };
    for (let i = 0; i < 8; i++) next();
  }

  private show(i: number, image: HTMLImageElement) {
    this.images.set(i, image);
    this.paintOne(i);
    // Sending the sheet to the graphics card is slow, so gather a few first.
    this.timer ||= window.setTimeout(() => {
      this.timer = 0;
      this.texture.needsUpdate = true;
      this.changed();
    }, 120);
  }

  dispose() {
    this.alive = false;
    clearTimeout(this.timer);
  }
}

const shorten = (name: string) =>
  name.length > 26 ? name.slice(0, 25).trim() + "…" : name;

export class Names {
  readonly texture: THREE.CanvasTexture;
  readonly size: THREE.Vector2;
  /** Where each name is: x, y, width and height. The least connected of a huge network have none. */
  readonly spots: [number, number, number, number][] = [];

  constructor(items: Entity[], fontFamily: string) {
    const canvas = document.createElement("canvas"),
      context = canvas.getContext("2d")!,
      font = `500 ${TEXT}px ${fontFamily}`,
      names = items.map((item) => shorten(item.name));
    let x = 0,
      y = 0;
    canvas.width = items.length > 60 ? LARGEST : LARGEST / 4;
    context.font = font;
    for (const name of names) {
      const width = Math.min(
        canvas.width,
        Math.ceil(context.measureText(name).width) + 14,
      );
      if (x + width > canvas.width) {
        x = 0;
        y += LINE;
      }
      if (y + LINE > LARGEST) break;
      this.spots.push([x, y, width, LINE]);
      x += width;
    }
    canvas.height = Math.min(LARGEST, y + LINE);
    // Resizing the sheet cleared its font.
    context.font = font;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineJoin = "round";
    context.lineWidth = 9;
    context.strokeStyle = "#000";
    context.fillStyle = "#fff";
    this.spots.forEach(([left, top, width], i) => {
      const at = [left + width / 2, top + LINE / 2, width - 10] as const;
      context.strokeText(names[i], ...at);
      context.fillText(names[i], ...at);
    });
    this.size = new THREE.Vector2(canvas.width, canvas.height);
    this.texture = texture(canvas);
  }
}
