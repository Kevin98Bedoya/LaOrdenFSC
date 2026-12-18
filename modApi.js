// API HTTP para el mod de Spiral Knights (mod-rangos).
// GET /api/party?names=Lider,Compa2,Compa3,Compa4   (el primero es quien sube de rango)
// POST /api/link  {code, knight}   (canjea un código de /vincular)
// POST /api/focus {names:[quien_sube, compa2, ...]}   (/subir: fija quién sube de rango; lo ven los demás mods)
// GET  /api/focus?name=Caballero&since=ID   (los mods consultan si su party tiene un objetivo nuevo)
// POST /api/kills {me, names:[...], state:'running'|'finished', counts:{"25":[otros,slags,oilers],"26":[..],"27":[..]}}
//   (cada mod cuenta lo que ve morir; el bot junta lo de todo el equipo y devuelve el MAYOR de cada contador)
// En una subida a S / S+ el POST genera además los roles aleatorios oficiales (modRoles.js): cada mod recibe los suyos (myRoles).
// Cabecera obligatoria: x-api-key = MOD_API_KEY
const { getUserRank, getUserHistory, RANGOS, getRankIndex } = require('./utils');
const { computeTarget } = require('./timeCalc');
const { userOfKnight, redeem, link, validKnightName } = require('./links');
const { generateOfficialRoles } = require('./modRoles');

const CACHE_MS = 60 * 1000;
const MEMBERS = Symbol('members'); // GuildMember de cada caballero en resolveParty; JSON.stringify no lo incluye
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
            if (match) {
                result = { member: match, source: 'nickname' };
                // Vinculación automática: si el APODO del servidor es exactamente el nombre del caballero (y ese
                // caballero aún no está vinculado), se guarda el vínculo para que no dependa de que el apodo no cambie.
                if (match.nickname && match.nickname.toLowerCase() === key && validKnightName(name)) {
                    const linked = link(match.id, name);
                    if (linked.ok) console.log(`[VINCULOS] Vínculo automático por apodo: ${name} -> ${match.id}`);
                    else console.warn(`[VINCULOS] No se vinculó "${name}" automáticamente: ${linked.message}`);
                }
            }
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
    const members = [];
    for (const name of names) {
        const { member, source } = await findMember(guild, name);
        const history = member ? getUserHistory(member) : null;
        members.push(member || null);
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
        [MEMBERS]: members,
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
const lastSeen = new Map(); // caballero (minúsculas) -> última vez que su mod consultó /api/focus
const MOD_ALIVE_MS = 20 * 1000;
const touch = name => lastSeen.set(String(name).toLowerCase(), Date.now());
const hasMod = name => Date.now() - (lastSeen.get(String(name).toLowerCase()) || 0) < MOD_ALIVE_MS;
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

// Objetivo tal como lo ve un caballero: sin los roles de los demás (el mod de cada uno solo recibe los suyos).
function focusJson(focus, knight) {
    const { roles, ...rest } = focus;
    const mine = roles ? roles.get(String(knight).toLowerCase()) : null;
    return { ...rest, changed: true, myRoles: mine || null };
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

            touch(names[0]); // quien escribe /subir tiene el mod
            const result = await resolveParty(guild, names);
            if (!result.ok) return send(res, 200, result); // no cumple: el objetivo anterior se mantiene

            // Subir a S o S+ exige roles aleatorios: se generan ya, y consumen uno de los 3 intentos de quien sube.
            let roles = null;
            if (result.isSRankUp) {
                roles = await generateOfficialRoles({ guild, names, members: result[MEMBERS], nextRank: result.nextRank, hasMod });
                if (!roles.ok) return send(res, 200, { ok: false, reason: roles.reason, message: roles.message });
            }

            const focus = { id: nextFocusId(), at: Date.now(), ranker: names[0], names, ...result, roles: roles ? roles.byKnight : null, attemptsLeft: roles ? roles.attemptsLeft : null };
            delete focus[MEMBERS];
            pruneFocus();
            for (const name of names) focusByKnight.set(name.toLowerCase(), focus);
            send(res, 200, focusJson(focus, names[0]));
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
    touch(name);
    const since = Number(url.searchParams.get('since')) || 0;

    const focus = focusByKnight.get(name);
    if (!focus || focus.at < Date.now() - FOCUS_TTL_MS || focus.id <= since) {
        return send(res, 200, { ok: true, changed: false });
    }
    send(res, 200, focusJson(focus, name));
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

// ---- enemigos matados por el equipo (/api/kills) ----
// Un mod solo cuenta los monstruos que ve morir: quien sale de la misión (WormHole) en plena animación de un Trojan no lo
// cuenta, aunque lo haya matado. Cada mod manda sus contadores y se toma el mayor de cada uno entre todo el equipo.
// Una sesión es la run de un equipo (los mismos nombres, ordenados). Acaba cuando alguien manda 'finished'; se da un margen
// para que los demás consulten, y después la siguiente run empieza una sesión nueva.
const KILLS_GRACE_MS = 90 * 1000;
const KILLS_IDLE_MS = 2 * 60 * 60 * 1000;
const KILL_DEPTHS = ['25', '26', '27'];
const killSessions = new Map(); // nombres ordenados en minúsculas -> { at, finishedAt, counts }

function parseCounts(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const counts = {};
    for (const depth of KILL_DEPTHS) {
        const arr = raw[depth];
        if (!Array.isArray(arr) || arr.length !== 3) return null;
        if (!arr.every(n => Number.isInteger(n) && n >= 0 && n <= 1000)) return null;
        counts[depth] = arr;
    }
    return counts;
}

function mergeKills(names, state, counts) {
    const now = Date.now();
    for (const [key, session] of killSessions) if (now - session.at > KILLS_IDLE_MS) killSessions.delete(key);

    const key = names.map(n => n.toLowerCase()).sort().join(',');
    let session = killSessions.get(key);
    if (session && session.finishedAt && now - session.finishedAt > KILLS_GRACE_MS) session = null; // la run anterior ya acabó
    if (!session) {
        session = { at: now, finishedAt: 0, counts: Object.fromEntries(KILL_DEPTHS.map(d => [d, [0, 0, 0]])) };
        killSessions.set(key, session);
    }
    session.at = now;
    if (state === 'finished' && !session.finishedAt) session.finishedAt = now;
    for (const depth of KILL_DEPTHS) {
        counts[depth].forEach((n, i) => { if (n > session.counts[depth][i]) session.counts[depth][i] = n; });
    }
    return session.counts;
}

function handleKillsPost(req, res) {
    readJsonBody(req, res, data => {
        const names = Array.isArray(data.names) ? data.names.map(n => String(n).trim()).filter(Boolean) : [];
        const problem = validateNames(names, 2);
        if (problem) return send(res, 400, { ok: false, reason: 'names', message: problem });
        if (!names.some(n => n.toLowerCase() === String(data.me || '').trim().toLowerCase())) {
            return send(res, 400, { ok: false, reason: 'names', message: 'El caballero no está en el equipo.' });
        }
        if (data.state !== 'running' && data.state !== 'finished') {
            return send(res, 400, { ok: false, reason: 'state', message: 'Estado no válido.' });
        }
        const counts = parseCounts(data.counts);
        if (!counts) return send(res, 400, { ok: false, reason: 'counts', message: 'Contadores no válidos.' });
        send(res, 200, { ok: true, counts: mergeKills(names, data.state, counts) });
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
    } else if (req.method === 'POST' && url.pathname === '/api/kills') {
        handleKillsPost(req, res);
    } else if (req.method === 'GET' && url.pathname === '/api/focus') {
        handleFocusGet(url, res);
    } else {
        send(res, 404, { ok: false, reason: 'not_found', message: 'Ruta desconocida.' });
    }
    return true;
}

module.exports = { handleApi };
