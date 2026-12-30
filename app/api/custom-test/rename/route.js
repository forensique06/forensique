import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { renameCustomTest } from '@/lib/dashboard/server.mjs'

export async function POST(request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
  try {
    const db = getSupabaseAdmin()
    const { data: { user }, error } = await db.auth.getUser(token)
    if (error || !user) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
    const body = await request.json().catch(() => null)
    const result = await renameCustomTest(db, user.id, body?.test_id, body?.title)
    if (result.invalid) return NextResponse.json({ error: 'Enter a valid title of 1–120 characters.' }, { status: 400 })
    if (!result.test) return NextResponse.json({ error: 'Custom test not found.' }, { status: 404 })
    return NextResponse.json(result.test)
  } catch (error) {
    console.error('Custom test rename failed', error)
    return NextResponse.json({ error: 'Unable to rename the custom test.' }, { status: 500 })
  }
}
