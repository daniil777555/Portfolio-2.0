import { EntitySchema } from 'typeorm'

export type ConversationRecord = {
  id: string
  title: string
  userId: string
  updatedAt: Date
}

export const ConversationEntity = new EntitySchema<ConversationRecord>({
  name: 'ConversationRecord',
  tableName: 'conversations',
  columns: {
    id: { type: 'uuid', primary: true },
    title: { type: 'text' },
    userId: { name: 'user_id', type: 'uuid' },
    updatedAt: { name: 'updated_at', type: 'timestamptz' }
  }
})
