/* NETFORGE — Network Topology Explorer. Real ASN relationship data from RIPEstat. */
(function () {
  'use strict';
  const NF = window.NF;
  if (!NF) return;
  const ui = NF.ui;
  let graph = null;
  let selected = null;

  const NODE_LIMIT = { left: 9, right: 9, uncertain: 7 };

  function pick(neighbours) {
    const groups = { left: [], right: [], uncertain: [] };
    for (const n of neighbours || []) {
      const g = groups[n.direction] ? n.direction : 'uncertain';
      if (groups[g].length < NODE_LIMIT[g]) groups[g].push(n);
    }
    return groups;
  }

  function layout(groups, centerAsn) {
    const nodes = [{ id: centerAsn, x: 380, y: 210, role: 'center', asn: centerAsn }];
    const edges = [];
    const place = (list, role, x, y0, y1) => {
      list.forEach((n, i) => {
        const y = list.length === 1 ? (y0 + y1) / 2 : y0 + (i / (list.length - 1)) * (y1 - y0);
        const jitter = (i % 2 ? 6 : -6);
        nodes.push({ id: 'AS' + n.asn, x: x + jitter, y, role, asn: n.asn, power: n.power, direction: n.direction });
        edges.push({ from: 'center', to: 'AS' + n.asn, power: n.power || 1, direction: n.direction });
      });
    };
    place(groups.left, 'left', 120, 60, 360);
    place(groups.right, 'right', 640, 60, 360);
    place(groups.uncertain, 'uncertain', 250, 45, 85);
    return { nodes, edges };
  }

  function svg(graphData, focus) {
    const nodes = graphData.nodes;
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const maxPower = Math.max(1, ...graphData.edges.map((e) => e.power));
    const edgeSvg = graphData.edges.map((e) => {
      const a = byId[e.from], b = byId[e.to];
      if (!a || !b) return '';
      const w = 0.6 + (Math.min(e.power, maxPower) / maxPower) * 2.2;
      const color = e.direction === 'right' ? '#3f7a5c' : e.direction === 'left' ? '#4d6c7d' : '#5b5340';
      return '<line class="edge" x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" stroke="' + color + '" stroke-width="' + w.toFixed(1) + '"><title>' + NF.esc('AS' + a.asn + ' — AS' + b.asn + ' · ' + (e.direction || '') + ' · power ' + e.power) + '</title></line>';
    }).join('');
    const nodeSvg = nodes.map((n) => {
      const r = n.role === 'center' ? 24 : 9 + Math.min(5, (n.power || 1) / 2);
      return '<g class="node ' + (String(focus) === String(n.id) ? 'focus' : '') + '" data-topo-asn="' + n.asn + '" data-topo-role="' + n.role + '" data-topo-power="' + (n.power || '') + '" style="cursor:pointer">' +
        '<circle cx="' + n.x + '" cy="' + n.y + '" r="' + r + '"><title>' + NF.esc('AS' + n.asn + (n.role !== 'center' ? ' · ' + n.role + ' · power ' + (n.power || '—') : '')) + '</title></circle>' +
        '<text x="' + n.x + '" y="' + (n.y + (n.role === 'center' ? 4 : 3)) + '" text-anchor="middle" style="font-size:' + (n.role === 'center' ? 8 : 6.5) + 'px">AS' + n.asn + '</text></g>';
    }).join('');
    const legend = '<div style="display:flex;gap:12px;flex-wrap:wrap;font:9px \'DM Mono\',monospace;color:var(--muted);margin-top:6px">' +
      '<span><i style="display:inline-block;width:8px;height:8px;background:var(--muted);margin-right:4px"></i>upstream (left)</span>' +
      '<span><i style="display:inline-block;width:8px;height:8px;background:var(--green);margin-right:4px"></i>downstream (right)</span>' +
      '<span><i style="display:inline-block;width:8px;height:8px;background:var(--amber);margin-right:4px"></i>uncertain direction</span>' +
      '<span>edge width = relative visibility</span></div>';
    return '<div class="nf-graph"><svg viewBox="0 0 760 420" role="img" aria-label="ASN relationship graph">' + edgeSvg + nodeSvg + '</svg></div>' + legend;
  }

  function pageHTML() {
    return '<div class="nf-layout wide"><section class="panel"><div class="panel-head"><span>ASN GRAPH</span><span>RIPESTAT ASN-NEIGHBOURS</span></div><div class="nf-panel-body">' +
      '<form id="topo-form"><div class="nf-row"><div class="nf-field"><label for="topo-asn">Origin ASN</label><input class="form-control" id="topo-asn" value="AS15169" placeholder="AS15169"></div>' +
      '<div class="nf-field" style="display:flex;align-items:flex-end"><button class="btn" type="submit" style="width:100%">Build topology →</button></div></div></form>' +
      '<div id="topo-out"><div class="nf-empty">Enter an ASN to load its observed relationships. The graph shows the strongest neighbours returned by BGP path analysis.</div></div>' +
      '</div></section>' +
      '<section class="panel" style="margin-top:12px"><div class="panel-head"><span>SELECTED NETWORK</span><span id="topo-detail-state">NONE</span></div><div class="nf-panel-body"><div id="topo-detail"><div class="nf-empty">Click any node in the graph to inspect that network.</div></div></div></section></div>';
  }

  async function detail(asn, role, power) {
    const el = document.getElementById('topo-detail');
    const stateEl = document.getElementById('topo-detail-state');
    if (!el) return;
    selected = asn;
    stateEl.textContent = 'LOADING';
    el.innerHTML = '<div class="loading"><span class="spinner"></span> Reading AS' + NF.esc(asn) + '…</div>';
    try {
      const d = await NF.api('ip' + NF.qs({ action: 'asn', asn }));
      stateEl.textContent = 'AS' + asn;
      el.innerHTML = '<div class="nf-strip">' + ui.badge('AS' + asn, 'info') + ui.pill(role || 'selected', 'muted') +
        (power ? ui.pill('visibility ' + power, 'muted') : '') + '</div>' +
        ui.kv({ asn: d.asn, holder: d.holder, announced: d.announced === null ? 'unknown' : d.announced ? 'yes' : 'no', type: d.type, prefixCount: d.prefixCount, registryBlock: d.block ? d.block.resource + ' — ' + d.block.desc : '—' }) +
        (d.prefixes && d.prefixes.length ? ui.sub('Sample announced prefixes') + d.prefixes.slice(0, 40).map((p) => ui.pill(p, 'muted')).join('') : '') +
        '<div class="nf-source">' + NF.esc(d.sources ? d.sources.join(' · ') : 'RIPEstat') + ' · ' + NF.fmt.date(d.checkedAt) + '</div>';
    } catch (e) {
      el.innerHTML = ui.error(e);
      stateEl.textContent = 'ERROR';
    }
  }

  function mount(root) {
    const form = root.querySelector('#topo-form');
    const out = root.querySelector('#topo-out');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const asn = root.querySelector('#topo-asn').value.replace(/^as/i, '').trim();
      if (!/^\d{1,10}$/.test(asn)) { out.innerHTML = '<div class="nf-error"><strong>Enter a numeric ASN.</strong></div>'; return; }
      out.innerHTML = '<div class="loading"><span class="spinner"></span> Loading AS' + asn + ' relationships…</div>';
      try {
        const [overview, neighbours] = await Promise.all([
          NF.api('ip' + NF.qs({ action: 'asn', asn })),
          NF.api('ip' + NF.qs({ action: 'neighbours', asn })),
        ]);
        const groups = pick(neighbours.neighbours);
        graph = layout(groups, asn);
        graph.meta = { overview, neighbours };
        const shown = graph.nodes.length - 1;
        out.innerHTML = '<div class="nf-strip">' + ui.badge('AS' + asn + ' · ' + (overview.holder || 'unknown holder'), 'ok') +
          ui.pill(shown + ' of ' + neighbours.total + ' neighbours shown', 'muted') +
          ui.pill('left ' + groups.left.length + ' · right ' + groups.right.length + ' · uncertain ' + groups.uncertain.length, 'info') +
          ui.pill('data ' + NF.fmt.date(overview.checkedAt), 'muted') + '</div>' +
          ui.stats([
            { label: 'Announced prefixes', value: overview.prefixCount },
            { label: 'Observed neighbours', value: neighbours.total },
            { label: 'Upstream shown', value: groups.left.length },
            { label: 'Downstream shown', value: groups.right.length },
          ]) + svg(graph, 'AS' + asn) +
          ui.note('Nodes are placed by relationship direction, not geography. Edge width reflects how often the relationship is observed. Click a node for registry details.') +
          ui.sub('Neighbour table', 'top 20 by visibility') +
          ui.table(neighbours.neighbours.slice().sort((a, b) => (b.power || 0) - (a.power || 0)).slice(0, 20).map((n) => ({ asn: 'AS' + n.asn, direction: n.direction, visibility: n.power })), { limit: 20 });
        root.querySelectorAll('[data-topo-asn]').forEach((g) => g.addEventListener('click', () => detail(g.dataset.topoAsn, g.dataset.topoRole, g.dataset.topoPower)));
      } catch (err) {
        out.innerHTML = ui.error(err);
      }
    });
    detail('15169', 'center', '');
  }

  NF.page({
    slug: 'topology', title: 'Network Topology Explorer', crumb: 'Topology',
    eyebrow: 'NETFORGE / ROUTING GRAPH',
    desc: 'Explore ASN relationships, upstream and downstream networks, prefix counts and routing direction from public BGP data.',
    render: pageHTML,
    mount,
  });
})();
