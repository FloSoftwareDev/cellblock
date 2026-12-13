// Inside the houses: one room layout per kind of property (public.properties), w x h floor tiles with walls round
// them and the front door in the middle of the bottom wall. Furniture is solid; the bed and the stash can be used.

export const INTERIORS = {
  shack: {
    w: 6, h: 5, floor: "#7a6249", wall: "#5a4a3a",
    furniture: [
      { kind: "bed", x: 0, y: 0, w: 1, h: 2 },
      { kind: "stove", x: 2, y: 0 },
      { kind: "stash", x: 5, y: 0, look: "crate" },
      { kind: "rug", x: 2, y: 2, w: 2, h: 2 },
    ],
  },
  starter: {
    w: 8, h: 6, floor: "#9a7b58", wall: "#6c6458",
    furniture: [
      { kind: "bed", x: 0, y: 0, w: 2, h: 2 },
      { kind: "kitchen", x: 4, y: 0, w: 3, h: 1 },
      { kind: "stash", x: 7, y: 0, look: "chest" },
      { kind: "sofa", x: 0, y: 4, w: 2, h: 1 },
      { kind: "table", x: 4, y: 3, w: 2, h: 1 },
      { kind: "plant", x: 7, y: 5 },
      { kind: "rug", x: 3, y: 2, w: 4, h: 3 },
    ],
  },
  family: {
    w: 10, h: 7, floor: "#a8865e", wall: "#5f6e66",
    furniture: [
      { kind: "bed", x: 0, y: 0, w: 2, h: 2 },
      { kind: "bed", x: 3, y: 0, w: 1, h: 2 },
      { kind: "kitchen", x: 6, y: 0, w: 3, h: 1 },
      { kind: "stash", x: 9, y: 0, look: "chest" },
      { kind: "table", x: 6, y: 3, w: 3, h: 1 },
      { kind: "sofa", x: 0, y: 5, w: 3, h: 1 },
      { kind: "tv", x: 1, y: 3, w: 2, h: 1 },
      { kind: "plant", x: 9, y: 6 },
      { kind: "rug", x: 0, y: 3, w: 4, h: 3 },
    ],
  },
  duplex: {
    w: 10, h: 7, floor: "#8d7a63", wall: "#6a5e70",
    furniture: [
      { kind: "bed", x: 0, y: 0, w: 2, h: 2 },
      { kind: "shelf", x: 3, y: 0, w: 2, h: 1 },
      { kind: "kitchen", x: 6, y: 0, w: 3, h: 1 },
      { kind: "stash", x: 9, y: 0, look: "safe" },
      { kind: "table", x: 6, y: 3, w: 2, h: 2 },
      { kind: "sofa", x: 0, y: 5, w: 3, h: 1 },
      { kind: "tv", x: 0, y: 3, w: 2, h: 1 },
      { kind: "plant", x: 9, y: 6 },
      { kind: "plant", x: 4, y: 6 },
    ],
  },
  apartments: {
    w: 12, h: 8, floor: "#6e7a7e", wall: "#4e585c",
    furniture: [
      { kind: "bed", x: 0, y: 0, w: 2, h: 2 },
      { kind: "shelf", x: 3, y: 0, w: 3, h: 1 },
      { kind: "kitchen", x: 7, y: 0, w: 4, h: 1 },
      { kind: "stash", x: 11, y: 0, look: "safe" },
      { kind: "table", x: 7, y: 3, w: 3, h: 2 },
      { kind: "sofa", x: 0, y: 6, w: 3, h: 1 },
      { kind: "tv", x: 0, y: 4, w: 2, h: 1 },
      { kind: "desk", x: 9, y: 7, w: 3, h: 1 },
      { kind: "plant", x: 4, y: 7 },
      { kind: "rug", x: 0, y: 3, w: 5, h: 3 },
    ],
  },
  beach: {
    w: 12, h: 8, floor: "#c9b48a", wall: "#7fa0a8",
    furniture: [
      { kind: "bed", x: 0, y: 0, w: 2, h: 2 },
      { kind: "surfboard", x: 3, y: 0, w: 1, h: 2 },
      { kind: "kitchen", x: 7, y: 0, w: 4, h: 1 },
      { kind: "stash", x: 11, y: 0, look: "chest" },
      { kind: "sofa", x: 0, y: 6, w: 3, h: 1 },
      { kind: "table", x: 7, y: 4, w: 2, h: 2 },
      { kind: "plant", x: 11, y: 7 },
      { kind: "plant", x: 0, y: 3 },
      { kind: "rug", x: 2, y: 3, w: 4, h: 3 },
    ],
  },
  mansion: {
    w: 14, h: 9, floor: "#5b3f33", wall: "#3c4a42",
    furniture: [
      { kind: "bed", x: 0, y: 0, w: 2, h: 2 },
      { kind: "shelf", x: 3, y: 0, w: 4, h: 1 },
      { kind: "piano", x: 9, y: 0, w: 2, h: 2 },
      { kind: "stash", x: 13, y: 0, look: "safe" },
      { kind: "pool-table", x: 8, y: 4, w: 3, h: 2 },
      { kind: "sofa", x: 0, y: 7, w: 3, h: 1 },
      { kind: "sofa", x: 0, y: 4, w: 1, h: 2 },
      { kind: "tv", x: 3, y: 4, w: 2, h: 1 },
      { kind: "plant", x: 13, y: 8 },
      { kind: "plant", x: 0, y: 3 },
      { kind: "rug", x: 1, y: 3, w: 5, h: 4 },
    ],
  },
  tower: {
    w: 14, h: 9, floor: "#4a5258", wall: "#2f363b",
    furniture: [
      { kind: "bed", x: 0, y: 0, w: 2, h: 2 },
      { kind: "shelf", x: 3, y: 0, w: 4, h: 1 },
      { kind: "desk", x: 9, y: 1, w: 3, h: 1 },
      { kind: "stash", x: 13, y: 0, look: "safe" },
      { kind: "table", x: 8, y: 5, w: 4, h: 2 },
      { kind: "sofa", x: 0, y: 7, w: 3, h: 1 },
      { kind: "tv", x: 0, y: 4, w: 2, h: 1 },
      { kind: "plant", x: 13, y: 8 },
      { kind: "plant", x: 7, y: 0 },
      { kind: "rug", x: 0, y: 3, w: 5, h: 3 },
    ],
  },
};

// Flat furniture you can walk over.
export const FLAT = new Set(["rug"]);

export const USES = {
  bed: { label: "Bed", verb: "Take a nap" },
  stash: { label: "Stash", verb: "Open the stash" },
  door: { label: "Front door", verb: "Go outside" },
};

// Can you stand on this tile? The door tile in the bottom wall counts.
export function walkable(room, x, y) {
  const door = x === Math.floor(room.w / 2) && y === room.h;
  if (!door && (x < 0 || y < 0 || x >= room.w || y >= room.h)) return false;
  return !room.furniture.some((f) => !FLAT.has(f.kind) && x >= f.x && x < f.x + (f.w ?? 1) && y >= f.y && y < f.y + (f.h ?? 1));
}

// The usable piece next to (x, y): the bed, the stash, or the door when you're on or by it.
export function useAt(room, x, y) {
  if (x === Math.floor(room.w / 2) && y >= room.h - 1) return { ...USES.door, kind: "door" };
  for (const f of room.furniture) {
    if (!USES[f.kind]) continue;
    const dx = Math.max(f.x - x, 0, x - (f.x + (f.w ?? 1) - 1));
    const dy = Math.max(f.y - y, 0, y - (f.y + (f.h ?? 1) - 1));
    if (dx + dy === 1) return { ...USES[f.kind], kind: f.kind };
  }
  return null;
}
