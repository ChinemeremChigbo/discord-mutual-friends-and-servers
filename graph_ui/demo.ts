import type { Dataset, Pair } from "./model";

// A fictional network with stable IDs independent of display names.
export function demo(): Dataset {
  const names = [
    "Game Night",
    "Photo Club",
    "Trail Crew",
    "The Studio",
    "Vinyl Club",
    "Design Lab",
  ];
  const people = [
    "Maya",
    "Jules",
    "Noor",
    "Finn",
    "Wren",
    "Inez",
    "Liv",
    "Ben",
    "Zuri",
    "Arlo",
    "Kai",
    "Tess",
    "Ada",
    "Lena",
    "Owen",
    "Sage",
    "Jo",
    "Indra",
    "River",
    "Emil",
    "Ari",
    "Bea",
    "Kit",
    "Alex",
    "Mina",
    "Theo",
    "Cora",
    "Jamie",
    "Serena",
    "Ash",
    "Morgan",
    "Sam",
    "Dev",
    "Lou",
    "Max",
    "Imani",
    "Ezra",
    "Leah",
    "Cleo",
    "Jin",
    "Liam",
    "Jordan",
    "Mae",
    "Nia",
    "Leo",
    "Luca",
    "Eli",
    "Remy",
    "Bella",
    "Bo",
    "Gray",
    "Erin",
  ];
  // Who belongs to each server, by position in the list above.
  const groups = [
    [0, 1, 2, 3, 5, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22],
    [0, 1, 2, 6, 7, 8, 9, 14, 23, 24, 25, 26, 27, 28, 29, 30, 31],
    [0, 3, 4, 13, 23, 24, 32, 33, 34, 35, 36],
    [6, 7, 8, 9, 10, 11, 25, 37, 38, 39, 40, 41, 42],
    [9, 10, 11, 12, 37, 38, 43, 44, 45, 46],
    [26, 27, 28, 32, 33, 43, 44, 47, 48, 49, 50, 51],
  ];
  // Your friends, and the people in the network who are also friends with them.
  const friends: Record<number, number[]> = {
    0: [1, 2, 3, 6, 14, 15, 16, 23, 24, 27],
    2: [1, 5, 9, 14, 17, 18, 19, 25, 29],
    3: [4, 13, 20, 21, 32, 34],
    4: [13, 33, 35, 36],
    9: [8, 10, 12, 25, 30, 31, 38, 40, 45],
    11: [10, 12, 37, 39, 41, 42, 46],
    26: [7, 27, 28, 29, 47, 48],
    33: [32, 43, 44, 49, 50, 51],
    44: [12, 43, 45, 46, 51],
  };
  const you = "you";
  const friendships: Pair[] = Object.entries(friends).flatMap(
    ([friend, others]) => [
      [you, friend] as Pair,
      ...others.map((other): Pair => [friend, String(other)]),
    ],
  );
  return {
    version: 1,
    viewerId: you,
    people: [
      { id: you, name: "You" },
      ...people.map((name, i) => ({
        id: String(i),
        name,
        picture: "demo/p" + i,
      })),
    ],
    servers: names.map((name, i) => ({
      id: String(i),
      name,
      picture: "demo/s" + i,
    })),
    friendships,
    memberships: groups.flatMap((group, i) => [
      [you, String(i)] as Pair,
      ...group.map((id): Pair => [String(id), String(i)]),
    ]),
  };
}
