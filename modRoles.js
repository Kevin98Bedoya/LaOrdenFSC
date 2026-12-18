// Roles aleatorios oficiales para subir a S / S+ desde el mod de Spiral Knights (/subir en el juego).
// Reutiliza la lógica de rolesHelper.js (la misma del botón 🎲 de /tiempo): mismos intentos (3 cada 2 horas, anotados en
// el hilo comandos-bot-caché), mismo embed oficial y mismos MD a cada jugador. Lo nuevo es que devuelve los roles de cada
// caballero para que su mod los escriba en su chat, y que avisa por MD a quien sube de los compañeros que no tienen el mod.
const { asignarDuo, asignarTrio, asignarSquad } = require('./rolesHelper');
const { getRankEmoji } = require('./utils');

const TICKET_WINDOW_MS = 2 * 60 * 60 * 1000;
const MAX_TICKETS = 3;
const OFFICIAL_CHANNEL_NAME = '🕹️comandos-bot';

// Secciones en el orden en que se muestran: [clave del rol, etiqueta].
const LINES = [
    [['D24', 'Estatuas']],
    [['D25', 'Habitaciones']],
    [['D26A1', 'Arena 1'], ['D26Last', 'Última'], ['D26Bump', 'Slags']],
    [['D27Box', 'Cajas'], ['D27Wolver', 'Wolver'], ['D27Last', 'Última']],
    [['D28Water', 'Agua'], ['D28Boost', 'Boost']]
];

// Texto plano (sin emojis, el chat del juego no los dibuja) con los roles de un jugador, una línea por piso.
function roleLines(player) {
    const lines = [];
    for (const group of LINES) {
        const parts = group
            .filter(([key]) => player.roles[key])
            .map(([key, label]) => `${label}: ${player.roles[key].text.replace(/\s*\(.*?\)\s*$/, '')}`);
        if (parts.length === 0) continue;
        lines.push(`${group[0][0].slice(0, 3)}: ${parts.join(' | ')}`);
    }
    return lines;
}

async function findTicketThread(guild) {
    try {
        const active = await guild.channels.fetchActiveThreads();
        const thread = active.threads.find(t => t.name === 'comandos-bot-caché');
        if (thread) return thread;
    } catch (error) {
        console.warn('[MOD-ROLES] No se pudieron leer los hilos activos:', error.message);
    }
    return guild.channels.cache.find(c => c.name === 'comandos-bot-caché') || null;
}

// Intentos gastados por un usuario en las últimas 2 horas (los mismos mensajes TICKET S/S+ que escribe /tiempo).
async function readTickets(thread, userId) {
    if (!thread) return [];
    const oldest = Date.now() - TICKET_WINDOW_MS;
    const messages = await thread.messages.fetch({ limit: 100 });
    const tickets = [];
    messages.forEach(msg => {
        if (msg.createdTimestamp >= oldest && msg.content.includes(`USER: ${userId}`) && msg.content.includes('TICKET S/S+')) {
            tickets.push(msg.createdTimestamp);
        }
    });
    return tickets.sort((a, b) => a - b);
}

function remainingText(tickets) {
    const ms = tickets[tickets.length - 1] + TICKET_WINDOW_MS - Date.now();
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    const s = String(total % 60).padStart(2, '0');
    return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
}

function officialChannel(guild) {
    if (process.env.ROLES_CHANNEL_ID) {
        const channel = guild.channels.cache.get(process.env.ROLES_CHANNEL_ID);
        if (channel) return channel;
        console.warn('[MOD-ROLES] ROLES_CHANNEL_ID no es un canal de este servidor; se busca por nombre.');
    }
    return guild.channels.cache.find(c => c.name === OFFICIAL_CHANNEL_NAME && c.isTextBased()) || null;
}

/**
 * Genera los roles oficiales de una subida a S / S+.
 *  - names: caballeros, el primero es quien sube.   - members: GuildMember (o null) de cada uno, en el mismo orden.
 *  - nextRank: 'S' o 'S+'.   - hasMod(name): true si ese caballero tiene el mod (lo está consultando al bot).
 * Devuelve { ok:false, reason, message } o { ok:true, byKnight: Map(minúsculas -> {lines, wormhole}), attemptsLeft, noMod }.
 */
async function generateOfficialRoles({ guild, names, members, nextRank, hasMod }) {
    // Los compañeros sin vincular (members[i] == null) juegan igual: cuentan como rango alto, no reciben MD y sus roles se
    // los dice quien sube. Quien sube sí tiene que estar en Discord: de él salen los intentos y los MD.
    if (!members[0]) {
        return { ok: false, reason: 'unlinked', message: `${names[0]} no está vinculado a Discord. Usa /vincular en Discord y luego /vincular CODIGO en el juego.` };
    }
    const real = members.filter(Boolean);
    if (new Set(real.map(m => m.id)).size !== real.length) {
        return { ok: false, reason: 'duplicated', message: 'Dos caballeros del equipo son de la misma cuenta de Discord. Para subir a S o S+ deben ser jugadores distintos.' };
    }

    const ranker = members[0];
    const thread = await findTicketThread(guild);
    const tickets = await readTickets(thread, ranker.id);
    if (tickets.length >= MAX_TICKETS) {
        return {
            ok: false,
            reason: 'tickets',
            message: `Has agotado tus ${MAX_TICKETS} intentos de roles aleatorios para subir a ${nextRank}. Espera ${remainingText(tickets)} para regenerarlos.`
        };
    }
    if (thread) {
        await thread.send(`TICKET S/S+ | USER: ${ranker.id} | NAME: ${names[0]} | DATE: <t:${Math.floor(Date.now() / 1000)}:F>`);
    }

    const assignments = members.map((member, i) => ({
        user: member ? member.user : null,
        isFake: !member, // sin cuenta de Discord: no hay MD (los helpers se saltan a los isFake)
        displayName: member ? member.displayName || names[i] : names[i],
        isVoltedge: false,
        roles: {}
    }));

    // Salida de los helpers: el embed oficial va al canal fijo y cualquier fallo de MD también.
    const channel = officialChannel(guild);
    const post = async options => {
        if (!channel) return;
        try { await channel.send(options); } catch (error) { console.warn('[MOD-ROLES] No pude escribir en el canal oficial:', error.message); }
    };
    const out = { channel: { send: post }, reply: post };
    const official = `VÁLIDA PARA SUBIDA A RANGO ${getRankEmoji(nextRank, guild)} ${nextRank} DE ${assignments[0].displayName} (generada desde el juego)`;

    if (assignments.length === 2) await asignarDuo(out, assignments, '', official);
    else if (assignments.length === 3) await asignarTrio(out, assignments, '', official);
    else await asignarSquad(out, assignments, '', official);

    const byKnight = new Map();
    assignments.forEach((p, i) => byKnight.set(names[i].toLowerCase(), { lines: roleLines(p), wormhole: !!p.wormhole }));

    // Quien sube recibe por MD los roles de los compañeros que no tienen el mod, para que se los diga.
    const noMod = names.filter((n, i) => i > 0 && !hasMod(n));
    if (noMod.length > 0) {
        let text = `📋 **Roles de los compañeros que no tienen el mod** (${nextRank}):\n`;
        for (const name of noMod) {
            const info = byKnight.get(name.toLowerCase());
            const unlinked = !members[names.findIndex(n => n.toLowerCase() === name.toLowerCase())];
            text += `\n**${name}**${unlinked ? ' (sin vincular: no recibe MD)' : ''}${info.wormhole ? ' ⚠️ necesita Wormhole' : ''}\n${info.lines.join('\n')}\n`;
        }
        text += '\n*Ellos también recibieron sus roles por MD si tienen los MD abiertos.*';
        try { await ranker.user.send(text); } catch (error) { console.warn('[MOD-ROLES] No pude enviar el MD a quien sube:', error.message); }
    }

    return { ok: true, byKnight, attemptsLeft: MAX_TICKETS - tickets.length - 1, noMod };
}

module.exports = { generateOfficialRoles, roleLines };
