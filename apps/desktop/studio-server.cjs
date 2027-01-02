const { createServer } = require('node:http');

async function startStudioServer(root, port) {
  const { default: sirv } = await import('sirv');
  const server = createServer(sirv(root, { single: true }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server;
}

module.exports = { startStudioServer };
