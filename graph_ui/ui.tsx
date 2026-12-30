import {
  Camera,
  Gamepad2,
  Mountain,
  AudioLines,
  Disc3,
  PenTool,
  Hash,
  ChevronRight,
  X,
} from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import type { Entity, Point, Positions, Network } from "./model";

export const colors = [
  "#7555df",
  "#367bdc",
  "#169b84",
  "#d3578a",
  "#db792d",
  "#458daf",
  "#9261c8",
  "#b08825",
];
const icons = [Gamepad2, Camera, Mountain, AudioLines, Disc3, PenTool];
export function glyph(e: Entity, demo: boolean) {
  return (demo && icons[e.index]) || Hash;
}
export function tone(e: Entity) {
  return colors[
    (e.kind === "person" ? e.index * 5 + 3 : e.index) % colors.length
  ];
}
export type CameraState = Point & { zoom: number };
export const centered: CameraState = { x: 0, y: 0, zoom: 1 };
export type View = {
  tab: "Members" | "Explore" | "Discover" | "Compare";
  mode: "map" | "universe" | "focus" | "path";
  id?: string;
  other?: string;
  friendsOnly?: boolean;
  camera: CameraState;
  sigma?: { x: number; y: number; ratio: number; angle: number };
};
export type Layout = { pins: Positions; camera: CameraState };
export function overview(net: Network, sample = false): View {
  const first = sample
    ? net.overlaps.find((x) => x.a.index === 0 && x.b.index === 1)
    : net.overlaps[0];
  return {
    tab: "Explore",
    mode: net.servers.length ? "map" : "universe",
    id: first?.a.id ?? net.servers[0]?.id,
    other: first?.b.id,
    camera: centered,
  };
}
export function Avatar({
  item,
  size = 36,
  sample = false,
}: {
  item: Entity;
  size?: number;
  sample?: boolean;
}) {
  const Icon = glyph(item, sample);
  return (
    <span
      className={"avatar " + item.kind}
      style={{
        background: tone(item),
        width: size,
        height: size,
        fontSize: size * 0.38,
      }}
    >
      {item.kind === "server" ? (
        <Icon size={size * 0.55} />
      ) : (
        Array.from(item.name)[0].toUpperCase()
      )}
    </span>
  );
}
export function Row({
  item,
  sub,
  open,
  sample,
}: {
  item: Entity;
  sub?: ReactNode;
  open: (id: string) => void;
  sample?: boolean;
}) {
  return (
    <button className="row" onClick={() => open(item.id)}>
      <Avatar item={item} sample={sample} />
      <span className="row-text">
        <strong>{item.name}</strong>
        {sub && <small>{sub}</small>}
      </span>
      <ChevronRight size={16} />
    </button>
  );
}
export function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const latestClose = useRef(close);
  latestClose.current = close;
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    // Browsers close a dialog on a repeated Escape even if its cancel event is prevented.
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      latestClose.current?.();
    }
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("keydown", escape);
      d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        close?.();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close?.();
      }}
    >
      <section className="dialog-body">
        <div className="heading">
          <h2>{title}</h2>
          {close && (
            <button className="icon" aria-label="Close" onClick={close}>
              <X />
            </button>
          )}
        </div>
        {children}
      </section>
    </dialog>
  );
}
export const quantity = (n: number, unit: string) =>
  n.toLocaleString() +
  " " +
  (n === 1 ? unit : unit === "person" ? "people" : unit + "s");
export function errorMessage(e: unknown) {
  if (e instanceof SyntaxError)
    return "This file is not valid JSON. Choose a Mutuals file or server_info.json.";
  return e instanceof Error
    ? e.message
    : "Something went wrong. Please try again.";
}
