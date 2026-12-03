import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const fit = (rows) => { const n = rows.length; const sx = rows.reduce((a, r) => a + r[0], 0), sy = rows.reduce((a, r) => a + r[1], 0);
  const sxx = rows.reduce((a, r) => a + r[0] * r[0], 0), sxy = rows.reduce((a, r) => a + r[0] * r[1], 0);
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx); return { b, a: (sy - b * sx) / n, n }; };
const variants = {
  all: (u, txt, th, tool) => u + txt + th + tool,
  noThink: (u, txt, th, tool) => u + txt + tool,
  toolOnly: (u, txt, th, tool) => tool,
  noTool: (u, txt, th, tool) => u + txt + th,
};
for (const [vname, f] of Object.entries(variants)) {
  const per = {};
  for (const s of C) {
    if (s.comps.length) continue;
    let cum = 0;
    for (const m of s.msgs) {
      if (m.k === 'u') { cum += m.chars; continue; }
      (per[m.prov + '/' + m.model] ??= []).push([cum, m.inp + m.cr - m.nonMsg]);
      cum += f(0, m.txt, m.think, m.calls.reduce((a, c) => a + (c.chars || 0), 0));
    }
  }
  const line = Object.entries(per).filter(([, p]) => p.length >= 30).map(([k, p]) => {
    const { b, a, n } = fit(p); return `${k.split('/')[1]} bpt=${(1 / b).toFixed(2)} icpt=${a.toFixed(0)} n=${n}`;
  }).join(' | ');
  console.log(vname.padEnd(9), line);
}
