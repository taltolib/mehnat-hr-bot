/** Logins made from employee names, surname first: "Amonov Jahongir" → "amonovjahongir". */

const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 's', ч: 'ch', ш: 'sh',
  щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h',
};

function slug(word: string): string {
  return [...word.toLowerCase().normalize('NFKD')]
    .map((ch) => CYR[ch] ?? ch)
    .join('')
    .replace(/[^a-z0-9]/g, '');
}

/** A free login for the name; taken() says which ones exist already. */
export function usernameFor(lastName: string, firstName: string, taken: (u: string) => boolean): string {
  const last = slug(lastName === '—' ? '' : lastName);
  const first = slug(firstName.split(/\s+/)[0] ?? '');
  let base = `${last}${first}`.slice(0, 28) || 'xodim';
  if (base.length < 3) base = `${base}xodim`;
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const u = `${base}${n}`;
    if (!taken(u)) return u;
  }
}
