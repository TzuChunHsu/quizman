/**
 * The rolling name plates of the turn games (極限攻防 and 逛三園). The plates hang on one belt: the lower window shows who
 * answers now, the upper one who is next. When the turn passes the belt moves down by one plate, so the next player
 * rolls into the lower window, the last one leaves below it and the one after comes in from above.
 */
export interface BeltPlate {
  /** the plate's place on the belt; it never changes, so a plate keeps its view while it rolls */
  k: number;
  id: string;
}
export interface Belt {
  /** which place stands in the lower window */
  at: number;
  plates: BeltPlate[];
}

export function startBelt(active: string, next: string | null): Belt {
  return { at: 0, plates: next ? plates([0, active], [1, next], [2, active]) : plates([0, active]) };
}

const plates = (...list: [number, string][]): BeltPlate[] => list.map(([k, id]) => ({ k, id }));

/** The belt after an update of the game; the same object when nothing on it changes. */
export function rollBelt(belt: Belt, active: string, next: string | null, after: string | null = null): Belt {
  const now = belt.plates.find((p) => p.k === belt.at)?.id;
  const at = now === active ? belt.at : belt.at + 1;
  const want: [number, string][] = [[at, active]];
  if (next) want.push([at + 1, next], [at + 2, after ?? active]);
  // the plate that just left stays until it is out of the window
  const left = now === active ? belt.plates.find((p) => p.k === at - 1) : { k: belt.at, id: now ?? active };
  const list = plates(...want);
  if (left) list.unshift(left);
  const same =
    at === belt.at && list.length === belt.plates.length && list.every((p, i) => belt.plates[i]!.id === p.id);
  return same ? belt : { at, plates: list };
}
