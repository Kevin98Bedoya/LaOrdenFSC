// Cálculo del tiempo objetivo de una party. Lógica compartida por /tiempo y por la API del mod.
const { RANGOS, getRankData, getRankIndex } = require('./utils');

// Tiempo en segundos de un rango según el tamaño de la party (4, 3 o 2).
function baseTimeFor(rankData, playerCount) {
    if (playerCount === 3) return rankData.time3p;
    if (playerCount === 2) return rankData.time2p;
    return rankData.time;
}

// Si el jugador tuvo un rango mayor en una temporada anterior, su tiempo mezcla 2/3 del actual y 1/3 del anterior.
function calculateWeightedTime(currentRankName, previousRankName, playerCount = 4) {
    const currentData = getRankData(currentRankName);
    const baseTime = baseTimeFor(currentData, playerCount);

    if (previousRankName) {
        const cIndex = getRankIndex(currentRankName);
        const pIndex = getRankIndex(previousRankName);

        // Penalizar solo si el rango anterior era mayor (mejor) que el actual
        if (pIndex > cIndex) {
            const prevTime = baseTimeFor(getRankData(previousRankName), playerCount);
            return (baseTime * (2 / 3)) + (prevTime * (1 / 3));
        }
    }

    return baseTime;
}

// Tiempo fijo cuando hay jugadores Sin-Rango en la party.
function sinRangoSeconds(playerCount) {
    if (playerCount === 3) return 17 * 60 + 20;
    if (playerCount === 2) return 18 * 60 + 25;
    return 17 * 60;
}

/**
 * players[0] es quien sube de rango. Cada jugador: { name, currentRank, previousRank }.
 * Devuelve el rango al que sube, el tiempo objetivo y los avisos.
 */
function computeTarget(players) {
    const playerCount = players.length;
    const p1 = players[0];
    const p1Index = getRankIndex(p1.currentRank);

    if (playerCount < 2 || playerCount > 4) {
        return { ok: false, reason: 'size', message: 'Solo se calculan parties de 2, 3 o 4 jugadores.' };
    }
    if (p1.currentRank === 'S+') {
        return { ok: false, reason: 'max', message: `${p1.name} ya es S+ y no puede subir más de rango.` };
    }

    const nextRankData = RANGOS[p1Index + 1];
    const nextRank = nextRankData.name;
    const isSRankUp = nextRank === 'S' || nextRank === 'S+';

    // Regla de 2 rangos de diferencia: bloquea la subida a S/S+, solo avisa en el resto.
    const warnings = [];
    for (let i = 1; i < playerCount; i++) {
        if (p1Index >= getRankIndex(players[i].currentRank) + 2) {
            if (isSRankUp) {
                return {
                    ok: false,
                    reason: 'rank_gap',
                    message: `${p1.name} tiene 2 o más rangos de diferencia con ${players[i].name}. No puede subir a ${nextRank} hasta que este compañero suba de rango.`
                };
            }
            warnings.push(`${p1.name} tiene 2 o más rangos de diferencia con ${players[i].name}: no podrá subir de rango hasta que este compañero suba.`);
        }
    }

    const sinRango = players.filter(p => p.currentRank === 'Sin-Rango');
    if (sinRango.length > 0) {
        const seconds = sinRangoSeconds(playerCount);
        return {
            ok: true,
            playerCount,
            nextRank,
            isSRankUp,
            targetSeconds: seconds,
            sinRango: true,
            warnings,
            rows: players.map(p => ({ name: p.name, rank: p.currentRank, seconds }))
        };
    }

    // Promedio ponderado por el peso de cada rango (el de quien sube se multiplica por el tamaño de la party).
    const p1Weight = nextRankData.weight * playerCount;
    const p1Seconds = calculateWeightedTime(nextRank, p1.previousRank, playerCount);
    let sumTotal = p1Seconds * p1Weight;
    let sumWeights = p1Weight;
    const rows = [{ name: p1.name, rank: p1.currentRank, seconds: p1Seconds, weight: p1Weight }];

    for (let i = 1; i < playerCount; i++) {
        const p = players[i];
        const weight = getRankData(p.currentRank).weight;
        const seconds = calculateWeightedTime(p.currentRank, p.previousRank, playerCount);
        sumTotal += seconds * weight;
        sumWeights += weight;
        rows.push({ name: p.name, rank: p.currentRank, seconds, weight });
    }

    return {
        ok: true,
        playerCount,
        nextRank,
        isSRankUp,
        targetSeconds: Math.floor(sumTotal / sumWeights),
        sinRango: false,
        warnings,
        rows
    };
}

module.exports = { calculateWeightedTime, computeTarget };
