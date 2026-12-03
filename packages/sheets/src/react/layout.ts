import type { SheetDimension } from "../model.js";

/** Sparse dimension overrides keep million-row sheets bounded in memory. */
export function dimensionLayout(count: number, defaultSize: number, dimensions: readonly SheetDimension[] = []) {
  const overrides = [...dimensions].sort((a, b) => a.index - b.index), sizes = new Map(overrides.map(item => [item.index, item.hidden ? 0 : item.size ?? defaultSize]));
  const prefix = [0]; for (const item of overrides) prefix.push(prefix.at(-1)! + (sizes.get(item.index)! - defaultSize));
  const offset = (index: number): number => {
    let low = 0, high = overrides.length;
    while (low < high) { const middle = Math.floor((low + high) / 2); if (overrides[middle]!.index < index) low = middle + 1; else high = middle; }
    return (index - 1) * defaultSize + prefix[low]!;
  };
  const size = (index: number) => sizes.get(index) ?? defaultSize;
  const at = (position: number): number => { let low = 1, high = count; while (low < high) { const middle = Math.floor((low + high) / 2); if (offset(middle) + size(middle) <= position) low = middle + 1; else high = middle; } return low; };
  const window = (start: number, limit: number) => { const indices: number[] = []; for (let index = Math.max(1, start); index <= count && indices.length < limit; index += 1) if (size(index) > 0) indices.push(index); return indices; };
  return { offset, size, at, window, total: offset(count + 1) };
}

export function mappedDimensionLayout(rows: readonly number[], defaultSize: number, dimensions: readonly SheetDimension[] = []) {
  const rank = new Map(rows.map((row, index) => [row, index + 1])), layout = dimensionLayout(rows.length, defaultSize, dimensions.flatMap(item => rank.has(item.index) ? [{ ...item, index: rank.get(item.index)! }] : []));
  const lower = (row: number): number => { let low = 0, high = rows.length; while (low < high) { const middle = Math.floor((low + high) / 2); if (rows[middle]! < row) low = middle + 1; else high = middle; } return low + 1; };
  return { offset: (row: number) => layout.offset(lower(row)), size: (row: number) => rank.has(row) ? layout.size(rank.get(row)!) : 0, at: (position: number) => rows[layout.at(position) - 1] ?? rows.at(-1) ?? 1, window: (start: number, limit: number) => layout.window(lower(start), limit).map(index => rows[index - 1]!), total: layout.total };
}
