// Standard squarify algorithm (Bruls, Huizing, van Wijk) — lays out
// rectangles sized by value while keeping aspect ratios close to square,
// rather than the long thin slivers a naive slice-and-dice layout produces.

export interface TreemapItem {
  id: string;
  value: number;
}

export interface TreemapRect<T extends TreemapItem> {
  item: T;
  x: number;
  y: number;
  w: number;
  h: number;
}

function worstAspect(areas: number[], side: number): number {
  const sum = areas.reduce((a, b) => a + b, 0);
  const max = Math.max(...areas);
  const min = Math.min(...areas);
  return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
}

export function squarify<T extends TreemapItem>(items: T[], x: number, y: number, w: number, h: number): TreemapRect<T>[] {
  const sorted = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  if (sorted.length === 0 || w <= 0 || h <= 0) return [];

  const results: TreemapRect<T>[] = [];
  let remaining = sorted;
  let rx = x;
  let ry = y;
  let rw = w;
  let rh = h;

  while (remaining.length > 0) {
    const shortSide = Math.min(rw, rh);
    const areaTotal = rw * rh;
    const valueTotal = remaining.reduce((s, i) => s + i.value, 0);
    const scale = areaTotal / valueTotal;

    let row: T[] = [remaining[0]];
    let rowAreas = [remaining[0].value * scale];
    let bestWorst = worstAspect(rowAreas, shortSide);
    let i = 1;
    while (i < remaining.length) {
      const testRow = [...row, remaining[i]];
      const testAreas = testRow.map((it) => it.value * scale);
      const testWorst = worstAspect(testAreas, shortSide);
      if (testWorst <= bestWorst) {
        row = testRow;
        rowAreas = testAreas;
        bestWorst = testWorst;
        i++;
      } else break;
    }

    const rowArea = rowAreas.reduce((a, b) => a + b, 0);
    if (rw >= rh) {
      const colW = rowArea / rh;
      let cy = ry;
      for (let k = 0; k < row.length; k++) {
        const itemH = rowAreas[k] / colW;
        results.push({ item: row[k], x: rx, y: cy, w: colW, h: itemH });
        cy += itemH;
      }
      rx += colW;
      rw -= colW;
    } else {
      const rowH = rowArea / rw;
      let cx = rx;
      for (let k = 0; k < row.length; k++) {
        const itemW = rowAreas[k] / rowH;
        results.push({ item: row[k], x: cx, y: ry, w: itemW, h: rowH });
        cx += itemW;
      }
      ry += rowH;
      rh -= rowH;
    }
    remaining = remaining.slice(row.length);
  }
  return results;
}
