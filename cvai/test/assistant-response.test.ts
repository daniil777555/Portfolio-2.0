import assert from 'node:assert/strict'
import test from 'node:test'
import Ajv from 'ajv'
import {
  AssistantResponseError,
  assistantExportOptions,
  assistantResponseJsonSchema,
  extractAssistantResponse,
  flattenAssistantDocuments,
  flattenStoredAssistantContent,
  parseAssistantResponse,
  serializeAssistantResponse,
  type AssistantResponse
} from '../lib/assistant-response'

const documents: AssistantResponse = [
  { type: 'Other', content: 'Here is your CV:' },
  { type: 'CV', content: [
    { type: 'header', content: '# Jane' },
    { type: 'skills', content: '## Compétences\n- TypeScript' },
    { type: 'other', content: '## Projets\nDetails' }
  ] },
  { type: 'CoverLetter', content: 'Dear team,' },
  { type: 'Other', content: 'Any questions?' }
]

test('structured documents round-trip, flatten in order, and retain export indices', () => {
  const parsed = parseAssistantResponse(JSON.stringify(documents))
  const stored = serializeAssistantResponse(parsed)
  assert.deepEqual(extractAssistantResponse(stored), documents)
  assert.equal(flattenAssistantDocuments(parsed), 'Here is your CV:\n\n# Jane\n\n## Compétences\n- TypeScript\n\n## Projets\nDetails\n\nDear team,\n\nAny questions?')
  assert.equal(flattenStoredAssistantContent(stored), flattenAssistantDocuments(parsed))
  assert.deepEqual(assistantExportOptions(parsed), [
    { index: 0, type: 'Other' },
    { index: 1, type: 'CV' },
    { index: 2, type: 'CoverLetter' },
    { index: 3, type: 'Other' }
  ])
})

test('provider schema is serializable, valid, and uses anyOf with disjoint type enums', () => {
  const json = JSON.stringify(assistantResponseJsonSchema)
  assert.doesNotMatch(json, /"\$schema"|"const"|"oneOf"/)
  for (const type of ['CV', 'CoverLetter', 'Other']) assert.ok(json.includes(`"enum":["${type}"]`))
  const schema = JSON.parse(json)
  assert.equal(schema.type, 'array')
  assert.equal(schema.minItems, 1)
  assert.equal(schema.items.anyOf.length, 3)
  const ajv = new Ajv()
  assert.equal(ajv.validateSchema(schema), true, ajv.errorsText())
  const validate = ajv.compile(schema)
  assert.equal(validate(documents), true, ajv.errorsText(validate.errors))
  for (const invalid of [
    [],
    [{ type: 'CV', content: [] }],
    [{ type: 'CV', content: 'text' }],
    [{ type: 'Other', content: [] }],
    [{ type: 'other', content: 'text' }],
    [{ type: 'Other', content: 'text', extra: true }]
  ]) assert.equal(validate(invalid), false)
})

test('rejects empty documents and whitespace-only Markdown while preserving valid whitespace', () => {
  const invalid = [
    [],
    [{ type: 'CV', content: [] }],
    [{ type: 'CV', content: [{ type: 'header', content: '\n \t\u00a0' }] }],
    [{ type: 'CV', content: [{ type: 'header', content: '# Name' }, { type: 'other', content: '' }] }],
    [{ type: 'Other', content: '  \n' }],
    [{ type: 'CoverLetter', content: '\t' }],
    [{ type: 'Other', content: 'visible' }, { type: 'CoverLetter', content: '' }]
  ]
  for (const value of invalid) {
    assert.throws(() => parseAssistantResponse(JSON.stringify(value)), AssistantResponseError)
  }
  const spaced = [
    { type: 'CV' as const, content: [{ type: 'header' as const, content: '  # Name\n\n' }] },
    { type: 'Other' as const, content: '\n  Text  \n' }
  ]
  const parsed = parseAssistantResponse(JSON.stringify(spaced))
  assert.deepEqual(parsed, spaced)
  assert.equal(flattenAssistantDocuments(parsed), '  # Name\n\n\n\n\n  Text  \n')
  assert.deepEqual(extractAssistantResponse(serializeAssistantResponse(parsed)), spaced)
})

test('legacy text and unmarked JSON remain unchanged; damaged envelopes fail explicitly', () => {
  for (const text of ['plain Markdown', JSON.stringify(documents), '{"version":1}']) {
    assert.equal(extractAssistantResponse(text), null)
    assert.equal(flattenStoredAssistantContent(text), text)
  }
  for (const text of ['cvai-assistant-response:v1\n{', 'cvai-assistant-response:v1\n{"version":1,"documents":"bad"}']) {
    assert.throws(() => extractAssistantResponse(text), AssistantResponseError)
  }
})

test('rejects invalid JSON and every malformed structure without discarding causes', () => {
  const invalid = [
    '```json\n[]\n```',
    '{}',
    '[{"type":"cv","content":[]}]',
    '[{"type":"CV","content":"wrong"}]',
    '[{"type":"CV","content":[{"type":"education","content":"x"}]}]',
    '[{"type":"CV","content":[{"type":"header","content":"x","extra":true}]}]',
    '[{"type":"CoverLetter","content":[]}]',
    '[{"type":"Other","content":"x","extra":true}]',
    '[{"type":"Other"}]'
  ]
  for (const text of invalid) {
    assert.throws(() => parseAssistantResponse(text), (error) =>
      error instanceof AssistantResponseError && error.cause instanceof Error)
  }
})
