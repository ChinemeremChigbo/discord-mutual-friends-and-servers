import { ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Entity, Network } from "./model";
import { initial, pictureUrl } from "./pictures";

export type View = {
  tab: "Graph" | "List";
  id?: string;
  other?: string;
  /** Choosing a second person or server to compare with. */
  comparing?: boolean;
  friendsOnly?: boolean;
};

export function Avatar({ item, size = 36 }: { item: Entity; size?: number }) {
  const [broken, setBroken] = useState<string>();
  const url = pictureUrl(item, size > 64 ? 256 : 128);
  return (
    <span
      className={"avatar " + item.kind}
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {url && broken !== url ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(url)}
        />
      ) : (
        initial(item)
      )}
    </span>
  );
}
/** A server's size, or the servers a person is in. */
export const about = (net: Network, item: Entity) =>
  item.kind === "server"
    ? quantity(net.size(item), "member")
    : [...item.servers].map((id) => net.get(id).name).join(", ");
export function Row({
  item,
  sub,
  open,
}: {
  item: Entity;
  sub?: ReactNode;
  open: (id: string) => void;
}) {
  return (
    <button className="row" onClick={() => open(item.id)}>
      <Avatar item={item} size={32} />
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
