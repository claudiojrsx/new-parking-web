// Simulação de GPS da navegação da Maré (node, sem Angular):
//   npx tsc src/app/features/parking-detail/navigation-filter.ts \
//     src/app/features/parking-detail/route-guidance.ts \
//     --outDir /tmp/mare-nav-test --module nodenext --target es2022 \
//     --moduleResolution nodenext --skipLibCheck
//   node tools/navigation-simulation.test.mjs /tmp/mare-nav-test
// (os imports relativos ganham .js via sed no passo de compilação —
// ver comando completo no relatório; aqui só consumimos o resultado)
import assert from 'node:assert';

const base = process.argv[2] ?? '/tmp/mare-nav-test';
const nav = await import(`${base}/navigation-filter.js`);
const guide = await import(`${base}/route-guidance.js`);
const { NavigationFilter, blendDeg, shortestDeltaDeg, targetZoomForSpeed, destinationPoint } = nav;
const { buildRouteGeometry, projectOnRoute, offRouteDecision, haversineMeters } = guide;

const ORIGIN = { latitude: -23.9608, longitude: -46.3336 }; // Santos
const north = (p, m) => destinationPoint(p, 0, m);
const east = (p, m) => destinationPoint(p, 90, m);
let now = 1_700_000_000_000;
const sample = (position, extra = {}) => ({
  position, accuracyMeters: 6, speedMps: 11, headingDeg: 0,
  timestamp: (now += 1000), ...extra,
});

// 1) Reta para o norte a ~40 km/h: rumo estável, bússola maluca ignorada
{
  const f = new NavigationFilter();
  let p = ORIGIN; let state;
  for (let i = 0; i < 12; i++) {
    p = north(p, 11);
    state = f.update(sample(p), 0);
    f.updateCompass((i * 67) % 360, now); // magnética perdida
  }
  assert.ok(Math.abs(shortestDeltaDeg(state.headingDeg, 0)) < 5, `reta: rumo ${state.headingDeg}`);
  assert.equal(state.headingSource, 'route');
  console.log('ok reta + bússola ignorada em movimento');
}

// 2) Curva de 90° (norte -> leste): rumo gira pelo caminho curto e assenta
{
  const f = new NavigationFilter();
  let p = ORIGIN; let state;
  for (let i = 0; i < 6; i++) { p = north(p, 11); state = f.update(sample(p), 0); }
  for (let i = 0; i < 10; i++) {
    p = east(p, 11);
    state = f.update(sample(p, { headingDeg: 90 }), 90);
  }
  assert.ok(Math.abs(shortestDeltaDeg(state.headingDeg, 90)) < 8, `curva: rumo ${state.headingDeg}`);
  console.log('ok curva de 90°');
}

// 3) Retorno (180°): sem giro de 360, assenta no sul
{
  assert.ok(Math.abs(shortestDeltaDeg(350, 170)) === 180);
  assert.ok(Math.abs(shortestDeltaDeg(blendDeg(10, 180, 0.5), 95)) < 1);
  const f = new NavigationFilter();
  let p = ORIGIN; let state;
  for (let i = 0; i < 5; i++) { p = north(p, 11); state = f.update(sample(p), 0); }
  for (let i = 0; i < 12; i++) {
    p = destinationPoint(p, 180, 11);
    state = f.update(sample(p, { headingDeg: 180 }), 180);
  }
  assert.ok(Math.abs(shortestDeltaDeg(state.headingDeg, 180)) < 10, `retorno: ${state.headingDeg}`);
  console.log('ok retorno 180°');
}

// 4) Parada em semáforo: tremida de GPS não move nem gira; bússola só com histerese
{
  const f = new NavigationFilter();
  let state = f.update(sample(ORIGIN, { speedMps: 0, headingDeg: null }), 0);
  for (let i = 0; i < 8; i++) {
    const jitter = destinationPoint(ORIGIN, (i * 50) % 360, 4);
    state = f.update(sample(jitter, { speedMps: 0, headingDeg: null, accuracyMeters: 12 }), 0);
  }
  assert.ok(haversineMeters(ORIGIN, state.position) < 3, 'parado: posição tremendo');
  assert.ok(Math.abs(shortestDeltaDeg(state.headingDeg, 0)) < 5, 'parado: rumo girou');
  // bússola oscilando ±6°: nada; sustentando 40° por >600ms: gira devagar
  assert.equal(f.updateCompass(6, now += 100), null);
  assert.equal(f.updateCompass(40, now += 100), null);
  const turned = f.updateCompass(40, now += 700);
  assert.ok(turned && turned.headingDeg > 3 && turned.headingDeg < 40, 'bússola parada');
  console.log('ok parada/semáforo + histerese da bússola');
}

// 5) Ruído e salto implausível: descarta, confirma no seguinte
{
  const f = new NavigationFilter();
  let p = ORIGIN;
  for (let i = 0; i < 4; i++) { p = north(p, 11); f.update(sample(p), 0); }
  const jump = north(p, 900); // salto de 900 m em 1 s
  assert.equal(f.update(sample(jump), 0), null, 'salto deveria ser descartado');
  const back = north(p, 11);
  const state = f.update(sample(back), 0);
  assert.ok(state && haversineMeters(state.position, back) < 30, 'volta do salto');
  console.log('ok salto implausível descartado');
}

// 6) Snap na rota + saída e volta (projeção e decisão de recálculo)
{
  const dest = north(ORIGIN, 1000);
  const points = [];
  for (let m = 0; m <= 1000; m += 100) { const q = north(ORIGIN, m); points.push([q.latitude, q.longitude]); }
  const geo = buildRouteGeometry(ORIGIN, points, dest, 1);
  const near = east(north(ORIGIN, 400), 18); // 18 m ao lado da via
  const proj = projectOnRoute(geo, near);
  assert.ok(proj.distanceToLineMeters > 12 && proj.distanceToLineMeters < 25);
  assert.ok(Math.abs(shortestDeltaDeg(proj.segmentBearingDeg, 0)) < 2);
  assert.ok(haversineMeters(proj.snapped, north(ORIGIN, 400)) < 5, 'snap no ponto certo');
  const far = east(north(ORIGIN, 400), 120);
  const farProj = projectOnRoute(geo, far);
  let decision = offRouteDecision({
    distanceToLineMeters: farProj.distanceToLineMeters, accuracyMeters: 8,
    now, offRouteSince: null, lastRouteFetchAt: now - 60000,
    recalculating: false, arrived: false,
  });
  assert.equal(decision.recalculate, false, 'saída instantânea não recalcula');
  decision = offRouteDecision({
    distanceToLineMeters: farProj.distanceToLineMeters, accuracyMeters: 8,
    now: now + 6000, offRouteSince: decision.offRouteSince,
    lastRouteFetchAt: now - 60000, recalculating: false, arrived: false,
  });
  assert.equal(decision.recalculate, true, 'fora sustentado recalcula');
  const backDecision = offRouteDecision({
    distanceToLineMeters: proj.distanceToLineMeters, accuracyMeters: 8,
    now: now + 7000, offRouteSince: decision.offRouteSince,
    lastRouteFetchAt: now, recalculating: false, arrived: false,
  });
  assert.deepEqual(backDecision, { offRouteSince: null, recalculate: false });
  console.log('ok snap + saída/volta da rota');
}

// 7) Zoom adaptativo por velocidade
{
  assert.equal(targetZoomForSpeed(0), 17);
  assert.equal(targetZoomForSpeed(8), 16.5);   // ~29 km/h
  assert.equal(targetZoomForSpeed(14), 16);    // ~50 km/h
  assert.equal(targetZoomForSpeed(22), 15.5);  // ~79 km/h
  assert.equal(targetZoomForSpeed(30), 15);    // ~108 km/h
  console.log('ok zoom por velocidade');
}

console.log('\nTodas as simulações de navegação passaram ✅');
