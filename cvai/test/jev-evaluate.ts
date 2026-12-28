import { CV_RELEVANCE_THRESHOLD, cvRelevanceProbability, isCVRelevanceAccepted } from '../lib/relevance'
import { jevCases } from './jev-cases'

async function main() {
  let falseAccepts = 0
  let falseRejects = 0
  for (const [index, testCase] of jevCases.entries()) {
    const probability = await cvRelevanceProbability(testCase.message)
    if (probability === null) throw new Error(`Jev returned an invalid probability for case ${index + 1}`)

    const actual = isCVRelevanceAccepted(probability)
    const passed = actual === testCase.expected
    if (!passed) {
      if (actual) falseAccepts++
      else falseRejects++
    }
    console.log(
      `${passed ? 'PASS' : 'FAIL'} ${index + 1}/${jevCases.length} ` +
      `score=${probability.toFixed(3)} expected=${testCase.expected ? 'accept' : 'reject'} ` +
      `actual=${actual ? 'accept' : 'reject'}: ${testCase.message}`
    )
  }

  const failures = falseAccepts + falseRejects
  console.log(
    `\n${jevCases.length - failures}/${jevCases.length} passed (threshold: ${CV_RELEVANCE_THRESHOLD}, ` +
    `false accepts: ${falseAccepts}, false rejects: ${falseRejects})`
  )
  if (failures) process.exitCode = 1
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Jev evaluation failed')
  process.exitCode = 1
})
