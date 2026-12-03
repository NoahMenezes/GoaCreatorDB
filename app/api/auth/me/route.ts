export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { AuthError, getSession } from '@/lib/auth'
import { extractTokenFromRequest } from '@/lib/api-auth'

export async function GET(request: Request) {
  try {
    const token = extractTokenFromRequest(request)
    const sessionData = await getSession(token)
    if (!sessionData) {
      return NextResponse.json({ authenticated: false, user: null, profile: null })
    }

    return NextResponse.json({
      authenticated: true,
      user: sessionData.user,
      profile: sessionData.profile,
      role: sessionData.user.role,
      creator_id: sessionData.creatorId,
      business_id: sessionData.businessId,
    })
  } catch (err) {
    if (err instanceof AuthError && err.status === 403) {
      return NextResponse.json(
        {
          authenticated: false,
          success: false,
          restricted: true,
          error: err.message,
          data: err.details || null,
        },
        { status: 403 }
      )
    }
    return NextResponse.json({ authenticated: false, user: null, profile: null })
  }
}
