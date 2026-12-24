import { Skeleton } from '@/components/fc'

export default function InboxLoading() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 pt-16" aria-busy="true">
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  )
}
