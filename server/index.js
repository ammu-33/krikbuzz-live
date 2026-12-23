// Starts the server and bowls a ball every few seconds.
import { createApp } from './app.js';

const env = process.env;
for (const key of ['JWT_SECRET', 'ADMIN_EMAIL', 'ADMIN_PASSWORD']) {
  if (!env[key] || env[key].startsWith('change-me')) {
    console.error(`Set ${key} in your .env file first.`);
    process.exit(1);
  }
}

const app = createApp({
  dbPath: env.DB_PATH || 'krikbuzz.db',
  secret: env.JWT_SECRET,
  adminEmail: env.ADMIN_EMAIL,
  adminPassword: env.ADMIN_PASSWORD,
  llm: env.LLM_API_KEY ? { baseUrl: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, model: env.LLM_MODEL } : null,
});

const port = Number(env.PORT) || 3000;
app.server.listen(port, () => console.log(`Krikbuzz Live on http://localhost:${port}`));
setInterval(() => app.tick('demo'), Number(env.TICK_MS) || 3000);
