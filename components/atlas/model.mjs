export const countryOf = (row) =>
  row.country === 'The Netherlands' ? 'Netherlands' : row.country || '';
export const cityKey = (row) => (row.city && countryOf(row) ? countryOf(row) + '|' + row.city : '');
export function matches(row, term) {
  const clean = term.trim().toLowerCase();
  if (!clean) return true;
  if (/^#?\d+$/.test(clean)) return String(row.id) === clean.replace('#', '');
  return [row.name, row.address].some((value) => value.toLowerCase().includes(clean));
}
export function wei(amount) {
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole) * 10n ** 18n + BigInt(fraction.padEnd(18, '0'));
}
export function percent(part, total) {
  return total ? Number((part * 1000n + total / 2n) / total) / 10 : 0;
}
export function summarize(rows, coords) {
  const countries = new Map(),
    cities = new Map();
  let mapped = 0,
    consensus = 0;
  const stakes = rows
    .map((row) => {
      const country = countryOf(row),
        key = cityKey(row);
      countries.set(country, (countries.get(country) || 0) + 1);
      if (row.member) consensus++;
      if (key && coords[key]) {
        if (!cities.has(key))
          cities.set(key, { key, name: row.city, country, coord: coords[key], count: 0 });
        cities.get(key).count++;
        mapped++;
      }
      return { row, amount: wei(row.stake) };
    })
    .sort((a, b) => (a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : a.row.id - b.row.id));
  const sum = (list) => list.reduce((n, x) => n + x.amount, 0n);
  return {
    countries,
    cities,
    mapped,
    consensus,
    stakes,
    totalStake: sum(stakes),
    topTen: sum(stakes.slice(0, 10)),
  };
}
