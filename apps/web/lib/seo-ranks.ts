import { totals } from "./seo-center";
export type RankRow = [string, string, string, string, number, number, number, string | null];
export type RankData = { start: string; end: string; rows: RankRow[] };
export type Change = { day: string; note: string };
export function shift(day: string, n: number) {
  return new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
}
export function measures(rows: RankRow[]) {
  return totals(
    rows.map(([key, , , , clicks, impressions, position]) => ({
      key,
      clicks,
      impressions,
      position,
    })),
  );
}
export function segment(rows: RankRow[], country: string, device: string) {
  return rows.filter(
    (r) =>
      (!device || r[3] === device) &&
      (!country || (country === "other" ? r[2] !== "irn" : r[2] === country)),
  );
}
export function rankSummary(
  rows: RankRow[],
  end: string,
  country: string,
  device: string,
  size: number,
  event?: string,
) {
  const first = event ? shift(event, -size) : shift(end, 1 - size * 2);
  const second = event ? shift(event, 1) : shift(end, 1 - size);
  const last = event ? shift(event, size) : end;
  const grouped = new Map<string, RankRow[]>();
  for (const row of segment(rows, country, device)) {
    if (row[7] !== null || row[0] < first || row[0] > last || row[0] === event) continue;
    const group = grouped.get(row[1]) ?? [];
    group.push(row);
    grouped.set(row[1], group);
  }
  return new Map(
    Array.from(grouped, ([term, list]) => {
      const before = measures(list.filter((r) => r[0] < second));
      const after = measures(list.filter((r) => r[0] >= second));
      const change =
        before.impressions && after.impressions ? after.position - before.position : null;
      return [term, { before, after, change }] as const;
    }),
  );
}
