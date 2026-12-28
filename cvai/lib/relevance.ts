export const CV_RELEVANCE_THRESHOLD = 0.8

export function isCVRelevanceAccepted(probability: number | null): boolean {
  return probability !== null && probability >= CV_RELEVANCE_THRESHOLD
}

export function relevanceProbability(response: unknown): number | null {
  if (!response || typeof response !== 'object') return null
  const answers = (response as { answers?: unknown }).answers
  if (!answers || typeof answers !== 'object') return null
  const answer = (answers as Record<string, unknown>).cv_relevant
  if (!answer || typeof answer !== 'object') return null
  const probability = (answer as { noul?: unknown }).noul
  return typeof probability === 'number' && Number.isFinite(probability) &&
    probability >= 0 && probability <= 1
    ? probability
    : null
}

export async function cvRelevanceProbability(message: string): Promise<number | null> {
  const apiKey = process.env.TYPESAFE_API_KEY
  if (!apiKey) throw new Error('TypeSafe Jev is not configured')

  const response = await fetch('https://api.typesafe.ai/v1/systemone', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'jev-latest',
      state: message,
      questions: {
        cv_relevant: {
          type: 'noul',
          instructions: `Is the user's main request about presenting their professional background or seeking a job?
Answer yes for writing, editing, reviewing, tailoring, or summarizing a CV, resume, cover letter, LinkedIn profile, job application, professional summary, work history, skills, achievements, or career experience.
When the user asks to make or write a summary based on "my experience" or "my professional experience", treat it as a professional summary even if they do not explicitly mention a CV or LinkedIn.
Answer no if the request clearly concerns non-professional experience, such as a vacation, restaurant, concert, medical issue, or personal event, or if its main purpose is unrelated to presenting professional experience or seeking a job.
Do not treat an incidental mention of work or careers as sufficient when the requested task itself is unrelated.`
        }
      }
    }),
    signal: AbortSignal.timeout(12_000)
  })
  if (!response.ok) throw new Error(`TypeSafe Jev returned HTTP ${response.status}`)

  const result: unknown = await response.json()
  const probability = relevanceProbability(result)

  if (process.env.NODE_ENV === 'development') {
    console.dir(result, { depth: null })
    console.log('Jev probability:', probability, 'threshold:', CV_RELEVANCE_THRESHOLD)
  }

  return probability
}

export async function isCVRelated(message: string): Promise<boolean> {
  return isCVRelevanceAccepted(await cvRelevanceProbability(message))
}
