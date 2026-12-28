// Runs the LSCS Core sync now. Add "-- --confirm" to accept a large change.
import { loadConfig } from '../config.ts';
import { connect } from '../db/client.ts';
import { syncCore } from './core.ts';

const config = loadConfig();
if (!config.CORE_API_URL) throw new Error('Set CORE_API_URL first.');
const { db, pool } = connect(config.DATABASE_URL);
try {
  await syncCore(db, config, { confirmed: process.argv.includes('--confirm') });
  console.log('People are up to date with LSCS Core.');
} finally {
  await pool.end();
}
