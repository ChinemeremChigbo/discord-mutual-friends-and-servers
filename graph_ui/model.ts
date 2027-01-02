import { UndirectedGraph } from "graphology";
import { bidirectional } from "graphology-shortest-path/unweighted";
import { isPicture } from "./pictures";

/** `picture` is Discord's code for a profile picture or server icon. */
export type Entry = { id: string; name: string; picture?: string };
export type Pair = [string, string];
export type ServerInfo = Record<
  string,
  Record<
    string,
    {
      is_friend: boolean;
      mutual_friends: string[];
      mutual_servers: string[];
    }
  >
>;
/** Picture codes by name, as a scan saves them beside its results. */
export type Pictures = {
  people: Record<string, string>;
  servers: Record<string, string>;
};
export interface Dataset {
  version: 1;
  people: Entry[];
  servers: Entry[];
  memberships: Pair[];
  friendships: Pair[];
  viewerId?: string;
  legacy?: boolean;
  serverInfo?: ServerInfo;
  pictures?: Pictures;
}
export type Entity = Entry & {
  kind: "person" | "server";
  index: number;
  people: Set<string>;
  servers: Set<string>;
};
export type Overlap = {
  a: Entity;
  b: Entity;
  shared: string[];
  similarity: number;
};

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function label(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= 512;
}
function entries(values: unknown, key: string) {
  check(Array.isArray(values), "Missing list of " + key + ".");
  const ids = new Set<string>();
  return values.map((v, i) => {
    check(
      object(v) && label(v.id) && label(v.name),
      "Invalid " + key + " entry " + (i + 1) + ". Use string IDs and names.",
    );
    check(!ids.has(v.id), "Duplicate ID in " + key + ": " + v.id);
    ids.add(v.id);
    return {
      id: v.id,
      name: v.name,
      ...(isPicture(v.picture) && { picture: v.picture }),
    };
  });
}
function pairs(values: unknown, key: string): Pair[] {
  check(Array.isArray(values), "Missing " + key + " array.");
  return values.map((v, i) => {
    check(
      Array.isArray(v) && v.length === 2 && label(v[0]) && label(v[1]),
      "Invalid " + key + " pair " + (i + 1) + ".",
    );
    return [v[0], v[1]];
  });
}

// Old exports use names as identity. Separate namespaces avoid mistaking a server for a person.
function legacyData(
  raw: Record<string, unknown>,
  pictures?: Pictures,
): Dataset {
  const picture = (kind: keyof Pictures, name: string) => {
    const all = pictures?.[kind];
    return all && Object.hasOwn(all, name) && isPicture(all[name])
      ? { picture: all[name] }
      : {};
  };
  const users = new Set<string>(),
    guilds = new Set<string>();
  const memberships: Pair[] = [],
    friendships: Pair[] = [];
  const viewer = "self";
  // Report only recorded rows, keeping inferred memberships in the graph.
  const serverInfo: ServerInfo = Object.create(null);
  const person = (name: string) => {
    users.add(name);
    return "name:" + name;
  };
  for (const [server, members] of Object.entries(raw)) {
    check(
      label(server) && object(members),
      "Open server_info.json or a Mutuals network file.",
    );
    guilds.add(server);
    serverInfo[server] = Object.create(null);
    for (const [name, details] of Object.entries(members)) {
      check(
        label(name) &&
          object(details) &&
          typeof details.is_friend === "boolean" &&
          Array.isArray(details.mutual_servers) &&
          Array.isArray(details.mutual_friends),
        "Invalid member in " +
          server +
          ". Choose server_info.json, not a summary file.",
      );
      const id = person(name);
      memberships.push([id, server]);
      if (details.is_friend) friendships.push([viewer, id]);
      for (const other of details.mutual_servers) {
        check(label(other), "Invalid shared server.");
        guilds.add(other);
        memberships.push([id, other]);
      }
      for (const friend of details.mutual_friends) {
        check(label(friend), "Invalid mutual friend.");
        const fid = person(friend);
        friendships.push([viewer, fid]);
        if (fid !== id) friendships.push([id, fid]);
      }
      serverInfo[server][name] = {
        is_friend: details.is_friend,
        mutual_friends: details.mutual_friends,
        mutual_servers: details.mutual_servers,
      };
    }
  }
  check(guilds.size, "This file contains no servers.");
  for (const id of guilds) memberships.push([viewer, id]);
  return {
    version: 1,
    viewerId: viewer,
    legacy: true,
    serverInfo,
    pictures,
    people: [
      { id: viewer, name: "You" },
      ...Array.from(users, (name) => ({
        id: "name:" + name,
        // Discord gives everyone with a modern username the number 0.
        name: name.replace(/#0$/, "") || name,
        ...picture("people", name),
      })),
    ],
    servers: Array.from(guilds, (name) => ({
      id: name,
      name,
      ...picture("servers", name),
    })),
    memberships,
    friendships,
  };
}

export function readData(input: unknown, pictures?: Pictures): Dataset {
  check(object(input), "Choose a JSON object containing a network.");
  if (typeof input.version !== "number") return legacyData(input, pictures);
  check(
    input.version === 1,
    "Unsupported file version. Expected Mutuals version 1.",
  );
  check(
    input.viewerId === undefined || label(input.viewerId),
    "Invalid viewer ID.",
  );
  return {
    version: 1,
    people: entries(input.people, "people"),
    servers: entries(input.servers, "servers"),
    memberships: pairs(input.memberships, "memberships"),
    friendships: pairs(input.friendships, "friendships"),
    viewerId: input.viewerId,
    legacy: input.legacy === true,
  };
}

export function common(a: Set<string>, b: Set<string>): string[] {
  if (a.size > b.size) return common(b, a);
  return [...a].filter((id) => b.has(id));
}

export function network(data: Dataset) {
  check(data.people.length + data.servers.length > 0, "This network is empty.");
  const graph = new UndirectedGraph({ allowSelfLoops: false });
  const nodes = new Map<string, Entity>();
  function group(values: Entry[], kind: Entity["kind"]) {
    return values.map(({ id, name, picture }, index) => {
      const node: Entity = {
        id: (kind === "person" ? "p:" : "s:") + id,
        kind,
        name,
        picture,
        index,
        people: new Set(),
        servers: new Set(),
      };
      graph.addNode(node.id);
      nodes.set(node.id, node);
      return node;
    });
  }
  const people = group(data.people, "person"),
    servers = group(data.servers, "server");
  const viewer = data.viewerId ? "p:" + data.viewerId : undefined;
  check(!viewer || nodes.has(viewer), "Unknown viewer ID.");
  const get = (id: string) => {
    const item = nodes.get(id);
    check(item, "Unknown ID in a relationship: " + id.slice(2));
    return item;
  };
  function connect(a: Entity, b: Entity) {
    check(a !== b, "A person cannot be their own friend.");
    if (graph.hasEdge(a.id, b.id)) return;
    graph.addEdge(a.id, b.id);
    a[b.kind === "person" ? "people" : "servers"].add(b.id);
    b.people.add(a.id);
  }
  for (const [p, s] of data.memberships) connect(get("p:" + p), get("s:" + s));
  for (const [a, b] of data.friendships) connect(get("p:" + a), get("p:" + b));

  // Build the server projection from actual memberships, never from name matches or friendships.
  const counts = new Map<string, Map<string, string[]>>();
  let pairCount = 0;
  for (const p of people) {
    if (p.id === viewer) continue;
    const ids = [...p.servers].sort();
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        check(
          ++pairCount <= 2_000_000,
          "Too many overlapping memberships. Import a smaller selection of servers.",
        );
        const a = ids[i],
          b = ids[j];
        if (!counts.has(a)) counts.set(a, new Map());
        const row = counts.get(a)!;
        if (!row.has(b)) row.set(b, []);
        row.get(b)!.push(p.id);
      }
  }
  const overlaps: Overlap[] = [];
  const size = (s: Entity) =>
    s.people.size - Number(!!viewer && s.people.has(viewer));
  for (const [id, row] of counts)
    for (const [other, shared] of row) {
      const a = get(id),
        b = get(other);
      overlaps.push({
        a,
        b,
        shared,
        similarity: shared.length / (size(a) + size(b) - shared.length),
      });
    }
  overlaps.sort(
    (a, b) => b.shared.length - a.shared.length || b.similarity - a.similarity,
  );
  let friendshipGraph: UndirectedGraph | undefined;
  let others: UndirectedGraph | undefined;
  function path(a: Entity, b: Entity, friendsOnly = false) {
    // You connect to everyone, so a path through you would say nothing.
    const mine = a.id === viewer || b.id === viewer;
    if (!friendsOnly) {
      if (!viewer || mine) return bidirectional(graph, a.id, b.id);
      if (!others) {
        others = graph.copy() as UndirectedGraph;
        others.dropNode(viewer);
      }
      return bidirectional(others, a.id, b.id);
    }
    if (a.kind !== "person" || b.kind !== "person") return null;
    if (!friendshipGraph) {
      friendshipGraph = new UndirectedGraph();
      for (const p of people) friendshipGraph.addNode(p.id);
      for (const p of people)
        for (const friend of p.people)
          if (p.id < friend && p.id !== viewer && friend !== viewer)
            friendshipGraph.addEdge(p.id, friend);
    }
    return bidirectional(friendshipGraph, a.id, b.id);
  }
  function compare(a: Entity, b: Entity, friendsOnly = false) {
    const shared = common(a.people, b.people).filter((id) => id !== viewer);
    const bothServers = a.kind === "server" && b.kind === "server";
    return {
      a,
      b,
      shared,
      servers: common(a.servers, b.servers),
      similarity:
        shared.length / Math.max(1, size(a) + size(b) - shared.length),
      path: path(a, b, friendsOnly),
      bothServers,
    };
  }
  return {
    data,
    graph,
    nodes,
    people,
    servers,
    viewer,
    get,
    overlaps,
    compare,
    size,
    path,
  };
}
export type Network = ReturnType<typeof network>;
export type Point = { x: number; y: number };
export type Positions = Record<string, Point>;
