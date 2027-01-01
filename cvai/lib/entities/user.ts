import { EntitySchema } from 'typeorm'

export type UserRecord = {
  id: string
  email: string
  displayName: string
}

export const UserEntity = new EntitySchema<UserRecord>({
  name: 'UserRecord',
  tableName: 'users',
  columns: {
    id: { type: 'uuid', primary: true },
    email: { type: 'text' },
    displayName: { name: 'display_name', type: 'text' }
  }
})
