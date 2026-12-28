import { recurrenceInsightRoutes } from '@/server/modules/recurring/http/insight-route'
import { getRecurrenceInsightDeps } from '@/server/modules/recurring/infra/insight-deps'

export const GET = recurrenceInsightRoutes(getRecurrenceInsightDeps).insights
