const { SlashCommandBuilder } = require('discord.js');
const { createCode, knightsOf, MAX_KNIGHTS_PER_USER } = require('../links');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('vincular')
        .setDescription('Vincula tu caballero de Spiral Knights con tu cuenta de Discord (genera un código).'),
    async execute(interaction) {
        const knights = knightsOf(interaction.user.id);
        if (knights.length >= MAX_KNIGHTS_PER_USER) {
            return interaction.reply({ content: `❌ Ya tienes ${MAX_KNIGHTS_PER_USER} caballeros vinculados (${knights.join(', ')}). Usa \`/desvincular\` para quitar uno.`, ephemeral: true });
        }

        const { code, minutes } = createCode(interaction.user.id);
        const current = knights.length > 0 ? `\nCaballeros ya vinculados: **${knights.join(', ')}**.` : '';
        await interaction.reply({
            content: `🔗 Tu código es **\`${code}\`** (caduca en ${minutes} minutos y sirve una sola vez).\n` +
                `Entra al juego con el caballero que quieres vincular y escribe en el chat:\n\`/vincular ${code}\`${current}`,
            ephemeral: true
        });
    },
};
