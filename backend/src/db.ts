import { Pool } from 'pg'
import { getPoolConfig } from './db-config.js'

// One shared pool per process. Connections are opened only when queried.
export const pool = new Pool(getPoolConfig(process.env))
pool.on('error', () => {
  console.error('Unexpected error on an idle PostgreSQL connection')
})

export async function checkDatabase(): Promise<void> {
  await pool.query('SELECT 1')
}

let closing: Promise<void> | undefined
export function closeDatabase(): Promise<void> {
  return closing ??= pool.end()
}
