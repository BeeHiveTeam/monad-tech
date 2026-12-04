import { countryOf, cityKey, matches, wei, percent, summarize } from './model.mjs';
import { createMap } from './map.js';
import { MAX_AGE, publicationOrder, validCities, validateSnapshot } from './snapshot.mjs';

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'onClick') node.onclick = v;
    else node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}
const glyphs = {
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  layers: '<path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  chart: '<path d="M3 20h18M6 17v-6m6 6V5m6 12V8"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
  fit: '<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>',
};
export function startAtlas(root, initialNetwork) {
  const lifetime = new AbortController();
  const $ = (id) => root.querySelector('#' + id);
  root.querySelectorAll('[data-icon]').forEach((icon) => {
    icon.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true">' + glyphs[icon.dataset.icon] + '</svg>';
  });
  const params = new URLSearchParams(location.search);
  let network = initialNetwork,
    query = params.get('q') || '',
    picked = null,
    chosenCity = '',
    chosenCountry = null,
    savedOnly = false;
  let snap = null,
    summary = null,
    sequence = 0,
    refreshError = false,
    activeRequest;
  let baseCities = null,
    geoRequest = null,
    geoFailed = false;
  const previous = new Map(),
    selections = new Map();
  const legacyStarsKey = 'monad-atlas-saved-v1';
  const starPrefix = 'monad-atlas-star-v2:';
  function readStars() {
    const values = { mainnet: new Set(), testnet: new Set() };
    try {
      let legacy;
      try {
        legacy = JSON.parse(localStorage.getItem(legacyStarsKey));
      } catch {}
      for (const net of Object.keys(values)) {
        if (Array.isArray(legacy?.[net]))
          values[net] = new Set(legacy[net].filter(Number.isSafeInteger));
      }
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(starPrefix)) continue;
        const [net, id] = key.slice(starPrefix.length).split(':');
        if (!Object.hasOwn(values, net) || !/^\d+$/.test(id)) continue;
        if (localStorage.getItem(key) === '1') values[net].add(Number(id));
        else values[net].delete(Number(id));
      }
    } catch {
      /* Storage can be unavailable in private browsing. */
    }
    return values;
  }
  let stars = readStars();
  const savedIds = () => stars[network];
  window.addEventListener(
    'storage',
    (event) => {
      if (!event.key || event.key === legacyStarsKey || event.key.startsWith(starPrefix)) {
        stars = readStars();
        render();
      }
    },
    { signal: lifetime.signal }
  );
  const regUrl = (id) => '/validators/registry?' + new URLSearchParams({ network, q: '#' + id });
  const fmt = new Intl.NumberFormat('en-US');
  const amount = (value) => fmt.format(wei(value) / 10n ** 18n);
  function updateUrl() {
    const u = new URL(location.href);
    u.searchParams.set('network', network);
    if (query) u.searchParams.set('q', query);
    else u.searchParams.delete('q');
    history.replaceState(null, '', u);
  }
  function clearGeo() {
    chosenCity = '';
    chosenCountry = null;
  }
  let geoMetric = 'count';
  const map = createMap(root, chooseCity, lifetime.signal);
  function chooseCity(key) {
    chosenCity = key;
    chosenCountry = null;
    savedOnly = false;
    query = '';
    $('query').value = '';
    picked = null;
    updateUrl();
    render();
    if (key) map.reveal(key);
  }
  function chooseCountry(c) {
    chosenCountry = c;
    chosenCity = '';
    savedOnly = false;
    query = '';
    $('query').value = '';
    picked = null;
    updateUrl();
    render();
  }
  function selectRow(row, fromChart = false) {
    if (fromChart) {
      clearGeo();
      savedOnly = false;
      query = '';
      $('query').value = '';
      updateUrl();
    }
    picked = row.id;
    selections.set(network, row.id);
    render();
    if (fromChart) $('explorer').scrollIntoView({ block: 'nearest' });
  }
  function toggleSave(id) {
    const ids = savedIds(),
      save = !ids.has(id);
    if (save) ids.add(id);
    else ids.delete(id);
    // One key per validator avoids read-modify-write races, including between networks.
    // A zero overrides a favorite saved by the previous version.
    try {
      localStorage.setItem(starPrefix + network + ':' + id, save ? '1' : '0');
    } catch {}
    render();
  }
  function card(row) {
    const saved = savedIds().has(row.id),
      isBee = network === 'testnet' && row.id === 279 && row.name.toLowerCase() === 'beehive';
    const avatar = el(
      'span',
      { class: 'avatar', 'aria-hidden': 'true' },
      isBee ? el('img', { src: '/atlas/bee.svg', alt: '' }) : row.name.slice(0, 1).toUpperCase()
    );
    const identity = el(
      'div',
      { class: 'identity' },
      avatar,
      el(
        'div',
        { class: 'who' },
        el('strong', {}, row.name),
        el(
          'span',
          { class: 'sub' },
          '#' +
            row.id +
            ' · ' +
            ([row.city, countryOf(row)].filter(Boolean).join(', ') || 'Location unreported')
        )
      ),
      el(
        'button',
        {
          class: 'star',
          'data-focus': 'star-' + row.id,
          'aria-label': (saved ? 'Unsave ' : 'Save ') + row.name,
          'aria-pressed': String(saved),
          onClick: () => toggleSave(row.id),
        },
        saved ? '★' : '☆'
      )
    );
    const currentStatus = ['green', 'red', 'amber', 'dark'].includes(row.status)
      ? row.status
      : 'unknown';
    const details = el(
      'div',
      { class: 'meta' },
      el('span', { class: 'status ' + currentStatus }, 'Compliance: ' + currentStatus),
      el('span', {}, row.member ? 'In consensus' : 'Outside consensus')
    );
    if (row.vdp === true) details.append(el('span', {}, 'VDP'));
    return el(
      'article',
      { class: 'validator-card' },
      identity,
      details,
      el(
        'div',
        { class: 'card-bottom' },
        el(
          'div',
          {},
          el('small', {}, 'Registry stake'),
          el('b', { title: row.stake + ' MON' }, amount(row.stake) + ' MON')
        ),
        el('a', { href: regUrl(row.id), 'data-focus': 'registry-' + row.id }, 'Registry card')
      )
    );
  }
  function bar(label, value, width, action, klass = '', focusId = label) {
    const btn = el(
      'button',
      {
        class: 'bar-row ' + klass,
        'data-focus': klass + '-bar-' + focusId,
        onClick: action,
        title: label + ' · ' + value,
      },
      el('span', { class: 'name' }, label),
      el('span', { class: 'bar-track', 'aria-hidden': 'true' }, el('span', { class: 'bar-fill' })),
      el('strong', {}, value)
    );
    btn.querySelector('.bar-fill').style.width = Math.max(0, Math.min(100, width)) + '%';
    return btn;
  }
  function drawCharts() {
    const countries = [...summary.countries.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    );
    const weighted = geoMetric === 'stake';
    const distribution = countries.map(([country,count]) => ({
      country, count, share: weighted ? percent(summary.countryStake.get(country),summary.activeStake)
        : count / snap.validators.length * 100
    })).sort((a,b) => b.share-a.share || a.country.localeCompare(b.country));
    const unknown = distribution.find(r => !r.country) ?? {country:'',count:0,share:0};
    const shown = [...distribution.filter(r => r.country).slice(0,5), unknown];
    $('geo-unit').textContent = weighted ? 'Share of active stake' : 'Share of registered IDs';
    $('country-bars').replaceChildren(...shown.map(r =>
      bar(r.country || 'Country unknown', (weighted ? '' : r.count + ' · ') + (weighted && !summary.activeStake ? '—' : r.share.toFixed(1)+'%'), r.share, () => {
        chooseCountry(r.country); $('explorer').scrollIntoView({block:'nearest'});
      }, '', r.country || 'unknown')));
    $('country').replaceChildren(
      new Option('All countries', 'all'),
      ...countries
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([c, n]) => new Option((c || 'Country unreported') + ' · ' + n, 'c:' + c))
    );
    $('place').replaceChildren(
      new Option('All cities', ''),
      ...[...summary.cities.values()]
        .sort((a, b) => a.name.localeCompare(b.name) || a.country.localeCompare(b.country))
        .map((c) => new Option(c.name + ', ' + c.country + ' · ' + c.count, c.key))
    );
    const top = summary.stakes.slice(0, 4);
    $('share').textContent = summary.totalStake
      ? percent(summary.topTen, summary.totalStake).toFixed(1) + '%'
      : '—';
    $('stake-bars').replaceChildren(
      ...top.map(({ row, amount: value }) =>
        bar(
          row.name,
          percent(value, summary.totalStake).toFixed(1) + '%',
          percent(value, top[0].amount),
          () => selectRow(row, true),
          'stake',
          row.id
        )
      )
    );
  }
  function freshness() {
    if (!snap) return;
    const stale =
      snap.stale ||
      snap.archived ||
      snap.refreshFailed ||
      refreshError ||
      Date.now() - snap.observedAt > MAX_AGE;
    $('fresh').textContent = stale ? 'Last snapshot' : 'Live registry';
    $('fresh').classList.toggle('warn', Boolean(stale));
    const iso = new Date(snap.observedAt).toISOString();
    $('stamp').dateTime = iso;
    $('stamp').textContent = iso.slice(0, 10) + ' · ' + iso.slice(11, 19) + ' UTC';
    $('stamp').title = iso;
    $('notice').hidden = !stale;
    if (stale)
      $('notice').textContent =
        (snap.archived ? 'Showing the bundled registry snapshot. ' : 'Showing the last observation. ') +
        (refreshError || snap.refreshFailed || snap.archived
          ? 'The registry could not be refreshed.'
          : 'The source snapshot is more than 20 minutes old.');
  }
  function render(redrawCharts = false) {
    const ids = savedIds(),
      previousFocus = document.activeElement?.dataset.focus;
    if (snap && redrawCharts) drawCharts();
    const listScroll = $('results').scrollTop;
    $('all').setAttribute('aria-pressed', String(!savedOnly));
    $('saved').setAttribute('aria-pressed', String(savedOnly));
    $('saved-count').textContent = String(ids.size);
    $('filter').replaceChildren();
    if (!snap) {
      for (const id of ['total', 'consensus', 'countries', 'coverage', 'coverage-pct', 'share']) $(id).textContent = '—';
      for (const id of [
        'country-bars',
        'stake-bars',
        'card',
        'results',
        'result-count',
        'stamp',
        'geo-note',
      ])
        $(id).replaceChildren();
      $('country').replaceChildren(new Option('All countries', 'all'));
      $('place').replaceChildren(new Option('All cities', ''));
      map.update([], '', null);
      $('fresh').textContent = refreshError ? 'Unavailable' : 'Connecting';
      $('fresh').classList.toggle('warn', refreshError);
      $('notice').hidden = !refreshError;
      if (refreshError) $('notice').textContent = 'Registry unavailable. Retrying automatically.';
      return;
    }
    freshness();
    $('total').textContent = snap.validators.length;
    $('consensus').textContent = summary.consensus;
    $('countries').textContent = summary.countries.size - Number(summary.countries.has(''));
    $('coverage').textContent = baseCities || snap.atlasCities ? summary.mapped : '—';
    $('coverage-pct').textContent = (baseCities || snap.atlasCities) && snap.validators.length ? (summary.mapped / snap.validators.length * 100).toFixed(1) + '% of ' + snap.validators.length + ' IDs' : '—';
    $('geo-note').textContent =
      baseCities || snap.atlasCities
        ? snap.validators.length - summary.mapped + ' without mapped coordinates · ' + (geoMetric === 'stake' ? 'Circle size: registry stake of consensus members' : 'Circle size: validator count')
        : geoFailed
        ? 'Map coordinates unavailable. Retrying automatically.'
        : 'Loading map coordinates…';
    $('country').value = chosenCountry === null ? 'all' : 'c:' + chosenCountry;
    $('place').value = chosenCity;
    if (chosenCity || chosenCountry !== null) {
      const text = chosenCity ? chosenCity.split('|')[1] : chosenCountry || 'Country unreported';
      $('filter').append(
        el(
          'button',
          {
            class: 'filter-tag',
            'data-focus': 'filter',
            'aria-label': 'Clear ' + text + ' filter',
            onClick: () => {
              clearGeo();
              render();
            },
          },
          text + ' ×'
        )
      );
    }
    const visible = snap.validators.filter(
      (row) =>
        (!savedOnly || ids.has(row.id)) &&
        (!chosenCity || cityKey(row) === chosenCity) &&
        (chosenCountry === null || countryOf(row) === chosenCountry) &&
        matches(row, query)
    );
    const preferred = selections.get(network) ?? (network === 'testnet' ? 279 : null);
    const selected =
      visible.find((v) => v.id === picked) || visible.find((v) => v.id === preferred) || visible[0];
    picked = selected?.id ?? null;
    map.update(summary.cities, chosenCity || (selected ? cityKey(selected) : ''), chosenCountry, geoMetric);
    $('card').replaceChildren(...(selected ? [card(selected)] : []));
    $('result-count').textContent =
      fmt.format(visible.length) + ' ' + (visible.length === 1 ? 'match' : 'matches');
    $('results').replaceChildren(
      ...visible.map((row) =>
        el(
          'button',
          {
            class: 'result',
            'data-focus': 'row-' + row.id,
            'data-id': row.id,
            'aria-current': String(row.id === picked),
            onClick: () => selectRow(row),
          },
          el('span', {}, row.name),
          el('span', {}, '#' + row.id)
        )
      )
    );
    $('results').scrollTop = listScroll;
    if (previousFocus) {
      const target =
        root.querySelector('[data-focus="' + CSS.escape(previousFocus) + '"]') || $('query');
      target.focus({ preventScroll: true });
    }
    if (!visible.length)
      $('results').append(
        el(
          'p',
          { class: 'empty' },
          savedOnly && !ids.size
            ? 'Save a validator with the star on its card.'
            : 'No validators match these filters.'
        )
      );
  }
  function summarizeSnapshot(snapshot) {
    return summarize(snapshot.validators, { ...baseCities, ...snapshot.atlasCities });
  }

  async function loadGeo() {
    if (baseCities || geoRequest) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    geoRequest = controller;
    try {
      const response = await fetch('/atlas/cities.json', { signal: controller.signal });
      if (!response.ok) throw Error('Map coordinates unavailable');
      const cities = await response.json();
      if (!validCities(cities) || !Object.keys(cities).length) throw Error('Invalid map coordinates');
      baseCities = cities;
      geoFailed = false;
    } catch {
      geoFailed = true;
    } finally {
      clearTimeout(timeout);
      geoRequest = null;
    }
    if (snap && !lifetime.signal.aborted) {
      summary = summarizeSnapshot(snap);
      render(true);
    }
  }

  async function load() {
    const seq = ++sequence,
      net = network;
    activeRequest?.abort();
    const controller = new AbortController();
    activeRequest = controller;
    try {
      const response = await fetch('/api/validators/registry?network=' + net, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) throw Error('Unavailable');
      const data = await response.json();
      if (seq !== sequence) return;
      validateSnapshot(data, net);
      const old = previous.get(net);
      const order = old ? publicationOrder(data, old) : 1;
      const candidate =
        old && (order < 0 || (order === 0 && data.archived && !old.archived)) ? old : data;
      const nextSummary = summarizeSnapshot(candidate);
      // Commit the snapshot and every derived count only after all calculations succeed.
      snap = candidate;
      summary = nextSummary;
      previous.set(net, candidate);
      refreshError = Boolean(data.refreshFailed || data.archived || order < 0);
    } catch {
      if (seq !== sequence) return;
      refreshError = true;
    }
    render(true);
  }

  function refresh() {
    void loadGeo();
    void load();
  }

  function switchNetwork(net) {
    if (net === network) return;
    network = net;
    picked = null;
    clearGeo();
    snap = previous.get(net) || null;
    refreshError = false;
    summary = snap ? summarizeSnapshot(snap) : null;
    map.reset();
    render(true);
    refresh();
  }
  $('query').value = query;
  $('query').oninput = (e) => {
    query = e.target.value;
    picked = null;
    $('results').scrollTop = 0;
    clearGeo();
    updateUrl();
    render();
  };
  $('place').onchange = (e) => chooseCity(e.target.value);
  $('country').onchange = (e) => {
    chooseCountry(e.target.value === 'all' ? null : e.target.value.slice(2));
    $('explorer').scrollIntoView({ block: 'nearest' });
  };
  $('all').onclick = () => {
    savedOnly = false;
    render();
  };
  $('saved').onclick = () => {
    savedOnly = true;
    clearGeo();
    query = '';
    $('query').value = '';
    updateUrl();
    render();
  };
  $('geo-metric').onchange = e => { geoMetric = e.target.value; render(true); };
  $('map-toggle').onclick = () => {
    const open = $('map-panel').classList.toggle('open');
    $('map-toggle').setAttribute('aria-expanded', String(open));
    $('map-toggle').textContent = open ? 'Hide map' : 'Show map';
  };
  document.addEventListener(
    'keydown',
    (e) => {
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)
      ) {
        e.preventDefault();
        $('query').focus();
      }
    },
    { signal: lifetime.signal }
  );
  render();
  const timer = setInterval(() => {
    if (!document.hidden) refresh();
  }, 60000);
  document.addEventListener(
    'visibilitychange',
    () => {
      if (!document.hidden) refresh();
    },
    { signal: lifetime.signal }
  );
  refresh();
  return {
    switchNetwork,
    syncQuery(value) {
      if (query === value) return;
      query = value;
      picked = null;
      clearGeo();
      $('query').value = query;
      render();
    },
    dispose() {
      lifetime.abort();
      clearInterval(timer);
      sequence++;
      activeRequest?.abort();
      geoRequest?.abort();
    },
  };
}
