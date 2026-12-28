import assert from 'node:assert/strict'
import test from 'node:test'
import { safeOriginalName, storedFilePath } from '../lib/files'

test('normalizes uploaded filenames without preserving path components or control characters', () => {
  assert.equal(safeOriginalName('../../resume.md'), 'resume.md')
  assert.equal(safeOriginalName('C:\\private\\resume.docx'), 'resume.docx')
  assert.equal(safeOriginalName('resume\n.md'), 'resume.md')
  assert.equal(safeOriginalName(''), 'uploaded-file')
})

test('stored paths stay inside the app data directory', () => {
  assert.throws(() => storedFilePath('../../.env.local'), /path is invalid/)
  assert.match(storedFilePath('user/file.md'), /data[/\\]user[/\\]file\.md$/)
})
