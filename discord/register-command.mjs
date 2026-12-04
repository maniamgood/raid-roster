// Default is a preview. --apply registers only /raid, preserving other commands.
export const command = {
  name: 'raid', description: '查看指定日期的出團與報名按鈕', type: 1,
  options: [{ name: 'date', description: '出團日期，例如 2026-12-05', type: 3, required: true, min_length: 10, max_length: 10 }]
};
if (!process.argv.includes('--apply')) {
  console.log(JSON.stringify(command, null, 2));
  console.log('僅預覽，尚未註冊。設定環境變數後加 --apply 才會註冊。');
} else {
  const { DISCORD_APPLICATION_ID: app, DISCORD_SERVER_ID: server, DISCORD_BOT_TOKEN: token } = process.env;
  if (!/^\d{17,20}$/.test(app || '') || !/^\d{17,20}$/.test(server || '') || !token) throw new Error('請設定 DISCORD_APPLICATION_ID、DISCORD_SERVER_ID 與 DISCORD_BOT_TOKEN');
  const response = await fetch(`https://discord.com/api/v10/applications/${app}/guilds/${server}/commands`, {
    method: 'POST', headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(command), signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`指令註冊失敗（HTTP ${response.status}），請檢查 App 與伺服器設定`);
  console.log('/raid 已註冊到指定伺服器。');
}
