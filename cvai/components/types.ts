export type User = { name: string, email: string }

export type ChatMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  includeInContext: boolean
  createdAt: string
}

export type Conversation = {
  id: string
  title: string
  updatedAt: string
}

export type FileRecord = {
  id: string
  originalName: string
  kind: 'source' | 'instruction' | 'draft'
  createdAt?: string
  editable: boolean
  original: {
    mode: 'none' | 'preview' | 'download'
    contentType: string | null
    url: string | null
  }
}

export type SettingsState = {
  docsConnected: boolean
  jevConfigured: boolean
}
