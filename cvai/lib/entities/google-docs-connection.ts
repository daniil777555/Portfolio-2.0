import { EntitySchema } from 'typeorm'

export type GoogleDocsConnectionRecord = {
  userId: string
  tokensEncrypted: string
}

export const GoogleDocsConnectionEntity = new EntitySchema<GoogleDocsConnectionRecord>({
  name: 'GoogleDocsConnectionRecord',
  tableName: 'google_docs_connections',
  columns: {
    userId: { name: 'user_id', type: 'uuid', primary: true },
    tokensEncrypted: { name: 'tokens_encrypted', type: 'text' }
  }
})
