import { clusterCities } from './model.mjs';
const ns = 'http://www.w3.org/2000/svg';
function svg(tag, attributes) {
  const el = document.createElementNS(ns, tag);
  Object.entries(attributes).forEach(([k, v]) => el.setAttribute(k, v));
  return el;
}
export function createMap(root, onChoose, signal) {
  const map = root.querySelector('#map'),
    world = root.querySelector('#world'),
    markers = root.querySelector('#markers');
  const plus = root.querySelector('#plus'),
    minus = root.querySelector('#minus');
  let scale = 1,
    tx = 0,
    ty = 0,
    cities = [],
    selected = '',
    country = null,
    mode = 'count',
    drag = null,
    suppressClick = false;
  function paint() {
    tx = Math.min(0, Math.max(720 * (1 - scale), tx));
    ty = Math.min(0, Math.max(284 * (1 - scale), ty));
    world.setAttribute('transform', 'translate(' + tx + ' ' + ty + ') scale(' + scale + ')');
    map.classList.toggle('zoomed', scale > 1);
    plus.disabled = scale >= 8;
    minus.disabled = scale <= 1;
    const groups = [];
    const sorted = clusterCities(cities, scale, selected, country, mode)
      .sort((a, b) => Number(a.key === selected) - Number(b.key === selected) || a.count - b.count);
    sorted.forEach((city) => {
      const active = !!city.key && city.key === selected,
        [lat, lon] = city.coord;
      const magnitude = mode === 'stake' ? Number(city.stake) / 1e25 : city.count;
      const r = 2.3 + Math.min(8, Math.sqrt(magnitude) * 0.78);
      const g = svg('g', {
        class: 'pin' + (active ? ' selected' : ''),
        transform: 'translate(' + (lon + 180) * 2 + ' ' + (83 - lat) * 2 + ') scale(' + 1 / scale + ')',
        role: 'button',
        tabindex: '-1',
        'aria-label': city.name + (city.cluster ? ' · zoom in' : ', ' + city.country) + ' · ' + (mode === 'stake' ? (city.stake / 10n**18n).toLocaleString('en-US') + ' MON' : city.count + ' validators'),
        'data-city': city.key,
        opacity: country !== null && country !== city.country ? 0.25 : 1,
      });
      if (city.cluster) { g.dataset.cluster = city.coord.join(','); g.classList.add('cluster'); }
      const t = svg('title', {});
      t.textContent = g.getAttribute('aria-label');
      g.append(t);
      g.append(svg('circle', { r: r + 4, fill: 'transparent' }));
      if (active) {
        g.append(
          svg('circle', { r: r + 5, class: 'ring' }),
          svg('circle', { r: r + 9, class: 'ring', style: 'opacity:.27' })
        );
      }
      g.append(svg('circle', { r, class: 'city-core' }));
      if (city.cluster) g.append(svg('circle',{r:r+2,class:'ring'}));
      if (active) {
        const right = (lon + 180) * 2 * scale + tx > 590;
        const l = svg('text', {
          x: (right ? -1 : 1) * (r + 9),
          y: -6,
          class: 'map-label',
          'text-anchor': right ? 'end' : 'start',
        });
        l.textContent = city.name;
        g.append(l);
      }
      groups.push(g);
    });
    markers.replaceChildren(...groups);
  }
  markers.addEventListener(
    'click',
    (e) => {
      const target = e.target.closest('[data-city]');
      if (target?.dataset.cluster && !suppressClick) {
        const [lat,lon] = target.dataset.cluster.split(',').map(Number);
        scale = Math.min(8,scale*2); tx = 360-(lon+180)*2*scale; ty = 142-(83-lat)*2*scale; paint(); return;
      }
      const key = target?.dataset.city;
      if (key && !suppressClick) onChoose(key);
    },
    { signal }
  );
  function local(e) {
    const point = map.createSVGPoint();
    point.x = e.clientX;
    point.y = e.clientY;
    return point.matrixTransform(map.getScreenCTM().inverse());
  }
  function zoom(next, p = { x: 360, y: 142 }) {
    const factor = next / scale;
    tx = p.x - (p.x - tx) * factor;
    ty = p.y - (p.y - ty) * factor;
    scale = next;
    paint();
  }
  plus.onclick = () => zoom(Math.min(8, scale * 2));
  minus.onclick = () => zoom(Math.max(1, scale / 2));
  root.querySelector('#reset').onclick = () => zoom(1);
  map.addEventListener(
    'dblclick',
    (e) => {
      if (!e.target.closest('[data-city]')) zoom(Math.min(8, scale * 2), local(e));
    },
    { signal }
  );
  map.addEventListener(
    'pointerdown',
    (e) => {
      if (scale > 1 && e.button === 0) {
        const p = local(e);
        drag = { p, tx, ty, id: e.pointerId, moved: false };
      }
    },
    { signal }
  );
  map.addEventListener(
    'pointermove',
    (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const p = local(e);
      if (!drag.moved && Math.abs(p.x - drag.p.x) + Math.abs(p.y - drag.p.y) < 3) return;
      map.setPointerCapture(e.pointerId);
      drag.moved = true;
      tx = drag.tx + p.x - drag.p.x;
      ty = drag.ty + p.y - drag.p.y;
      map.classList.add('dragging');
      paint();
    },
    { signal }
  );
  function end(e) {
    if (!drag) return;
    suppressClick = drag.moved;
    if (map.hasPointerCapture(e.pointerId)) map.releasePointerCapture(e.pointerId);
    drag = null;
    map.classList.remove('dragging');
    setTimeout(() => {
      suppressClick = false;
    }, 0);
  }
  map.addEventListener('pointerup', end, { signal });
  map.addEventListener('pointercancel', end, { signal });
  map.addEventListener(
    'pointerleave',
    (e) => {
      if (drag && !map.hasPointerCapture(e.pointerId)) end(e);
    },
    { signal }
  );
  function reveal(key) {
    const city = cities.find((item) => item.key === key);
    if (!city || scale === 1) return false;
    const [lat, lon] = city.coord;
    const x = (lon + 180) * 2 * scale,
      y = (83 - lat) * 2 * scale;
    if (x + tx >= 12 && x + tx <= 708 && y + ty >= 12 && y + ty <= 272) return false;
    tx = 360 - x;
    ty = 142 - y;
    return true;
  }
  return {
    update(list, key, chosenCountry, metric = 'count') {
      mode = metric;
      cities = [...list.values()];
      if (key !== selected) reveal(key);
      selected = key;
      country = chosenCountry;
      paint();
    },
    reveal(key) {
      if (reveal(key)) paint();
    },
    reset() {
      zoom(1);
    },
  };
}
