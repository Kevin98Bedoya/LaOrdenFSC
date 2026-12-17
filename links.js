// Vínculos entre caballeros de Spiral Knights y cuentas de Discord, guardados en vinculos.json.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILE = process.env.LINKS_FILE || path.join(__dirname, 'vinculos.json');
const MAX_KNIGHTS_PER_USER = 6;
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin 0/O/1/I/L para evitar confusiones

// { "<caballero en minúsculas>": { name: "Nombre", userId: "123", at: 1700000000000 } }
let links = {};
// código -> { userId, expires }
const codes = new Map();

function load() {
    try {
        links = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT') console.error('[VINCULOS] No se pudo leer el archivo, se empieza vacío:', error.message);
        links = {};
    }
}

// Escritura atómica: primero a un temporal y luego se renombra, para no dejar el archivo a medias.
function save() {
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(links, null, 2), 'utf8');
    fs.renameSync(tmp, FILE);
}

const keyOf = (name) => String(name).trim().toLowerCase();

function validKnightName(name) {
    // Nombres de caballero: letras, números, espacios, guiones y apóstrofes; hasta 20 caracteres.
    return typeof name === 'string' && /^[\p{L}\p{N} _'.-]{1,20}$/u.test(name.trim());
}

function knightsOf(userId) {
    return Object.values(links).filter(l => l.userId === userId).map(l => l.name);
}

function userOfKnight(name) {
    const entry = links[keyOf(name)];
    return entry ? entry.userId : null;
}

// Crea un vínculo. Si el caballero ya estaba vinculado a otra cuenta, pasa a la nueva (el código demuestra que es suyo).
function link(userId, name) {
    name = name.trim();
    const key = keyOf(name);
    const previous = links[key] ? links[key].userId : null;
    if (previous !== userId && knightsOf(userId).length >= MAX_KNIGHTS_PER_USER) {
        return { ok: false, reason: 'limit', message: `Ya tienes ${MAX_KNIGHTS_PER_USER} caballeros vinculados. Desvincula uno primero.` };
    }
    links[key] = { name, userId, at: Date.now() };
    save();
    return { ok: true, previous };
}

function unlink(name) {
    const key = keyOf(name);
    const entry = links[key];
    if (!entry) return null;
    delete links[key];
    save();
    return entry;
}

function purgeCodes() {
    const now = Date.now();
    for (const [code, data] of codes) if (data.expires <= now) codes.delete(code);
}

// Un código activo por cuenta: pedir otro anula el anterior.
function createCode(userId) {
    purgeCodes();
    for (const [code, data] of codes) if (data.userId === userId) codes.delete(code);

    let code;
    do {
        code = Array.from(crypto.randomBytes(6), b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
    } while (codes.has(code));

    codes.set(code, { userId, expires: Date.now() + CODE_TTL_MS });
    return { code, minutes: CODE_TTL_MS / 60000 };
}

// Canjea un código desde el juego: vincula el caballero que lo envía con la cuenta que lo pidió.
function redeem(code, knightName) {
    purgeCodes();
    if (!validKnightName(knightName)) return { ok: false, reason: 'name', message: 'Nombre de caballero no válido.' };

    const entry = codes.get(String(code || '').trim().toUpperCase());
    if (!entry) return { ok: false, reason: 'code', message: 'Código no válido o caducado. Pide uno nuevo con /vincular en Discord.' };

    const result = link(entry.userId, knightName);
    if (!result.ok) return result;
    codes.delete(String(code).trim().toUpperCase());
    return { ok: true, userId: entry.userId, knight: knightName.trim() };
}

load();

module.exports = { MAX_KNIGHTS_PER_USER, validKnightName, knightsOf, userOfKnight, link, unlink, createCode, redeem };
