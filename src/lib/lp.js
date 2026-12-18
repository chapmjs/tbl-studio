// Copy of the optimization modeler's solver (github.com/chapmjs/opt-modeler/lp.js), used to re-solve submitted models.
// Variables are all >= 0. Returns {status, x, value, cons}.
export function solveLP(model) {
  const EPS = 1e-9;
  const ids = model.vars.map(v => v.id), n = ids.length;
  if (!n || !model.cons.length) return { status: 'empty' };
  const rows = model.cons.map(c => {
    let a = ids.map(id => +(c.coefs[id] || 0)), b = +c.rhs, s = c.sign;
    if (b < 0) { a = a.map(x => -x); b = -b; s = s === '<=' ? '>=' : s === '>=' ? '<=' : '='; }
    return { a, b, s };
  });
  const m = rows.length;
  const nS = rows.filter(r => r.s !== '=').length, nA = rows.filter(r => r.s !== '<=').length;
  const N = n + nS + nA, T = [], basis = [], art = [];
  let si = n, ai = n + nS;
  rows.forEach(r => {
    const row = new Array(N + 1).fill(0);
    r.a.forEach((x, j) => row[j] = x);
    if (r.s === '<=') { row[si] = 1; basis.push(si); si++; }
    else if (r.s === '>=') { row[si] = -1; si++; row[ai] = 1; art.push(ai); basis.push(ai); ai++; }
    else { row[ai] = 1; art.push(ai); basis.push(ai); ai++; }
    row[N] = r.b; T.push(row);
  });
  const pivot = (r, c) => {
    const p = T[r][c];
    for (let j = 0; j <= N; j++) T[r][j] /= p;
    for (let i = 0; i < m; i++) if (i !== r && Math.abs(T[i][c]) > EPS) {
      const f = T[i][c]; for (let j = 0; j <= N; j++) T[i][j] -= f * T[r][j];
    }
    basis[r] = c;
  };
  const run = (cost, ok) => {
    for (let it = 0; it < 5000; it++) {
      let e = -1;
      for (let j = 0; j < N; j++) {
        if (!ok[j] || basis.includes(j)) continue;
        let rc = cost[j];
        for (let i = 0; i < m; i++) rc -= cost[basis[i]] * T[i][j];
        if (rc > EPS) { e = j; break; }
      }
      if (e < 0) return 'optimal';
      let l = -1, best = Infinity;
      for (let i = 0; i < m; i++) if (T[i][e] > EPS) {
        const q = T[i][N] / T[i][e];
        if (q < best - EPS || (Math.abs(q - best) <= EPS && basis[i] < basis[l])) { best = q; l = i; }
      }
      if (l < 0) return 'unbounded';
      pivot(l, e);
    }
    return 'iteration limit';
  };
  const all = new Array(N).fill(true);
  if (nA) {
    const c1 = new Array(N).fill(0); art.forEach(j => c1[j] = -1);
    run(c1, all);
    const inf = basis.reduce((s, j, i) => s + (art.includes(j) ? T[i][N] : 0), 0);
    if (inf > 1e-7) return { status: 'infeasible' };
    for (let i = 0; i < m; i++) if (art.includes(basis[i]))
      for (let j = 0; j < n + nS; j++) if (Math.abs(T[i][j]) > EPS) { pivot(i, j); break; }
  }
  const ok = all.map((_, j) => !art.includes(j));
  const c2 = new Array(N).fill(0), sg = model.sense === 'min' ? -1 : 1;
  ids.forEach((id, j) => c2[j] = sg * +(model.obj[id] || 0));
  const st = run(c2, ok);
  if (st !== 'optimal') return { status: st };
  const x = {}; ids.forEach(id => x[id] = 0);
  basis.forEach((j, i) => { if (j < n) x[ids[j]] = T[i][N]; });
  ids.forEach(id => { if (Math.abs(x[id]) < 1e-10) x[id] = 0; });
  const value = ids.reduce((s, id) => s + (+(model.obj[id] || 0)) * x[id], 0);
  const cons = model.cons.map(c => {
    const use = ids.reduce((s, id) => s + (+(c.coefs[id] || 0)) * x[id], 0);
    let slack = c.sign === '<=' ? c.rhs - use : c.sign === '>=' ? use - c.rhs : 0;
    if (Math.abs(slack) < 1e-7) slack = 0;
    return { use, slack, binding: slack === 0 };
  });
  return { status: 'optimal', x, value, cons };
}
