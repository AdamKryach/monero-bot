const { Client, GatewayIntentBits, EmbedBuilder } = require('discord.js');
const fetch = require('node-fetch');
const os = require('os');
require('dotenv').config();

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
});

const WALLET = process.env.WALLET_ADDRESS;
const CHANNEL_ID = process.env.CHANNEL_ID;
const VPS_STATUS_CHANNEL = '1316131846773411910';

let trackedWorkers = new Map(); // workerName -> messageId

async function fetchStats() {
  const [minerRes, priceRes] = await Promise.all([
    fetch(`https://supportxmr.com/api/miner/${WALLET}/stats`),
    fetch('https://api.coingecko.com/api/v3/simple/price?ids=monero&vs_currencies=usd')
  ]);

  const minerData = await minerRes.json();
  const priceData = await priceRes.json();

  return {
    paidXMR: (minerData.stats?.paid || 0) / 1e12,
    xmrPriceUSD: priceData.monero?.usd || 0,
    totalHashrate: minerData.stats?.hash || 0,
    workers: minerData.hashes || {}
  };
}

function formatUptime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return `${h}h ${m}m ${s}s`;
}

function getVPSStatsEmbed() {
  const totalMem = os.totalmem() / 1024 / 1024;
  const freeMem = os.freemem() / 1024 / 1024;
  const usedMem = totalMem - freeMem;
  const uptime = formatUptime(os.uptime());

  const cpuLoad = os.loadavg()[0]; // 1-minute load average

  return new EmbedBuilder()
    .setTitle("🖥️ VPS Performance")
    .setColor("Orange")
    .addFields(
      { name: "🧠 CPU Load (1 min avg)", value: `${cpuLoad.toFixed(2)}`, inline: true },
      { name: "💾 Memory Usage", value: `${usedMem.toFixed(0)}MB / ${totalMem.toFixed(0)}MB`, inline: true },
      { name: "⏱️ Uptime", value: uptime, inline: true }
    )
    .setTimestamp();
}

async function updateEmbeds() {
  const miningChannel = await client.channels.fetch(CHANNEL_ID);
  const vpsChannel = await client.channels.fetch(VPS_STATUS_CHANNEL);

  const { paidXMR, xmrPriceUSD, totalHashrate, workers } = await fetchStats();
  const paidUSD = paidXMR * xmrPriceUSD;

  // === SEND MAIN STATS EMBED ===
  const mainEmbed = new EmbedBuilder()
    .setTitle('⛏️ Monero Mining Stats')
    .setColor('#00ffcc')
    .setTimestamp()
    .addFields(
      { name: '💰 Paid Balance', value: `${paidXMR.toFixed(6)} XMR`, inline: true },
      { name: '💵 USD Value', value: `$${paidUSD.toFixed(2)}`, inline: true },
      { name: '⚡ Total Hashrate', value: `${(totalHashrate / 1000).toFixed(2)} KH/s`, inline: true }
    );

  await miningChannel.send({ embeds: [mainEmbed] });

  const currentWorkers = new Set(Object.keys(workers));

  // === HANDLE NEW WORKERS ===
  for (const [name, stats] of Object.entries(workers)) {
    if (!trackedWorkers.has(name)) {
      const embed = new EmbedBuilder()
        .setTitle(`👷 Worker: ${name}`)
        .setColor('#ffaa00')
        .addFields({
          name: '⚡ Hashrate',
          value: `${(stats.hash / 1000).toFixed(2)} KH/s`,
          inline: true,
        })
        .setFooter({ text: 'Status: ACTIVE' })
        .setTimestamp();

      const msg = await miningChannel.send({ embeds: [embed] });
      trackedWorkers.set(name, msg.id);
    }
  }

  // === HANDLE DISCONNECTED WORKERS ===
  for (const [name, msgId] of trackedWorkers.entries()) {
    if (!currentWorkers.has(name)) {
      try {
        const msg = await miningChannel.messages.fetch(msgId);
        await msg.delete();
        console.log(`🗑️ Deleted worker embed: ${name}`);
      } catch (err) {
        console.warn(`❌ Failed to delete embed for worker "${name}"`);
      }
      trackedWorkers.delete(name);
    }
  }

  // === VPS STATS ===
  const vpsEmbed = getVPSStatsEmbed();
  await vpsChannel.send({ embeds: [vpsEmbed] });
}

client.once('ready', () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
  updateEmbeds();
  setInterval(updateEmbeds, 60 * 1000); // every 1 minute
});

client.login(process.env.DISCORD_TOKEN);
