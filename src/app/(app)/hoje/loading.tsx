import { Skeleton } from '@/components/fc'
import { ScreenHeader } from '@/components/shell'

export default function HojeLoading() {
  return (
    <>
      <ScreenHeader title="Hoje" />
      <div className="flex flex-col gap-6" aria-busy="true">
        <span className="sr-only">Carregando</span>
        <Skeleton className="rounded-fc-lg h-64 w-full" />
        <Skeleton className="rounded-fc-lg h-32 w-full" />
        <Skeleton className="rounded-fc-lg h-44 w-full" />
      </div>
    </>
  )
}
