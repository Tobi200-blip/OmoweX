/**
 * Fair duty rotation. Pure logic, so it can be tested without a database.
 * Everyone in the pool serves once before anyone serves a second time (fewest turns first, then who served longest ago).
 * Two people on the same day are chosen so the same pair is not repeated back to back where there is a choice.
 */
export type PoolMember = { id: string; name: string; turns: number; lastDate: string | null };
export type Slot = { date: string; userId: string };

export function generateRoster(pool: PoolMember[], dates: string[], perDay: number): Slot[] {
  const state = pool.map((p) => ({ ...p }));
  const out: Slot[] = [];
  let lastPair = "";
  for (const date of dates) {
    const picked: typeof state = [];
    for (let i = 0; i < Math.min(perDay, state.length); i++) {
      const candidates = state
        .filter((s) => !picked.includes(s))
        .sort((a, b) => a.turns - b.turns || (a.lastDate ?? "").localeCompare(b.lastDate ?? "") || a.name.localeCompare(b.name));
      picked.push(candidates[0]);
    }
    // avoid the same pair two days running when someone else is equally due
    const key = picked.map((p) => p.id).sort().join(",");
    if (picked.length > 1 && key === lastPair) {
      const sameTurns = state.filter((s) => !picked.includes(s) && s.turns === picked[picked.length - 1].turns);
      if (sameTurns[0]) picked[picked.length - 1] = sameTurns[0];
    }
    lastPair = picked.map((p) => p.id).sort().join(",");
    for (const p of picked) {
      p.turns++;
      p.lastDate = date;
      out.push({ date, userId: p.id });
    }
  }
  return out;
}
