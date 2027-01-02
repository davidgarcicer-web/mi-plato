// Sustituye los servicios de Claude: datos en IndexedDB del móvil y Gemini con la clave de la persona.
(() => {
  const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
  const open = new Promise((ok, no) => { const r = indexedDB.open('miplato', 1); r.onupgradeneeded = () => r.result.createObjectStore('docs'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const tx = async (mode, f) => { const d = await open; return new Promise((ok, no) => { const t = d.transaction('docs', mode), q = f(t.objectStore('docs')); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no({ code: t.error?.name === 'QuotaExceededError' ? 'quota_exceeded' : 'unavailable' }); }); };
  const merge = (a, b) => { const r = { ...a }; for (const k in b) r[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? merge(r[k] || {}, b[k]) : b[k]; return r; };
  const mem = new Map(), subs = new Set(), meta = { fromCache: false };
  const ready = (async () => { const [k, v] = await Promise.all([tx('readonly', s => s.getAllKeys()), tx('readonly', s => s.getAll())]); k.forEach((x, i) => mem.set(x, v[i])); navigator.storage?.persist?.(); })();
  const snap = id => ({ id, exists: mem.has(id), data: () => mem.get(id), metadata: meta });
  const save = async (id, v) => { v = JSON.parse(JSON.stringify(v)); await tx('readwrite', s => s.put(v, id)); mem.set(id, v); subs.forEach(f => f()); };
  const sub = (f, err) => { subs.add(f); ready.then(f, err); return () => subs.delete(f); };
  const col = {
    doc: id => ({ get: async () => (await ready, snap(id)), set: v => save(id, v), update: v => save(id, merge(mem.get(id), v)), onSnapshot: (n, e) => sub(() => n(snap(id)), e) }),
    where: (f, _, min) => ({ onSnapshot: (n, e) => sub(() => n({ docs: [...mem.keys()].filter(k => k.startsWith('day-') && mem.get(k)[f] >= min).map(snap), metadata: meta }), e) }),
  };

  let key = ''; try { key = localStorage.getItem('gkey') || ''; } catch {}
  const b64 = async f => {
    const im = await createImageBitmap(f).catch(() => { throw { code: 'image_rejected' }; }), k = Math.min(1, 1280 / Math.max(im.width, im.height)), c = document.createElement('canvas');
    c.width = im.width * k; c.height = im.height * k; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  };
  async function call(input, o = {}, json = false, k = key) {
    if (!k) throw { code: 'no_key' };
    const turns = typeof input === 'string' ? [{ role: 'user', content: input }] : input, contents = [];
    for (const t of turns) { const role = t.role === 'user' ? 'user' : 'model', p = { text: t.content }, l = contents[contents.length - 1]; l?.role === role ? l.parts.push(p) : contents.push({ role, parts: [p] }); }
    for (const f of [...(o.images || [])]) contents[contents.length - 1].parts.push({ inlineData: { mimeType: 'image/jpeg', data: await b64(f) } });
    let err = { code: 'upstream_error' };
    for (const m of MODELS) {
      let r; try { r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: 'POST', signal: o.signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': k }, body: JSON.stringify({ contents, generationConfig: json ? { responseMimeType: 'application/json' } : {} }) }); }
      catch (e) { throw { code: e.name === 'AbortError' ? 'cancelled' : 'upstream_error' }; }
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        const text = (d.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
        if (!text) throw { code: d.promptFeedback?.blockReason || d.candidates?.[0]?.finishReason === 'SAFETY' ? 'refused' : 'empty_completion' };
        o.onText?.({ text, delta: text }); return { text, truncated: d.candidates[0].finishReason === 'MAX_TOKENS' };
      }
      if (r.status === 401 || r.status === 403 || /API key/i.test(d.error?.message || '')) throw { code: 'bad_key' };
      err = { code: r.status === 429 ? 'rate_limited' : 'upstream_error' };
      if (![404, 429, 500, 503].includes(r.status)) break; // si un modelo está lleno o retirado, prueba el otro
    }
    throw err;
  }
  const sample = (i, o) => call(i, o);
  const parse = t => { const a = t.search(/[[{]/), b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']')); try { return JSON.parse(t.slice(a, b + 1)); } catch { return undefined; } };
  sample.json = async (i, o) => { // si llega mal formado (pasó 1 de cada 60 veces), se pide otra vez
    for (let n = 0; n < 2; n++) { const v = parse((await call(i, o, true)).text); if (v !== undefined) return v; }
    throw { code: 'invalid_json' };
  };
  sample.limits = async () => ({ images: { maxCount: 4, mediaTypes: ['image/jpeg', 'image/png', 'image/webp'] } });

  // Entrenos del reloj: Atajos escribe «Inicio» y «Fin <tipo>» en un repositorio privado de la persona, y aquí solo se leen.
  const REPO = 'mi-plato-entrenos'; let gh = {}; try { gh = JSON.parse(localStorage.getItem('gh') || '{}'); } catch {}
  const hub = async (path, k = gh.k, post) => {
    let r; try { r = await fetch('https://api.github.com' + path, { cache: 'no-store', ...(post ? { method: 'POST', body: JSON.stringify(post) } : {}), headers: { accept: 'application/vnd.github+json', authorization: 'Bearer ' + k } }); } catch { throw { code: 'offline' }; }
    if (!r.ok) throw { code: r.status === 401 ? 'bad_key' : r.status === 404 || (r.status === 403 && r.headers.get('x-ratelimit-remaining') !== '0') ? 'no_repo' : 'offline' };
    return r.json();
  };
  const GERR = { bad_key: 'GitHub dice que esa clave no es válida o ha caducado.', no_repo: `La clave no puede abrir ${REPO}. Revisa que le diste acceso y el permiso «Issues».`, offline: 'No hay conexión con GitHub. Inténtalo otra vez.' };
  const workouts = {
    on: () => !!gh.k, url: () => gh.u ? `https://api.github.com/repos/${gh.u}/${REPO}/issues/1/comments` : '', auth: () => 'Bearer ' + gh.k, why: e => GERR[e?.code] || GERR.offline,
    async connect(k) { try { const u = (await hub('/user', k)).login; const c = `/repos/${u}/${REPO}/issues`; await hub(c + '/1', k).catch(e => { if (e.code !== 'no_repo') throw e; return hub(c, k, { title: 'Entrenos' }); }); gh = { k, u }; // la primera vez crea la hoja donde anota Atajos
    } catch (e) { return GERR[e.code] || GERR.offline; } try { localStorage.setItem('gh', JSON.stringify(gh)); } catch { return 'Funciona, pero el móvil no me deja guardar la clave.'; } return ''; },
    off() { gh = {}; try { localStorage.removeItem('gh'); } catch {} },
    async events(from) { const r = []; for (let n = 1; n <= 5; n++) { const c = await hub(`/repos/${gh.u}/${REPO}/issues/1/comments?per_page=100&page=${n}&since=${new Date(from).toISOString()}`); r.push(...c.map(x => ({ id: x.id, t: Date.parse(x.created_at), x: x.body }))); if (c.length < 100) break; } return r; },
  };

  window.claude = {
    use: async n => ({ db: { collection: () => col }, user: { id: async () => 'yo' }, sample })[n] || null,
    local: {
      workouts,
      hasKey: () => !!key,
      async setKey(k) { try { await call('Responde solo: ok', {}, false, k); } catch (e) { if (e.code === 'bad_key') return 'Google dice que esa clave no es válida. Cópiala entera.'; if (e.code !== 'rate_limited') return 'No he podido probarla. Revisa la conexión y repite.'; } key = k; try { localStorage.setItem('gkey', k); } catch { return 'La IA funciona, pero el móvil no me deja guardar la clave.'; } return ''; },
      err: { no_key: 'Falta tu clave de Gemini. Ponla en la pestaña Plan.', bad_key: 'Google rechaza tu clave. Cámbiala en la pestaña Plan.', rate_limited: 'Has llegado al límite gratuito de Gemini. Prueba más tarde o apúntalo a mano.', refused: 'La IA no ha podido responder a eso. Prueba a decirlo de otra forma.', upstream_error: 'No hay conexión con Gemini. Inténtalo otra vez.' },
    },
  };
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
