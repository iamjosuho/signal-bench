// Read-only checks. Usage: node scripts/threads-check.mjs connection|expiry
import fs from 'node:fs/promises';
import path from 'node:path';
import { checkConnection, checkTokenExpiry, redactToken } from './threads-api.mjs';

const accessToken = process.env.THREADS_ACCESS_TOKEN || '';
const ROTATE = 'Generate a new long-lived token and run `gh secret set THREADS_ACCESS_TOKEN`. Steps: AGENT_PLAYBOOK.md, "Threads token".';

async function main() {
  const mode = process.argv[2];
  if (mode === 'connection') {
    const { username, quota } = await checkConnection({ userId: process.env.THREADS_USER_ID || '', accessToken });
    console.log(`username: ${username}\nquota used in 24h: ${quota}`);
    return;
  }
  if (mode === 'expiry') {
    const configPath = path.resolve(import.meta.dirname, '..', 'config', 'threads.json');
    const { tokenWarningDays } = JSON.parse(await fs.readFile(configPath, 'utf8'));
    const result = await checkTokenExpiry({ accessToken, warningDays: tokenWarningDays });
    console.log(
      `token expires: ${result.tokenExpires}\npermission expires: ${result.permissionExpires}\ndays left: ${result.daysLeft}`
    );
    if (!result.ok) {
      throw new Error(`Threads access ends in ${result.daysLeft} days. ${ROTATE}`);
    }
    return;
  }
  throw new Error('usage: threads-check.mjs connection|expiry');
}

main().catch((error) => {
  const prefix = process.env.GITHUB_ACTIONS ? '::error::' : '';
  console.error(`${prefix}${redactToken(error.message, accessToken)}`);
  process.exitCode = 1;
});
