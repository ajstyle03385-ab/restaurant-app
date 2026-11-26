import type { PoolConfig } from 'pg'
import { z } from 'zod'

const schema = z.object({
  DATABASE_URL: z.string().url().refine(value => /^postgres(ql)?:/.test(value)),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DB_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1).default(30000),
  DB_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(1).default(5000),
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(1).default(15000),
})

export function getPoolConfig(environment: NodeJS.ProcessEnv): PoolConfig {
  const parsed = schema.safeParse(environment)
  if (!parsed.success) {
    // Report field names only; never print the connection string or credentials.
    throw new Error('Invalid database configuration: ' + parsed.error.issues.map(issue => issue.path.join('.')).join(', '))
  }
  const env = parsed.data
  return {
    connectionString: env.DATABASE_URL,
    max: env.DB_POOL_MAX,
    idleTimeoutMillis: env.DB_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: env.DB_CONNECTION_TIMEOUT_MS,
    statement_timeout: env.DB_STATEMENT_TIMEOUT_MS,
    application_name: 'restaurant-api',
  }
}
