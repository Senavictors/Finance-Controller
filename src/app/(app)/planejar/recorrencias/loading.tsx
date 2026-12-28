import { Skeleton } from '@/components/fc'
import { ScreenHeader } from '@/components/shell'

export default function RecorrenciasLoading() {
  return (
    <>
      <ScreenHeader title="Recorrências" />
      <div aria-busy="true" aria-label="Carregando as recorrências" className="flex flex-col gap-4">
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    </>
  )
}
