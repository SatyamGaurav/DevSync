export function alignLines(before, after) {
  const oldLines = before.split('\n');
  const newLines = after.split('\n');
  const rows = [];
  let left = 0, right = 0;
  const emit = (oldIndex, newIndex, changed) => rows.push({
    oldNumber: oldIndex == null ? '' : oldIndex + 1,
    newNumber: newIndex == null ? '' : newIndex + 1,
    oldLine: oldIndex == null ? '' : oldLines[oldIndex],
    newLine: newIndex == null ? '' : newLines[newIndex],
    changed
  });

  // A moving lookahead avoids a quadratic diff on large, generated files.
  while (left < oldLines.length && right < newLines.length) {
    if (oldLines[left] === newLines[right]) {
      emit(left++, right++, false);
      continue;
    }
    let anchor = null;
    for (let distance = 1; distance <= 32 && !anchor; distance++) {
      for (let a = 0; a <= distance; a++) {
        const b = distance - a;
        if (left + a < oldLines.length && right + b < newLines.length &&
            oldLines[left + a] === newLines[right + b]) {
          anchor = [a, b];
          break;
        }
      }
    }
    const [deleted, added] = anchor || [1, 1];
    for (let offset = 0; offset < Math.max(deleted, added); offset++) {
      emit(offset < deleted ? left++ : null, offset < added ? right++ : null, true);
    }
  }
  while (left < oldLines.length) emit(left++, null, true);
  while (right < newLines.length) emit(null, right++, true);
  return rows;
}
