/**
 * Highest total from pairing each row with a different column (the Hungarian algorithm). The
 * student's answer sets the matrix size, so trying every pairing could stall grading.
 */
export const bestPairing = (scores: number[][]): [number, number][] => {
  if (!scores[0]?.length) return [];
  const tall = scores.length > (scores[0]?.length ?? 0);
  const matrix = tall ? scores[0].map((_, column) => scores.map(row => row[column])) : scores;
  const columnCount = matrix[0]?.length ?? 0;
  const rowPotential = Array<number>(matrix.length + 1).fill(0);
  const columnPotential = Array<number>(columnCount + 1).fill(0);
  // Index 0 is a placeholder column holding the row currently being placed.
  const rowOfColumn = Array<number>(columnCount + 1).fill(0);
  const previousColumn = Array<number>(columnCount + 1).fill(0);

  for (let row = 1; row <= matrix.length; row++) {
    rowOfColumn[0] = row;
    let column = 0;
    const slack = Array<number>(columnCount + 1).fill(Infinity);
    const visited = Array<boolean>(columnCount + 1).fill(false);
    do {
      visited[column] = true;
      const currentRow = rowOfColumn[column];
      let delta = Infinity;
      let nextColumn = 0;
      for (let candidate = 1; candidate <= columnCount; candidate++) {
        if (visited[candidate]) continue;
        const cost = -matrix[currentRow - 1][candidate - 1] - rowPotential[currentRow] - columnPotential[candidate];
        if (cost < slack[candidate]) {
          slack[candidate] = cost;
          previousColumn[candidate] = column;
        }
        if (slack[candidate] < delta) {
          delta = slack[candidate];
          nextColumn = candidate;
        }
      }
      for (let candidate = 0; candidate <= columnCount; candidate++) {
        if (visited[candidate]) {
          rowPotential[rowOfColumn[candidate]] += delta;
          columnPotential[candidate] -= delta;
        } else {
          slack[candidate] -= delta;
        }
      }
      column = nextColumn;
    } while (rowOfColumn[column] !== 0);
    do {
      const previous = previousColumn[column];
      rowOfColumn[column] = rowOfColumn[previous];
      column = previous;
    } while (column !== 0);
  }

  const pairs: [number, number][] = [];
  for (let column = 1; column <= columnCount; column++) {
    const row = rowOfColumn[column];
    if (row > 0) pairs.push(tall ? [column - 1, row - 1] : [row - 1, column - 1]);
  }
  return pairs;
};
