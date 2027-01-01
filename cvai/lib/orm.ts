import { DataSource } from 'typeorm'
import { ConversationEntity } from '@/lib/entities/conversation'
import { GoogleDocsConnectionEntity } from '@/lib/entities/google-docs-connection'
import { UserFileEntity } from '@/lib/entities/user-file'
import { UserEntity } from '@/lib/entities/user'

const dataSourceKey = Symbol.for('cvai.typeorm.dataSource')
const entities = [ConversationEntity, UserEntity, UserFileEntity, GoogleDocsConnectionEntity]

type DataSourceGlobal = typeof globalThis & {
  [dataSourceKey]?: Promise<DataSource>
}

export function getOrmDataSource(): Promise<DataSource> {
  const sharedGlobal = globalThis as DataSourceGlobal
  const cached = sharedGlobal[dataSourceKey]

  if (cached) {
    if (process.env.NODE_ENV !== 'development') return cached

    return cached.then((dataSource) => {
      if (sharedGlobal[dataSourceKey] !== cached) return getOrmDataSource()
      if (dataSource.isInitialized && entities.every((entity) => dataSource.hasMetadata(entity))) return dataSource

      return initializeDataSource(sharedGlobal, dataSource)
    })
  }

  return initializeDataSource(sharedGlobal)
}

function initializeDataSource(sharedGlobal: DataSourceGlobal, previous?: DataSource): Promise<DataSource> {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL is not configured')

  const dataSource = new DataSource({
    type: 'postgres',
    url: connectionString,
    entities,
    migrations: [],
    synchronize: false,
    migrationsRun: false,
    installExtensions: false,
    logging: false,
    // Per-process total is capped at 15: the legacy pg pool allows 10 and this pool 5.
    extra: { max: 5 }
  })

  const initialization = (async () => {
    if (previous?.isInitialized) await previous.destroy()

    return dataSource.initialize()
  })().catch((error: unknown) => {
    if (sharedGlobal[dataSourceKey] === initialization) {
      if (previous?.isInitialized) sharedGlobal[dataSourceKey] = Promise.resolve(previous)
      else delete sharedGlobal[dataSourceKey]
    }

    throw error
  })
  sharedGlobal[dataSourceKey] = initialization

  return initialization
}
