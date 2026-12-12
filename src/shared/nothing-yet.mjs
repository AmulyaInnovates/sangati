// A read that finds nothing says so, and names the call that puts the first row
// in. An empty list on its own leaves a caller guessing whether the area is
// empty, the filter was too narrow, or something broke.

export function nothingYet(what, add) {
  const tail = add.trim().endsWith('.')
    ? add.trim()
    : `Adding the first one is a separate call, ${add}, and it stops for one yes.`;
  return `Nothing is on file yet for ${what}. ${tail}`;
}
