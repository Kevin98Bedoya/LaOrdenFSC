// API HTTP para el mod de Spiral Knights (mod-rangos).
// GET /api/party?names=Lider,Compa2,Compa3,Compa4   (el primero es quien sube de rango)
// POST /api/link  {code, knight}   (canjea un código de /vincular)
// Cabecera obligatoria: x-api-key = MOD_API_KEY
const { getUserRank, getUserHistory } = require('./utils');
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

async function handleParty(url, res, client) {
    const guild = client.guilds.cache.get(process.env.GUILD_ID);
    if (!guild) return send(res, 503, { ok: false, reason: 'no_guild', message: 'El bot aún no está listo.' });

    const names = (url.searchParams.get('names') || '').split(',').map(n => n.trim()).filter(Boolean);
    if (names.length === 0 || names.length > 4) {
        return send(res, 400, { ok: false, reason: 'names', message: 'Indica de 1 a 4 nombres separados por comas.' });
    }
    if (new Set(names.map(n => n.toLowerCase())).size !== names.length) {
        return send(res, 400, { ok: false, reason: 'duplicates', message: 'Hay nombres repetidos.' });
    }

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

    const result = computeTarget(players);
    send(res, 200, { ...result, players: players.map(p => ({ name: p.name, found: p.found, source: p.source, rank: p.currentRank, previousRank: p.previousRank })) });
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
    } else {
        send(res, 404, { ok: false, reason: 'not_found', message: 'Ruta desconocida.' });
    }
    return true;
}

module.exports = { handleApi };
