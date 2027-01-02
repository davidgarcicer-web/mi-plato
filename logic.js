// Cálculos puros: plan, tendencia de peso y ajuste con datos reales.
const Logic = (() => {
  const ACT = {
    sed: [1.2, 'Casi siempre sentado'], lig: [1.375, 'Algo activo: camino o entreno 1-3 días'],
    mod: [1.55, 'Activo: entreno 3-5 días'], alt: [1.725, 'Muy activo: entreno 6-7 días o trabajo físico'],
  };
  const RITMO = { suave: 0.0025, medio: 0.005, rapido: 0.0075 }; // fracción del peso por semana
  const KCAL_KG = 7700;
  const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => iso(new Date());
  const shift = (s, n) => { const [y, m, d] = s.split('-').map(Number); return iso(new Date(y, m - 1, d + n)); };
  const dayNo = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  const age = p => p.edad + Math.max(0, Math.floor((dayNo(today()) - dayNo(p.edadEn || today())) / 365.25));
  const bmi = (kg, cm) => kg / (cm / 100) ** 2;

  function check(p) {
    if (!(p.edad >= 14 && p.edad <= 100)) return 'Escribe tu edad (de 14 a 100 años).';
    if (!(p.cm >= 120 && p.cm <= 230)) return 'Escribe tu altura en centímetros, por ejemplo 175.';
    if (!(p.kg >= 35 && p.kg <= 300)) return 'Escribe tu peso en kilos, por ejemplo 82,5.';
    if (p.obj !== 'mantener') {
      if (!(p.meta >= 35 && p.meta <= 300)) return 'Escribe el peso al que quieres llegar.';
      if (p.obj === 'perder' && p.meta >= p.kg) return 'Para perder peso, la meta debe ser menor que tu peso actual.';
      if (p.obj === 'ganar' && p.meta <= p.kg) return 'Para ganar peso, la meta debe ser mayor que tu peso actual.';
      if (p.obj === 'perder' && bmi(p.meta, p.cm) < 18.5)
        return `Esa meta queda por debajo de un peso saludable para tu altura. El mínimo sería ${Math.ceil(18.5 * (p.cm / 100) ** 2)} kg.`;
    }
    return '';
  }

  function plan(p, kg = p.kg) {
    const a = age(p), avisos = [], s = p.salud || {};
    const bmr = 10 * kg + 6.25 * p.cm - 5 * a + (p.sexo === 'h' ? 5 : -161);
    const tdee = bmr * ACT[p.act][0] * (p.k || 1);
    let obj = p.obj, ritmo = RITMO[p.ritmo] || RITMO.medio;
    if (obj === 'perder' && (a < 18 || s.emb || s.tca)) {
      obj = 'mantener';
      avisos.push(a < 18 ? 'Eres menor de edad: la app no te pone en déficit. Si quieres bajar de peso, hazlo con tu pediatra o un dietista.'
        : s.emb ? 'En el embarazo o la lactancia no conviene hacer déficit. Estas calorías son orientativas y no suman lo que necesitas de más: consúltalo con tu matrona o médico.'
        : 'Con antecedentes de trastorno alimentario la app no te pone en déficit. Contar calorías puede perjudicarte: valóralo antes con tu equipo médico.');
    }
    if (s.med) { ritmo = Math.min(ritmo, RITMO.suave); avisos.push('Por tu condición o medicación, enseña este plan a tu médico antes de empezar. He limitado el ritmo al más suave.'); }
    const suelo = p.sexo === 'h' ? 1500 : 1200;
    let kcal = tdee;
    if (obj === 'perder') {
      const falta = Math.min(ritmo * kg * KCAL_KG / 7, tdee * 0.25, 1000);
      kcal = tdee - falta;
      if (kcal < suelo) { kcal = Math.min(suelo, tdee); avisos.push(`He parado en ${suelo} kcal: por debajo es difícil cubrir los nutrientes sin supervisión médica.`); }
    } else if (obj === 'ganar') kcal = tdee + Math.min(Math.max(tdee * 0.1, 200), 400);
    kcal = Math.round(kcal / 10) * 10;
    const semana = obj === 'mantener' ? 0 : (kcal - tdee) * 7 / KCAL_KG;
    // Con obesidad, la proteína se calcula sobre un peso ajustado para no inflarla.
    const w25 = 25 * (p.cm / 100) ** 2, ref = bmi(kg, p.cm) > 30 ? w25 + 0.25 * (kg - w25) : kg;
    const gkg = s.renal ? 0.8 : (obj !== 'mantener' || p.fuerza) ? 1.6 : 1.2;
    if (s.renal) avisos.push('Con enfermedad renal la proteína debe fijarla tu nefrólogo. He puesto una cantidad baja (0,8 g por kilo).');
    const pr = Math.round(Math.min(gkg * ref, kcal * 0.35 / 4));
    const fa = Math.round(kcal * 0.3 / 9), ca = Math.round((kcal - pr * 4 - fa * 9) / 4);
    const semanas = semana && Math.abs(semana) > 0.03 ? Math.ceil(Math.abs(p.meta - kg) / Math.abs(semana)) : 0;
    return { bmr: Math.round(bmr), tdee: Math.round(tdee), kcal, p: pr, c: ca, f: fa, fib: Math.max(25, Math.round(kcal * 0.014)),
      agua: p.sexo === 'h' ? 2000 : 1600, obj, semana, semanas, suelo, avisos };
  }

  const meals = d => Object.entries(d?.meals || {}).filter(([, m]) => m).map(([id, m]) => ({ id, ...m })).sort((a, b) => (a.t || 0) - (b.t || 0));
  function total(d) {
    const r = { kcal: 0, p: 0, c: 0, f: 0, fib: 0 };
    for (const m of meals(d)) for (const k in r) r[k] += num(m[k]);
    return r;
  }
  const points = w => Object.entries(w || {}).filter(([, v]) => v > 0).sort(([a], [b]) => a < b ? -1 : 1).map(([d, kg]) => ({ d, x: dayNo(d), kg }));
  function trend(pts) { // media que suaviza los cambios de agua del día a día
    let t = null, px = 0;
    return pts.map(q => { const al = t === null ? 1 : 1 - 0.85 ** (q.x - px); t = t === null ? q.kg : t + al * (q.kg - t); px = q.x; return { ...q, t }; });
  }

  // Gasto real = lo comido menos la energía que explica el cambio de peso.
  // Se mezcla con la fórmula según lo fiables que sean los datos: con mucho ruido, manda la fórmula.
  function adapt(p, pl, days, weights) {
    const hoy = today(), start = shift(hoy, -42);
    const pts = points(weights).filter(q => q.d >= start && q.d <= hoy);
    const out = { pesos: pts.length, dias: 0, listo: false };
    if (!pts.length) return out;
    const a = pts[0].d, b = pts[pts.length - 1].d, span = dayNo(b) - dayNo(a);
    const eat = Object.entries(days).filter(([d]) => d >= a && d < b).map(([, x]) => total(x).kcal).filter(k => k >= pl.kcal * 0.5);
    out.dias = eat.length;
    if (pts.length < 4 || span < 14 || eat.length < 10 || eat.length < span * 0.7) return out;
    const n = pts.length, avg = f => pts.reduce((s, q) => s + f(q), 0) / n, mx = avg(q => q.x), my = avg(q => q.kg);
    const sxx = pts.reduce((s, q) => s + (q.x - mx) ** 2, 0), slope = pts.reduce((s, q) => s + (q.x - mx) * (q.kg - my), 0) / sxx;
    const res = Math.sqrt(pts.reduce((s, q) => s + (q.kg - my - slope * (q.x - mx)) ** 2, 0) / (n - 2));
    const err = Math.max(res, 0.4) / Math.sqrt(sxx) * KCAL_KG; // error del gasto estimado, en kcal
    const media = eat.reduce((s, k) => s + k, 0) / eat.length, real = media - slope * KCAL_KG;
    const base = pl.tdee / (p.k || 1), duda = base * 0.12, peso = duda ** 2 / (duda ** 2 + err ** 2);
    const nuevo = Math.min(Math.max(base + (real - base) * peso, base * 0.75), base * 1.25);
    const reciente = p.kDesde && dayNo(hoy) - dayNo(p.kDesde) < 14;
    return { ...out, listo: true, media: Math.round(media), semana: slope * 7, tdee: Math.round(nuevo), k: nuevo / base, cambia: !reciente && Math.abs(nuevo - pl.tdee) >= Math.max(120, err) };
  }

  // Racha: días seguidos con algo apuntado. Cada 7 días perdona uno, y hoy no la rompe hasta que acabe.
  const logged = d => meals(d).length > 0;
  function streak(days, end = today()) {
    let n = 0, d = logged(days[end]) ? end : shift(end, -1), lastFree = null; const free = [];
    for (let i = 0; i < 400; i++, d = shift(d, -1)) {
      if (logged(days[d])) n++;
      else if (n && logged(days[shift(d, -1)]) && (!lastFree || dayNo(lastFree) - dayNo(d) >= 7)) { lastFree = d; free.push(d); }
      else if (!n && d === shift(end, -1) && logged(days[shift(d, -1)])) { lastFree = d; free.push(d); }
      else break;
    }
    return { n, free, hoy: logged(days[end]) };
  }
  const monday = (d = today()) => shift(d, -((dayNo(d) + 3) % 7));
  const HIT = { p: (t, d, pl) => t.p >= pl.p * 0.9, fib: (t, d, pl) => t.fib >= pl.fib * 0.9, agua: (t, d, pl) => (d.agua || 0) >= pl.agua };
  const hits = (k, days, pl, from = '', to = '9999') => Object.entries(days).filter(([d, x]) => d >= from && d <= to && HIT[k](total(x), x, pl)).length;
  // El reto de la semana es lo que más flojo quedó la semana anterior.
  function reto(days, pl) {
    const m = monday(), a = shift(m, -7), b = shift(m, -1);
    const k = ['p', 'fib', 'agua'].map(k => [hits(k, days, pl, a, b), k]).sort((x, y) => x[0] - y[0])[0];
    const meta = Math.min(5, Math.max(3, k[0] + 1));
    return { k: k[1], meta, van: Math.min(meta, hits(k[1], days, pl, m)) };
  }
  const LOGROS = [
    ['primera', '1', 'Primera comida', 'Apunta una comida'], ['r3', '3', '3 días seguidos', 'Racha de 3 días'], ['r7', '7', 'Una semana', 'Racha de 7 días'], ['r14', '14', 'Dos semanas', 'Racha de 14 días'],
    ['r30', '30', 'Un mes', 'Racha de 30 días'], ['r100', '100', 'Cien días', 'Racha de 100 días'], ['c50', '50', '50 comidas', 'Apunta 50 comidas'], ['prot', 'P', 'Proteína al día', 'Llega a tu proteína 5 días'],
    ['fibra', 'F', 'Bien de fibra', 'Llega a tu fibra 5 días'], ['agua', 'A', 'Bien hidratado', 'Llega a tu agua 5 días'], ['peso', 'kg', 'Constante', 'Apunta tu peso 4 veces'], ['ajuste', '✓', 'Plan a medida', 'Ajusta el plan con tus datos'],
  ];
  function awards(p, pl, days, weights) {
    const s = streak(days).n, c = Object.values(days).reduce((n, d) => n + meals(d).length, 0);
    return Object.entries({ primera: c >= 1, r3: s >= 3, r7: s >= 7, r14: s >= 14, r30: s >= 30, r100: s >= 100, c50: c >= 50, prot: hits('p', days, pl) >= 5, fibra: hits('fib', days, pl) >= 5, agua: hits('agua', days, pl) >= 5, peso: points(weights).length >= 4, ajuste: !!p.kDesde }).filter(x => x[1]).map(x => x[0]);
  }
  // Entrenos: cada aviso del reloj es «Inicio» o «Fin <tipo>» con su hora. Se emparejan; un fin sin inicio queda sin duración.
  function sessions(ev) {
    const r = []; let ini = 0, fin = 0;
    for (const e of [...ev].sort((a, b) => a.t - b.t)) {
      const m = /^\s*(inicio|fin)\b[\s:.-]*(.*)/i.exec(String(e.x || '').split('\n')[0]); if (!m) continue;
      if (m[1].toLowerCase() === 'inicio') { ini = e.t; continue; }
      const ok = ini && e.t - ini <= 6 * 36e5;
      if (!ok && fin && e.t - fin < 3 * 6e4) continue; // el mismo fin avisado dos veces
      r.push({ id: 'g' + e.id, t: ok ? ini : e.t, m: ok ? Math.max(1, Math.round((e.t - ini) / 6e4)) : 0, n: m[2].trim().slice(0, 40) || 'Entreno' }); ini = 0; fin = e.t;
    }
    return r;
  }
  const workouts = by => Object.entries(by || {}).filter(([, e]) => e).map(([id, e]) => ({ id, d: iso(new Date(e.t)), ...e })).sort((a, b) => a.t - b.t);
  // El nivel de actividad ya incluye los entrenos: no se suman, pero tras 4 semanas se comprueba si el nivel elegido encaja.
  function nivel(p, by) {
    const w = workouts(by), hoy = today(), a = shift(hoy, -28);
    if (!w.length || w[0].d > a || p.kDesde || (p.nivelNo && dayNo(hoy) - dayNo(p.nivelNo) < 60)) return null;
    const n = new Set(w.filter(e => e.d >= a && e.d < hoy && (!e.m || e.m >= 20)).map(e => e.d)).size / 4;
    const act = p.act === 'sed' ? (n >= 1 ? 'lig' : '') : p.act === 'lig' ? (n >= 4 ? 'mod' : '') : p.act === 'mod' ? (n >= 5.75 ? 'alt' : n < 2 ? 'lig' : '') : '';
    return act ? { n, act } : null;
  }
  return { sessions, workouts, nivel, streak, monday, reto, awards, LOGROS, logged, ACT, num, iso, today, shift, dayNo, age, bmi, check, plan, meals, total, points, trend, adapt };
})();
if (typeof module !== 'undefined') module.exports = Logic;
