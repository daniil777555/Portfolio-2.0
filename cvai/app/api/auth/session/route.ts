import { NextRequest, NextResponse } from 'next/server'
import { userIdFromRequest } from '@/lib/auth'
import { apiError } from '@/lib/api'
import { UserEntity } from '@/lib/entities/user'
import { getOrmDataSource } from '@/lib/orm'

export async function GET(request: NextRequest) {
  try {
    const userId = await userIdFromRequest(request)
    if (!userId) return NextResponse.json({ user: null })
    const dataSource = await getOrmDataSource()
    const user = await dataSource
      .getRepository(UserEntity)
      .findOne({
        select: { email: true, displayName: true },
        where: { id: userId }
      })
    if (!user) return NextResponse.json({ user: null })
    return NextResponse.json({ user: { email: user.email, name: user.displayName } })
  } catch (error) {
    return apiError(error, 'Session lookup')
  }
}
