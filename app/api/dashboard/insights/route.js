import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { getDashboardInsights } from '@/lib/dashboard/server.mjs'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
export async function GET(request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
  try {
    const db = getSupabaseAdmin()
    const { data: { user }, error } = await db.auth.getUser(token)
    if (error || !user) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
    const result = await getDashboardInsights(db, user.id, new URL(request.url).searchParams.get('overview') === '1')
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Dashboard insights failed', error)
    return NextResponse.json({ error: 'Unable to load performance details.' }, { status: 500 })
  }
}
