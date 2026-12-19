// lib/slug.js
// Constituency name -> URL slug, shared by the static /scorecard/<slug>/ pages
// (scripts/build-constituency-pages.js) and the /s/mp/<slug> share links
// (functions/s/). share-cards.js carries a browser copy; keep the two in step.
// Diacritics are stripped (not transliterated beyond that), so e.g.
// "Ynys Môn" -> "ynys-mon".
export function slugify(name) {
  return String(name ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/'/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
