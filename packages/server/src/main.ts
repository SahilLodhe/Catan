import { loadConfig } from './config';
import { createGameServer } from './server';

const config = loadConfig();
const server = createGameServer(config);

server.listen().then((port) => {
  console.log(
    `game server listening on :${port} (bot delay ${config.botDelayMs}ms, bot-fill ${config.botFillOnDisconnect ? `on, ${config.disconnectGraceMs}ms grace` : 'off'})`,
  );
});

const shutdown = (): void => {
  void server.close().then(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
