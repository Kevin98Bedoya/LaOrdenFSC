const { SlashCommandBuilder } = require('discord.js');
const { link, validKnightName } = require('../links');

// Los permisos (Administrador u Oficial) y el canal se comprueban en index.js (adminCommands).
module.exports = {
    data: new SlashCommandBuilder()
        .setName('vincular-forzar')
        .setDescription('Vincula un caballero con un usuario sin pasar por el juego (solo oficiales).')
        .addUserOption(option => option.setName('usuario').setDescription('Cuenta de Discord').setRequired(true))
        .addStringOption(option => option.setName('caballero').setDescription('Nombre exacto del caballero en el juego').setRequired(true)),
    async execute(interaction) {
        const user = interaction.options.getUser('usuario');
        const knight = interaction.options.getString('caballero').trim();

        if (!validKnightName(knight)) {
            return interaction.reply({ content: '❌ Nombre de caballero no válido (hasta 20 caracteres: letras, números, espacios, guion, punto o apóstrofe).', ephemeral: true });
        }

        const result = link(user.id, knight);
        if (!result.ok) return interaction.reply({ content: `❌ ${result.message}`, ephemeral: true });

        const moved = result.previous && result.previous !== user.id ? ` (antes estaba vinculado a <@${result.previous}>)` : '';
        await interaction.reply({ content: `✅ **${knight}** quedó vinculado a <@${user.id}>${moved}.`, allowedMentions: { parse: [] } });
    },
};
