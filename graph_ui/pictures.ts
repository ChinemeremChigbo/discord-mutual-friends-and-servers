import type { Entity } from "./model";

// Files hold only Discord's own picture codes, never addresses, so opening
// someone else's file can't make the app contact another site.
const code = /^\d{15,22}\/(a_)?[0-9a-f]{32}$/;
const demo = /^demo\/[ps]\d{1,2}$/;

const samples: Record<string, string> = import.meta.glob("./demo/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});

export function isPicture(value: unknown): value is string {
  return typeof value === "string" && (code.test(value) || demo.test(value));
}

/** Where to load a person's picture or a server's icon from, if it has one. */
export function pictureUrl(item: Entity, size: 64 | 128 | 256) {
  const { picture, kind } = item;
  if (!isPicture(picture)) return undefined;
  if (demo.test(picture)) return samples["./" + picture + ".webp"];
  const folder = kind === "person" ? "avatars" : "icons";
  return `https://cdn.discordapp.com/${folder}/${picture}.webp?size=${size}`;
}

export const initial = (item: Entity) =>
  Array.from(item.name.trim() || "?")[0].toUpperCase();
