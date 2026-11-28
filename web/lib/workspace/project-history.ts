// A saved history can accumulate moves from many individually entered algorithms.
export function validHistoryRange(history: unknown, cursor: number) {
  return Array.isArray(history) && history.length <= 200_000 &&
    Number.isInteger(cursor) && cursor >= 0 && cursor <= history.length;
}
