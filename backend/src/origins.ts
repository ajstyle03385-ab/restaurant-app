export function allowedOrigins(env: NodeJS.ProcessEnv): string[] {
  const configured = env.FRONTEND_ORIGIN ?? 'http://127.0.0.1:5173'
  const origins = [configured]
  if (env.NODE_ENV !== 'production' && env.HOST === '127.0.0.1') {
    const url = new URL(configured)
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
      url.hostname = url.hostname === 'localhost' ? '127.0.0.1' : 'localhost'
      origins.push(url.origin)
    }
  }
  return origins
}
export const frontendOrigins = allowedOrigins(process.env)
