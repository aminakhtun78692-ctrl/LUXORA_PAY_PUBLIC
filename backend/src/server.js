import { createApp } from './app.js';
import { config } from './config.js';
import { initDatabase } from './db.js';

initDatabase();
const app = createApp();

app.listen(config.port, '0.0.0.0', () => {
  console.log(`LUXORA PAY backend listening on http://0.0.0.0:${config.port}`);
  console.log(`Environment: ${config.nodeEnv} | Sandbox: ${config.sandboxMode} | OTP: DISABLED`);
});
