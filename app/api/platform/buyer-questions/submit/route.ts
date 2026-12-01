import { NextRequest } from 'next/server'
import { handleBuyerQuestion } from '@/lib/platform/buyer-question-handlers'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 180
export async function POST(request: NextRequest) { return handleBuyerQuestion(request, 'submit') }
