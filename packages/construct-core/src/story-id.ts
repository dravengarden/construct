// Stable names and ids of Stories. Links and pictures are keyed by them, so a
// change here breaks saved URLs.
const separators = /[ ’–—―′¿'`~!@#$%^&*()_|+\-=?;:'",.<>{}[\]\\/]/gi;
function slug(value: string) {
  const result = value.toLowerCase().replace(separators, '-').replace(/-+/g, '-').replace(/^-+/, '').replace(/-+$/, '');
  if (!result) throw new Error(`Invalid Story title or name: ${JSON.stringify(value)}`);
  return result;
}
// `NoMatches` -> `No Matches`, `Level2` -> `Level 2`, `HTTPError` -> `HTTP Error`.
export function storyName(exported: string) {
  return exported
    .replace(/_/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\./g, ' ')
    .replace(
      /([^\n])([A-Z])([a-z])/g,
      (_, before: string, upper: string, lower: string) => `${before} ${upper}${lower}`,
    )
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-z])([0-9])/gi, '$1 $2')
    .replace(/([0-9])([a-z])/gi, '$1 $2')
    .replace(/(\s|^)(\w)/g, (_, space: string, letter: string) => `${space}${letter.toUpperCase()}`)
    .replace(/ +/g, ' ')
    .trim();
}
export function storyId(title: string, exported: string) {
  return `${slug(title)}--${slug(storyName(exported))}`;
}
