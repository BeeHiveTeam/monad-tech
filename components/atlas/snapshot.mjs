export const MAX_AGE = 20 * 60_000;

export function isCoordinate(lat, lon) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lon) && Math.abs(lon) <= 180;
}

export function validCities(cities) {
  return (
    cities &&
    typeof cities === 'object' &&
    !Array.isArray(cities) &&
    Object.entries(cities).every(
      ([key, point]) =>
        key.includes('|') &&
        Array.isArray(point) &&
        point.length === 2 &&
        isCoordinate(point[0], point[1])
    )
  );
}

// Validate the complete set used for display before admitting it to either cache.
export function validateSnapshot(data, network, now = Date.now()) {
  if (
    !data ||
    data.network !== network ||
    !Array.isArray(data.validators) ||
    !data.validators.length ||
    typeof data.stale !== 'boolean' ||
    typeof data.refreshFailed !== 'boolean'
  ) {
    throw Error('Invalid registry');
  }
  if (
    !Number.isSafeInteger(data.observedAt) ||
    !Number.isSafeInteger(data.publishedAt) ||
    data.observedAt <= 0 ||
    data.publishedAt < data.observedAt ||
    data.publishedAt > now + 60_000
  ) {
    throw Error('Invalid snapshot timestamps');
  }
  const ids = new Set();
  for (const row of data.validators) {
    if (
      !row ||
      !Number.isSafeInteger(row.id) ||
      row.id < 0 ||
      ids.has(row.id) ||
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      typeof row.address !== 'string' ||
      !/^0x[0-9a-f]{40}$/i.test(row.address) ||
      typeof row.member !== 'boolean' ||
      typeof row.stake !== 'string' ||
      !/^\d{1,78}(?:\.\d{1,18})?$/.test(row.stake) ||
      typeof row.status !== 'string' ||
      (row.vdp != null && typeof row.vdp !== 'boolean') ||
      (row.city != null && typeof row.city !== 'string') ||
      (row.country != null && typeof row.country !== 'string')
    ) {
      throw Error('Invalid validator in registry');
    }
    ids.add(row.id);
  }
  if (data.atlasCities != null && !validCities(data.atlasCities))
    throw Error('Invalid city coordinates');
  return data;
}

export function publicationOrder(a, b) {
  return a.observedAt - b.observedAt || a.publishedAt - b.publishedAt;
}
