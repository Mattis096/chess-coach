// Les deux courbes du panneau : chances de gain dans une partie, perte moyenne entre les parties.
//
// Une seule série chacune. Tracé étiré à la largeur du panneau ; repères et bulle en HTML, pour
// ne pas être déformés. Les mêmes valeurs se lisent dans la liste des coups ou des parties.
(() => {
  const { el, svg } = globalThis.ChessCoachDraw;

  /**
   * `points` : { x, y, label, value, mark?, onClick? }, `x` croissant, `y` de 0 à 1. Un point
   * dont `gap` est vrai ne se relie pas au précédent. `reference` : { y, text }. `at` : rang du
   * point choisi, ou nul.
   */
  function lineChart({ points, reference, at = null, area = false, label }) {
    const root = el('div', 'chart');
    root.setAttribute('role', 'img');
    root.setAttribute('aria-label', label);
    const [first, last] = [points[0].x, points.at(-1).x];
    const left = (p) => (last === first ? 50 : ((p.x - first) / (last - first)) * 100);
    const top = (p) => (1 - p.y) * 100;

    const plot = svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    const runs = [];
    for (const p of points) {
      if (p.gap || runs.length === 0) runs.push([]);
      runs.at(-1).push(p);
    }
    for (const run of runs) {
      const line = run.map((p, i) => `${i ? 'L' : 'M'}${left(p)} ${top(p)}`).join('');
      if (area) {
        plot.append(svg('path', { class: 'area', d: `${line}L${left(run.at(-1))} 100L${left(run[0])} 100z` }));
      }
      plot.append(svg('path', { class: 'line', d: line }));
    }
    root.append(plot);

    const place = (node, p) => {
      node.style.left = `${left(p)}%`;
      if (p.y !== undefined) node.style.top = `${top(p)}%`;
      return node;
    };
    if (reference) {
      const line = el('div', 'reference');
      line.style.top = `${(1 - reference.y) * 100}%`;
      line.append(el('span', '', reference.text));
      root.append(line);
    }
    if (at !== null && points[at]) root.append(place(el('div', 'cursor'), { x: points[at].x }));
    for (const p of points) if (p.mark) root.append(place(el('i', `dot ${p.mark}`), p));

    // Repère vertical et bulle : le point le plus proche du pointeur, sans avoir à le viser.
    const hair = el('div', 'hair');
    const tip = el('div', 'tip');
    hair.hidden = tip.hidden = true;
    root.append(hair, tip);
    const nearest = (event) => {
      const box = root.getBoundingClientRect();
      const x = ((event.clientX - box.left) / box.width) * 100;
      return points.reduce((best, p) => (Math.abs(left(p) - x) < Math.abs(left(best) - x) ? p : best));
    };
    root.addEventListener('pointermove', (event) => {
      const p = nearest(event);
      place(hair, { x: p.x });
      tip.replaceChildren(el('b', '', p.value), ` ${p.label}`);
      tip.style.left = `${Math.min(Math.max(left(p), 18), 82)}%`;
      hair.hidden = tip.hidden = false;
    });
    root.addEventListener('pointerleave', () => {
      hair.hidden = tip.hidden = true;
    });
    root.addEventListener('click', (event) => nearest(event).onClick?.());
    if (points.some((p) => p.onClick)) root.classList.add('clickable');
    return root;
  }

  /** Barres horizontales : { name, value, text }. La plus longue occupe toute la largeur. */
  function bars(rows) {
    const root = el('dl', 'bars');
    const longest = Math.max(...rows.map((r) => r.value));
    for (const { name, value, text } of rows) {
      const track = el('dd');
      const bar = el('i');
      bar.style.width = `${longest > 0 ? (value / longest) * 100 : 0}%`;
      const cell = el('div');
      cell.append(bar);
      track.append(cell, el('b', '', text));
      root.append(el('dt', '', name), track);
    }
    return root;
  }

  globalThis.ChessCoachCharts = Object.freeze({ lineChart, bars });
})();
