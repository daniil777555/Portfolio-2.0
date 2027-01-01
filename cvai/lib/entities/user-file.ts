import { EntitySchema } from 'typeorm'

export type UserFileRecord = {
  id: string
  userId: string
  originalName: string
  kind: string
  markdownPath: string
  sourcePath: string | null
}

export const UserFileEntity = new EntitySchema<UserFileRecord>({
  name: 'UserFileRecord',
  tableName: 'user_files',
  columns: {
    id: { type: 'uuid', primary: true },
    userId: { name: 'user_id', type: 'uuid' },
    originalName: { name: 'original_name', type: 'text' },
    kind: { type: 'text' },
    markdownPath: { name: 'markdown_path', type: 'text' },
    sourcePath: { name: 'source_path', type: 'text', nullable: true }
  }
})
