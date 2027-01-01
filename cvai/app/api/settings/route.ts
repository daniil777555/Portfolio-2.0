import { NextRequest, NextResponse } from 'next/server'
import { apiError, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { GoogleDocsConnectionEntity } from '@/lib/entities/google-docs-connection'
import { getOrmDataSource } from '@/lib/orm'

export async function GET(request: NextRequest) {
  try {
    const userId = await userIdFromRequest(request)
    if (!userId) return unauthorized()
    const dataSource = await getOrmDataSource()
    const docsConnected = await dataSource
      .getRepository(GoogleDocsConnectionEntity)
      .existsBy({ userId })
    return NextResponse.json({ docsConnected })
  } catch (error) {
    return apiError(error, 'Settings lookup')
  }
}
