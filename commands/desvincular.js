const { SlashCommandBuilder } = require('discord.js');
const { userOfKnight, unlink, knightsOf } = require('../links');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('desvincular')
        .setDescription('Quita el vínculo de un caballero con su cuenta de Discord.')
        .addStringOption(option => option.setName('caballero').setDescription('Nombre del caballero a desvincular').setRequired(true)),
    async execute(interaction) {
        const knight = interaction.options.getString('caballero').trim();
        const owner = userOfKnight(knight);

        if (!owner) {
            const mine = knightsOf(interaction.user.id);
            const hint = mine.length > 0 ? ` Tus caballeros vinculados: ${mine.join(', ')}.` : '';
            return interaction.reply({ content: `❌ **${knight}** no está vinculado.${hint}`, ephemeral: true });
        }

        const isAdmin = interaction.memberPermissions && interaction.memberPermissions.has('Administrator');
        const isOficial = interaction.member && interaction.member.roles && interaction.member.roles.cache.some(r => r.name.toLowerCase() === 'oficial');
        if (owner !== interaction.user.id && !isAdmin && !isOficial) {
            return interaction.reply({ content: '❌ Ese caballero está vinculado a otra cuenta. Solo su dueño o un oficial puede desvincularlo.', ephemeral: true });
        }

        const removed = unlink(knight);
        await interaction.reply({ content: `✅ **${removed.name}** ya no está vinculado a <@${removed.userId}>.`, ephemeral: true, allowedMentions: { parse: [] } });
    },
};
