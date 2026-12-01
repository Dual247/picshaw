export type BuyerQuestionCitation = { url: string; title: string | null }

export type BuyerQuestionEvidence = {
  source: 'dataforseo-chatgpt-scraper'
  domain: string
  question: string
  platform: 'chat_gpt'
  locationCode: 2840
  languageCode: 'en'
  model: string | null
  observedAt: string | null
  retrievedAt: string
  providerTaskId: string
  actualCostUsd: number
  answerText: string
  citations: BuyerQuestionCitation[]
  brands: string[]
  cited: boolean
  limitations: string[]
}

export type BuyerQuestionJob = {
  jobId: string
  domain: string
  question: string
  state: 'queued' | 'running' | 'completed' | 'failed' | 'uncertain'
  createdAt: string
  updatedAt?: string
  result?: BuyerQuestionEvidence | null
}

export type PublicBuyerQuestionEvidence = Omit<BuyerQuestionEvidence, 'source' | 'providerTaskId' | 'actualCostUsd'>
export type PublicBuyerQuestionJob = Omit<BuyerQuestionJob, 'result'> & { result?: PublicBuyerQuestionEvidence | null }
