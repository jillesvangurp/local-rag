export function localeLabel(tag: string) {
  const region = tag.split('-').at(-1)!
  // Numeric regions (e.g. es-419) and language-wide filters have no single flag.
  if (!/^[A-Z]{2}$/.test(region) || region === 'ZZ') return tag
  return String.fromCodePoint(...[...region].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) + ' ' + tag
}
