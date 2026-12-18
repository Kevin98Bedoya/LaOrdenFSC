// API HTTP para el mod de Spiral Knights (mod-rangos).
// GET /api/party?names=Lider,Compa2,Compa3,Compa4   (el primero es quien sube de rango)
// POST /api/link  {code, knight}   (canjea un código de /vincular)
// POST /api/focus {names:[quien_sube, compa2, ...]}   (/subir: fija quién sube de rango; lo ven los demás mods)
// GET  /api/focus?name=Caballero&since=ID   (los mods consultan si su party tiene un objetivo nuevo)
// Cabecera obligatoria: x-api-key = MOD_API_KEY
const { getUserRank, getUserHistory, RANGOS, getRankIndex } = require('./utils');
const { computeTarget } = require('./timeCalc');
const { userOfKnight, redeem } = require('./links');

const CACHE_MS = 60 * 1000;
const memberCache = new Map(); // nombre en minúsculas -> { at, member }

function send(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
}

// Primero el vínculo guardado (caballero -> cuenta de Discord); si no hay, se prueba que el apodo, el nombre global
// o el usuario coincida exactamente (sin mayúsculas) con el nombre del caballero.
async function findMember(guild, name) {
    const key = name.toLowerCase();
    const cached = memberCache.get(key);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.result;

    let result = { member: null, source: 'none' };
    try {
        const userId = userOfKnight(name);
        if (userId) {
            const member = await guild.members.fetch(userId).catch(() => null);
            if (member) result = { member, source: 'link' };
        }
        if (!result.member) {
            const results = await guild.members.search({ query: name, limit: 10 });
            const match = results.find(m => [m.nickname, m.user.globalName, m.user.username, m.displayName]
                .some(n => n && n.toLowerCase() === key));
            if (match) result = { member: match, source: 'nickname' };
        }
    } catch (error) {
        console.warn(`[MOD-API] No se pudo buscar a "${name}":`, error.message);
        return result; // no se cachea un fallo de red
    }
    memberCache.set(key, { at: Date.now(), result });
    return result;
}

// Devuelve un mensaje de error si la lista de nombres no vale, o null.
function validateNames(names, min = 1) {
    if (names.length < min || names.length > 4) {
        return min > 1 ? 'Indica de 2 a 4 caballeros.' : 'Indica de 1 a 4 nombres separados por comas.';
    }
    if (names.some(n => typeof n !== 'string' || n.length > 32)) return 'Nombre no válido.';
    if (new Set(names.map(n => n.toLowerCase())).size !== names.length) return 'Hay nombres repetidos.';
    return null;
}

// Busca el rango de cada uno (names[0] es quien sube) y calcula el tiempo objetivo.
async function resolveParty(guild, names) {
    const players = [];
    for (const name of names) {
        const { member, source } = await findMember(guild, name);
        const history = member ? getUserHistory(member) : null;
        players.push({
            name,
            found: !!member,
            source,
            currentRank: member ? getUserRank(member) : 'Sin-Rango',
            previousRank: history ? history.rankName : null
        });
    }

    // Los compañeros sin vincular no cuentan como Sin-Rango: se les asigna 2 rangos por encima del más alto del equipo
    // (tope S+). Así no se aprovecha no vincularse para conseguir un tiempo más fácil. Quien sube (el primero) nunca se
    // asume; si nadie está vinculado, no hay referencia y siguen siendo Sin-Rango.
    const linked = players.filter(p => p.found);
    if (linked.length > 0) {
        const top = Math.max(...linked.map(p => getRankIndex(p.currentRank)));
        const assumed = RANGOS[Math.min(RANGOS.length - 1, top + 2)].name;
        players.forEach((p, i) => {
            if (i > 0 && !p.found) {
                p.currentRank = assumed;
                p.assumed = true;
            }
        });
    }

    const result = computeTarget(players);
    return {
        ...result,
        players: players.map(p => ({ name: p.name, found: p.found, source: p.source, assumed: !!p.assumed, rank: p.currentRank, previousRank: p.previousRank }))
    };
}

async function handleParty(url, res, client) {
    const guild = client.guilds.cache.get(process.env.GUILD_ID);
    if (!guild) return send(res, 503, { ok: false, reason: 'no_guild', message: 'El bot aún no está listo.' });

    const names = (url.searchParams.get('names') || '').split(',').map(n => n.trim()).filter(Boolean);
    const problem = validateNames(names);
    if (problem) return send(res, 400, { ok: false, reason: 'names', message: problem });

    send(res, 200, await resolveParty(guild, names));
}

// ---- objetivo de la party (/subir) ----
// En memoria: caballero (minúsculas) -> objetivo vigente de su party. Cada /subir válido crea un objetivo nuevo con un id
// creciente que sustituye al anterior para todos los de esa party; uno que no cumple los requisitos no cambia nada.
const FOCUS_TTL_MS = 6 * 60 * 60 * 1000;
const focusByKnight = new Map();
let focusSeq = 0;

function nextFocusId() {
    focusSeq = Math.max(focusSeq + 1, Date.now()); // sigue creciendo aunque el bot se reinicie
    return focusSeq;
}

function pruneFocus() {
    const limit = Date.now() - FOCUS_TTL_MS;
    for (const [key, focus] of focusByKnight) if (focus.at < limit) focusByKnight.delete(key);
}

function readJsonBody(req, res, onData) {
    let body = '';
    req.on('data', chunk => {
        body += chunk;
        if (body.length > 2048) req.destroy();
    });
    req.on('end', () => {
        let data;
        try {
            data = JSON.parse(body);
        } catch {
            return send(res, 400, { ok: false, reason: 'json', message: 'Cuerpo no válido.' });
        }
        onData(data);
    });
}

// POST /api/focus  { "names": ["QuienSube", "Compa2", ...] }
async function handleFocusPost(req, res, client) {
    const guild = client.guilds.cache.get(process.env.GUILD_ID);
    if (!guild) return send(res, 503, { ok: false, reason: 'no_guild', message: 'El bot aún no está listo.' });

    readJsonBody(req, res, async data => {
        try {
            const names = Array.isArray(data.names) ? data.names.map(n => String(n).trim()).filter(Boolean) : [];
            const problem = validateNames(names, 2);
            if (problem) return send(res, 400, { ok: false, reason: 'names', message: problem });

            const result = await resolveParty(guild, names);
            if (!result.ok) return send(res, 200, result); // no cumple: el objetivo anterior se mantiene

            const focus = { id: nextFocusId(), at: Date.now(), ranker: names[0], names, ...result };
            pruneFocus();
            for (const name of names) focusByKnight.set(name.toLowerCase(), focus);
            send(res, 200, { ...focus, changed: true });
        } catch (error) {
            console.error('[MOD-API] Error:', error);
            send(res, 500, { ok: false, reason: 'error', message: 'Error interno del bot.' });
        }
    });
}

// GET /api/focus?name=Caballero&since=ID  -> { ok, changed, ...objetivo } (changed solo si hay uno más nuevo que `since`)
function handleFocusGet(url, res) {
    const name = (url.searchParams.get('name') || '').trim().toLowerCase();
    if (!name) return send(res, 400, { ok: false, reason: 'names', message: 'Falta el nombre del caballero.' });
    const since = Number(url.searchParams.get('since')) || 0;

    const focus = focusByKnight.get(name);
    if (!focus || focus.at < Date.now() - FOCUS_TTL_MS || focus.id <= since) {
        return send(res, 200, { ok: true, changed: false });
    }
    send(res, 200, { ...focus, changed: true });
}

// POST /api/link  { "code": "ABC123", "knight": "NombreDelCaballero" }
function handleLink(req, res) {
    let body = '';
    req.on('data', chunk => {
        body += chunk;
        if (body.length > 1024) req.destroy();
    });
    req.on('end', () => {
        let data;
        try {
            data = JSON.parse(body);
        } catch {
            return send(res, 400, { ok: false, reason: 'json', message: 'Cuerpo no válido.' });
        }
        const result = redeem(data.code, data.knight);
        if (result.ok) memberCache.delete(String(data.knight).trim().toLowerCase());
        send(res, result.ok ? 200 : 400, result);
    });
}

// Devuelve true si la petición era de la API (y ya fue respondida).
function handleApi(req, res, client) {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return false;

    const key = process.env.MOD_API_KEY;
    if (!key || req.headers['x-api-key'] !== key) {
        send(res, 401, { ok: false, reason: 'auth', message: 'Clave no válida.' });
        return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/party') {
        handleParty(url, res, client).catch(error => {
            console.error('[MOD-API] Error:', error);
            send(res, 500, { ok: false, reason: 'error', message: 'Error interno del bot.' });
        });
    } else if (req.method === 'POST' && url.pathname === '/api/link') {
        handleLink(req, res);
    } else if (req.method === 'POST' && url.pathname === '/api/focus') {
        handleFocusPost(req, res, client);
    } else if (req.method === 'GET' && url.pathname === '/api/focus') {
        handleFocusGet(url, res);
    } else {
        send(res, 404, { ok: false, reason: 'not_found', message: 'Ruta desconocida.' });
    }
    return true;
}

module.exports = { handleApi };
