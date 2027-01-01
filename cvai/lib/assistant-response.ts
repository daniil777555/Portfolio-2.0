import { z } from 'zod'

const markdownSchema = z.string().refine((content) => content.trim().length > 0, 'Markdown content must not be blank.')

export const cvBlockSchema = z.strictObject({
  type: z.enum(['header', 'summary', 'skills', 'experience', 'other']),
  content: markdownSchema
})

export const assistantDocumentSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('CV'), content: z.array(cvBlockSchema).min(1) }),
  z.strictObject({ type: z.literal('CoverLetter'), content: markdownSchema }),
  z.strictObject({ type: z.literal('Other'), content: markdownSchema })
])

export const assistantResponseSchema = z.array(assistantDocumentSchema).min(1)
export type CvBlock = z.infer<typeof cvBlockSchema>
export type AssistantDocument = z.infer<typeof assistantDocumentSchema>
export type AssistantResponse = z.infer<typeof assistantResponseSchema>
export type ExportOption = { index: number, type: AssistantDocument['type'] }

// Gemini's JSON Schema subset uses enum and anyOf rather than const and oneOf.
function geminiJsonSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(geminiJsonSchema)
  if (!value || typeof value !== 'object') return value
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === '$schema') continue
    if (key === 'const') result.enum = [item]
    else if (key === 'oneOf') result.anyOf = geminiJsonSchema(item)
    else result[key] = geminiJsonSchema(item)
  }
  return result
}

export const assistantResponseJsonSchema = geminiJsonSchema(z.toJSONSchema(assistantResponseSchema)) as Record<string, unknown>

const envelopePrefix = 'cvai-assistant-response:v1\n'
const envelopeSchema = z.strictObject({
  version: z.literal(1),
  documents: assistantResponseSchema
})

// Keep the parsing or validation failure as the cause without exposing model text.
export class AssistantResponseError extends Error {
  constructor(message: string, cause: unknown) {
    super(message, { cause })
    this.name = 'AssistantResponseError'
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new AssistantResponseError('Invalid assistant response JSON.', error)
  }
}

export function parseAssistantResponse(text: string): AssistantResponse {
  const parsed = assistantResponseSchema.safeParse(parseJson(text))
  if (!parsed.success) throw new AssistantResponseError('Invalid assistant response structure.', parsed.error)
  return parsed.data
}

export function serializeAssistantResponse(documents: AssistantResponse): string {
  return envelopePrefix + JSON.stringify(envelopeSchema.parse({ version: 1, documents }))
}

// Null means legacy plaintext; a recognized but damaged envelope is an error.
export function extractAssistantResponse(content: string): AssistantResponse | null {
  if (!content.startsWith(envelopePrefix)) return null
  const parsed = envelopeSchema.safeParse(parseJson(content.slice(envelopePrefix.length)))
  if (!parsed.success) throw new AssistantResponseError('Invalid stored assistant response structure.', parsed.error)
  return parsed.data.documents
}

export function flattenAssistantDocuments(documents: AssistantResponse): string {
  return documents.map((document) => document.type === 'CV'
    ? document.content.map((block) => block.content).join('\n\n')
    : document.content).join('\n\n')
}

export function flattenStoredAssistantContent(content: string): string {
  const documents = extractAssistantResponse(content)
  return documents === null ? content : flattenAssistantDocuments(documents)
}

export function assistantExportOptions(documents: AssistantResponse): ExportOption[] {
  return documents.map((document, index) => ({ index, type: document.type }))
}
