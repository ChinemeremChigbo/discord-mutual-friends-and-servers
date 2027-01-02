import { common, type Entity, type Network } from "./model";

export function reportServers(net: Network, sample: boolean) {
  const raw = net.data.serverInfo;
  if (raw) return Object.keys(raw).map((name) => net.get("s:" + name));
  return net.viewer || sample ? net.servers : [];
}

export type Member = {
  person: Entity;
  friend: boolean;
  friends: Entity[];
  servers: Entity[];
};

/** What you share with each person in one server, or in every server. */
export function memberReport(net: Network, server?: Entity): Member[] {
  const raw = server && net.data.serverInfo?.[server.name];
  // Use the recorded rows for one server, as the graph also holds inferred members.
  if (raw)
    return Object.entries(raw).map(([name, details]) => ({
      person: net.get("p:name:" + name),
      friend: details.is_friend,
      friends: [...new Set(details.mutual_friends)].map((n) =>
        net.get("p:name:" + n),
      ),
      servers: [...new Set(details.mutual_servers)]
        .filter((s) => s !== server.name)
        .map((s) => net.get("s:" + s)),
    }));
  const viewer = net.viewer ? net.get(net.viewer) : undefined;
  const all = server ? [...server.people].map(net.get) : net.people;
  // Without a viewer, show each person's own friends and servers instead.
  return all
    .filter((person) => person !== viewer)
    .map((person) => ({
      person,
      friend: !!viewer?.people.has(person.id),
      friends: (viewer
        ? common(viewer.people, person.people)
        : [...person.people]
      ).map(net.get),
      servers: (viewer
        ? common(viewer.servers, person.servers)
        : [...person.servers]
      )
        .filter((id) => id !== server?.id)
        .map(net.get),
    }));
}
