import { Skeleton } from '@/components/fc'
import { ScreenHeader } from '@/components/shell'

export default function CartoesLoading() {
  return (
    <>
      <ScreenHeader title="Cartões" />
      <div aria-busy="true" aria-label="Carregando cartões" className="flex flex-col gap-6">
        <Skeleton className="h-16 w-48" />
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    </>
  )
}
