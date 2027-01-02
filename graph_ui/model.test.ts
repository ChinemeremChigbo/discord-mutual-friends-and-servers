import { describe, expect, it } from "vitest";
import { network, readData } from "./model";
import { demo } from "./demo";
import { memberReport, reportServers } from "./reports";
import example from "../examples/network.json";

describe("relationship model", () => {
  it("merges opposite friendships and repeated memberships without merging people or server names", () => {
    const net = network(
      readData({
        ...example,
        people: example.people.map((p) => ({ ...p, name: "Same name" })),
        servers: example.servers.map((s) => ({ ...s, name: "Same name" })),
        friendships: [...example.friendships, ["102", "101"]],
        memberships: [...example.memberships, ["102", "10"]],
      }),
    );
    expect(net.graph.order).toBe(5);
    expect(net.graph.size).toBe(6);
    expect(net.get("p:102").people.size).toBe(2);
    expect(net.overlaps[0].shared).toEqual(["p:102"]);
    expect(net.overlaps[0].similarity).toBeCloseTo(1 / 3);
  });
  it("does not treat shared membership as friendship", () => {
    const net = network(readData({ ...example, friendships: [] }));
    const c = net.compare(net.people[0], net.people[1]);
    expect(c.shared).toEqual([]);
    expect(c.servers).toEqual(["s:10"]);
    expect(c.path).toEqual(["p:101", "s:10", "p:102"]);
    expect(net.path(net.people[0], net.people[1], true)).toBeNull();
    const friends = network(readData(example));
    expect(friends.path(friends.people[0], friends.people[2], true)).toEqual([
      "p:101",
      "p:102",
      "p:103",
    ]);
  });
  it("finds the shortest path, without going through the viewer", () => {
    // You know everyone. a-b-c is the only way around you, and d has no other link.
    const people = ["you", "a", "b", "c", "d"].map((id) => ({ id, name: id }));
    const net = network(
      readData({
        version: 1,
        viewerId: "you",
        people,
        servers: [{ id: "x", name: "Club" }],
        memberships: [["a", "x"]],
        friendships: [
          ...["a", "b", "c", "d"].map((id) => ["you", id]),
          ["a", "b"],
          ["b", "c"],
        ],
      }),
    );
    const path = (a: string, b: string, friendsOnly?: boolean) =>
      net.path(net.get(a), net.get(b), friendsOnly);
    for (const friendsOnly of [false, true]) {
      expect(path("p:a", "p:c", friendsOnly)).toEqual(["p:a", "p:b", "p:c"]);
      expect(path("p:a", "p:d", friendsOnly)).toBeNull();
      expect(path("p:a", "p:a", friendsOnly)).toEqual(["p:a"]);
    }
    expect(path("p:c", "s:x")).toEqual(["p:c", "p:b", "p:a", "s:x"]);
    expect(path("p:c", "s:x", true)).toBeNull();
    // Someone can still ask how they reach you.
    expect(path("p:d", "p:you")).toEqual(["p:d", "p:you"]);
    expect(path("p:d", "p:you", true)).toBeNull();
  });
  it("handles disconnected graphs, arbitrary names, and unequal ID namespaces", () => {
    const net = network(
      readData({
        ...example,
        people: [...example.people, { id: "10", name: "__proto__" }],
      }),
    );
    expect(net.compare(net.get("s:10"), net.get("p:10")).path).toBeNull();
  });
  it("restores the viewer and de-duplicates the legacy output", () => {
    const a = {
      is_friend: true,
      mutual_servers: ["Two"],
      mutual_friends: ["B"],
    };
    const b = { is_friend: true, mutual_servers: [], mutual_friends: ["A"] };
    const net = network(readData({ One: { A: a, B: b }, Two: { A: a } }));
    expect(net.get("p:name:A").servers.size).toBe(2);
    expect(net.get("p:name:A").people.size).toBe(2);
    expect(net.get(net.viewer!).people.size).toBe(2);
    expect(net.overlaps[0].shared).toEqual(["p:name:A"]);
    expect(net.overlaps[0].similarity).toBe(0.5);
  });
  it("rejects invalid input and dangling IDs", () => {
    for (const value of [
      [],
      {},
      null,
      { One: ["A"] },
      { version: 3 },
      { ...example, people: [{ name: "x", id: 1 }] },
      { ...example, friendships: [["101", "missing"]] },
      { ...example, friendships: [["102", "102"]] },
    ]) {
      expect(() => network(readData(value))).toThrow();
    }
  });
  it("derives all demo totals", () => {
    const net = network(demo());
    expect(net.compare(net.servers[0], net.servers[1]).shared.length).toBe(4);
    // 52 people, and you.
    expect(net.people.length).toBe(53);
    expect(net.servers.length).toBe(6);
  });
});

describe("server member reports", () => {
  it("uses recorded members and relationships, even if graph links imply others", () => {
    const info = {
      Games: {
        Sky: {
          is_friend: true,
          mutual_friends: [],
          mutual_servers: ["Music", "Music", "Games"],
        },
        Alex: {
          is_friend: false,
          mutual_friends: ["Sam", "Sam"],
          mutual_servers: [],
        },
        Pat: {
          is_friend: false,
          mutual_friends: ["Sam", "Alex"],
          mutual_servers: ["Other"],
        },
      },
      Music: {},
    };
    const net = network(readData(info));
    const [games, music] = reportServers(net, false);
    expect([games.name, music.name]).toEqual(["Games", "Music"]);
    const names = (items: { name: string }[]) => items.map((i) => i.name);
    const rows = memberReport(net, games).map((row) => [
      row.person.name,
      row.friend,
      names(row.friends),
      names(row.servers),
    ]);
    expect(rows).toEqual([
      ["Sky", true, [], ["Music"]],
      ["Alex", false, ["Sam"], []],
      ["Pat", false, ["Sam", "Alex"], ["Other"]],
    ]);
    expect(memberReport(net, music)).toEqual([]);
  });
  it("uses the viewer's actual friends and memberships for versioned networks", () => {
    const net = network(readData({ ...example, viewerId: "101" }));
    const [elio, ...others] = memberReport(net, net.servers[0]);
    expect(others).toEqual([]);
    expect(elio.person.name).toBe("Elio");
    expect(elio.friend).toBe(true);
    expect(elio.servers).toEqual([]);
    const june = memberReport(net).find((row) => row.person.name === "June")!;
    expect(june.friend).toBe(false);
    expect(june.friends).toEqual([elio.person]);
    expect(reportServers(network(readData(example)), false)).toEqual([]);
  });
});
