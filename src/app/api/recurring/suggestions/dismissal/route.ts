import { recurrenceInsightRoutes } from '@/server/modules/recurring/http/insight-route'
import { getRecurrenceInsightDeps } from '@/server/modules/recurring/infra/insight-deps'

const routes = recurrenceInsightRoutes(getRecurrenceInsightDeps)

export const POST = routes.dismiss
export const DELETE = routes.undoDismiss
