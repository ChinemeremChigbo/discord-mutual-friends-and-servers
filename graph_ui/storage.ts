import type { Dataset, Entry, ServerInfo } from "./model";
import type { Layout } from "./ui";

export interface Snapshot {
  name: string;
  data: Dataset | ServerInfo;
  layout: Layout;
  sample: boolean;
}
export type Saved = { id: number; name: string; created: number };
export type CollectionOptions = {
  savedToken: boolean;
  output: string | null;
  welcome: boolean;
};
export type ScanOptions = {
  servers: string[];
  channels: string[];
  sleep: number;
  timeout: number;
  maxMembers: number | null;
  save: boolean;
};
export type Loading = {
  state: "running";
  server?: string;
  done?: number;
  total?: number;
  members?: number;
  of?: number;
  pause?: number;
};
type CollectionStatus =
  | Loading
  | { state: "ready"; servers: Entry[] }
  | { state: "complete"; body: string; message: string; clean: boolean }
  | { state: "cancelled" | "idle" }
  | { state: "error"; message: string };
export interface Desktop {
  collection_options(): Promise<CollectionOptions>;
  connect_account(token: string, signIn: boolean): Promise<number>;
  scan_account(options: ScanOptions): Promise<number>;
  collection_status(job: number): Promise<CollectionStatus>;
  cancel_collection(job: number): Promise<void>;
  export_reports(body: string): Promise<string | null>;
  initial_file(): Promise<string | null>;
  start_in_graph?(): Promise<boolean>;
  discord_folder(choose: boolean): Promise<string | null>;
  discord_output(): Promise<string>;
  save_snapshot(name: string, body: string): Promise<number>;
  list_snapshots(): Promise<Saved[]>;
  load_snapshot(id: number): Promise<string>;
  delete_snapshot(id: number): Promise<void>;
  export_png(base64: string): Promise<boolean>;
}
declare global {
  interface Window {
    pywebview?: { api: Desktop };
  }
}
const prefix = "mutuals.snapshot.";
export async function list(): Promise<Saved[]> {
  const api = window.pywebview?.api;
  if (api) return api.list_snapshots();
  return Object.keys(localStorage)
    .filter((k) => k.startsWith(prefix))
    .map((k) => {
      const { name } = JSON.parse(localStorage.getItem(k)!);
      const id = Number(k.slice(prefix.length));
      return { id, name, created: id };
    })
    .sort((a, b) => b.id - a.id);
}
export async function save(snapshot: Snapshot) {
  const body = JSON.stringify(snapshot);
  const api = window.pywebview?.api;
  if (api) return api.save_snapshot(snapshot.name, body);
  const id = Date.now();
  localStorage.setItem(prefix + id, body);
  return id;
}
export async function load(id: number): Promise<Snapshot> {
  const api = window.pywebview?.api;
  return JSON.parse(
    api ? await api.load_snapshot(id) : localStorage.getItem(prefix + id)!,
  );
}
export async function remove(id: number) {
  const api = window.pywebview?.api;
  if (api) return api.delete_snapshot(id);
  localStorage.removeItem(prefix + id);
}
export async function exportPNG(target: HTMLElement) {
  const svg = target.querySelector("svg.network");
  if (!svg)
    throw new Error("Open the server map or focus a node to export an image.");
  const canvas = document.createElement("canvas");
  canvas.width = target.clientWidth * 2;
  canvas.height = target.clientHeight * 2;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = getComputedStyle(target).backgroundColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const clone = svg.cloneNode(true) as SVGElement;
  clone.setAttribute("width", String(canvas.width));
  clone.setAttribute("height", String(canvas.height));
  clone.setAttribute(
    "style",
    "font-family:Arial,sans-serif;color:" + getComputedStyle(target).color,
  );
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(clone)], {
      type: "image/svg+xml",
    }),
  );
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  } finally {
    URL.revokeObjectURL(url);
  }
  const src = canvas.toDataURL("image/png");
  if (window.pywebview?.api)
    return window.pywebview.api.export_png(src.split(",")[1]);
  const a = document.createElement("a");
  a.href = src;
  a.download = "Mutuals.png";
  a.click();
  return true;
}
