// Run the server tests again through node-postgres, the driver used in production.
process.env.PG_DRIVER = 'pool';
await import('./server.test.mjs');
