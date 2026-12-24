import { Skeleton } from '@/components/fc'
import { ScreenHeader } from '@/components/shell'

export default function PlanejarLoading() {
  return (
    <>
      <ScreenHeader title="Planejar" />
      <div
        aria-busy="true"
        aria-label="Carregando o planejamento"
        className="grid grid-cols-1 gap-4 lg:grid-cols-2"
      >
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    </>
  )
}
