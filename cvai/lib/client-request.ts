export async function fetchForUser(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init)
  } catch (error) {
    if (init?.signal?.aborted) throw error
    console.error('Network request failed')
    throw new Error('Could not connect. Check your internet connection and try again.')
  }
}

export async function readJsonForUser(response: Response, signal?: AbortSignal | null): Promise<unknown> {
  try {
    return await response.json()
  } catch (error) {
    if (signal?.aborted) throw error
    console.error('Response could not be read')
    return null
  }
}
