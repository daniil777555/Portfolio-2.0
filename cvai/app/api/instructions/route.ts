import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError, HttpError, unauthorized } from '@/lib/api'
import { userIdFromRequest } from '@/lib/auth'
import { inTransaction, lockUser } from '@/lib/db'
import { storeMarkdown } from '@/lib/files'

const instructionSchema = z.object({
  content: z.string().trim().min(1).max(10_000)
})

export async function POST(request: NextRequest) {
  let markdownPath: string | null = null
  try {
    const userId = await userIdFromRequest(request)
    if (!userId) return unauthorized()
    const parsed = instructionSchema.safeParse(await request.json())
    if (!parsed.success) throw new HttpError('Instructions must contain 1–10,000 characters.', 400)
    const id = randomUUID()
    const markdown = `# Writing instructions\n\n${parsed.data.content}\n`
    await inTransaction(async (client) => {
      if (!await lockUser(client, userId)) throw new HttpError('Sign in to continue.', 401)
      const stored = await storeMarkdown(userId, id, markdown)
      markdownPath = stored.markdownPath
      await client.query(
        `INSERT INTO user_files (id, user_id, original_name, kind, markdown_path)
         VALUES ($1, $2, $3, 'instruction', $4)`,
        [id, userId, 'Writing instructions.md', markdownPath]
      )
    })
    return NextResponse.json({ id, originalName: 'Writing instructions.md' }, { status: 201 })
  } catch (error) {
    if (markdownPath) {
      const { unlink } = await import('node:fs/promises')
      const { storedFilePath } = await import('@/lib/files')
      await unlink(storedFilePath(markdownPath)).catch((cleanupError: NodeJS.ErrnoException) => {
        if (cleanupError.code !== 'ENOENT') console.error('Instruction cleanup failed')
      })
    }
    return apiError(error, 'Instruction save')
  }
}
