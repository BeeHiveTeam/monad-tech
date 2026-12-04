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
  const countryStake = new Map();
  let activeStake = 0n;
  let mapped = 0,
    consensus = 0;
  const stakes = rows
    .map((row) => {
      const country = countryOf(row),
        key = cityKey(row);
      countries.set(country, (countries.get(country) || 0) + 1);
      const amount = wei(row.stake);
      const weight = row.member ? amount : 0n;
      countryStake.set(country,(countryStake.get(country) ?? 0n) + weight);
      activeStake += weight;
      if (row.member) consensus++;
      if (key && coords[key]) {
        if (!cities.has(key))
          cities.set(key, { key, name: row.city, country, coord: coords[key], count: 0, stake: 0n });
        cities.get(key).count++;
        cities.get(key).stake += weight;
        mapped++;
      }
      return { row, amount };
    })
    .sort((a, b) => (a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : a.row.id - b.row.id));
  const sum = (list) => list.reduce((n, x) => n + x.amount, 0n);
  return {
    activeStake, countryStake, countries,
    cities,
    mapped,
    consensus,
    stakes,
    totalStake: sum(stakes),
    topTen: sum(stakes.slice(0, 10)),
  };
}

// Nearby cities share a cell at world scale. Zooming splits the groups;
// the selected city stays independently identifiable at every scale.
export function clusterCities(cities, scale, selected, country, mode) {
  const groups = new Map();
  for (const city of cities) {
    if (mode === 'stake' && !city.stake) continue;
    const [lat, lon] = city.coord;
    const cell = scale >= 4 || city.key === selected ? city.key
      : [Math.floor((lon+180)*scale/9), Math.floor((83-lat)*scale/9),
         country === null || country === city.country].join(':');
    let group = groups.get(cell);
    if (!group) {
      group = {members: [], count: 0, stake: 0n, lat: 0, lon: 0};
      groups.set(cell, group);
    }
    group.members.push(city); group.count += city.count; group.stake += city.stake;
    group.lat += lat; group.lon += lon;
  }
  return [...groups.values()].map(g => g.members.length === 1 ? g.members[0] : ({
    key: '', name: g.members.length + ' cities', count: g.count, stake: g.stake,
    country: g.members[0].country, coord: [g.lat/g.members.length,g.lon/g.members.length], cluster: true,
  }));
}
