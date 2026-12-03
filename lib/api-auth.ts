import { getSession, AuthError, type SanitizedUser } from '@/lib/auth'
import { saveAndClose } from '@/lib/api-helpers'

export interface AuthContext {
  user: SanitizedUser
  role: 'admin' | 'business' | 'creator'
  creatorId?: number
  businessId?: number
}

export function extractTokenFromRequest(reqOrToken?: Request | string): string | undefined {
  if (typeof reqOrToken === 'string') {
    return reqOrToken
  }
  if (reqOrToken instanceof Request) {
    const authHeader = reqOrToken.headers.get('Authorization')
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.substring(7).trim()
    }
    const cookieHeader = reqOrToken.headers.get('Cookie') || reqOrToken.headers.get('cookie')
    if (cookieHeader) {
      const match = cookieHeader.match(/goa_session=([^;]+)/)
      if (match) return match[1]
    }
  }
  return undefined
}

export async function requireAuth(reqOrToken?: Request | string): Promise<AuthContext | Response> {
  try {
    const token = extractTokenFromRequest(reqOrToken)

    const sessionData = await getSession(token)
    if (!sessionData) {
      return new Response(
        JSON.stringify({ success: false, error: 'Authentication required' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      )
    }

    return {
      user: sessionData.user,
      role: sessionData.user.role,
      creatorId: sessionData.creatorId,
      businessId: sessionData.businessId,
    }
  } catch (err) {
    const status = err instanceof AuthError ? err.status : 401
    const message = err instanceof Error ? err.message : 'Authentication required'
    return new Response(
      JSON.stringify({ success: false, error: message }),
      { status, headers: { 'Content-Type': 'application/json' } }
    )
  }
}

export async function requireAdmin(reqOrToken?: Request | string): Promise<AuthContext | Response> {
  const auth = await requireAuth(reqOrToken)
  if (auth instanceof Response) return auth
  if (auth.role !== 'admin') {
    return new Response(
      JSON.stringify({ success: false, error: 'Forbidden: Admin access required' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    )
  }
  return auth
}

export { saveAndClose }
