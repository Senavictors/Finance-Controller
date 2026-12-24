import { TabTransition } from '@/components/fc/motion/tab-transition'

export default function Template({ children }: { children: React.ReactNode }) {
  return <TabTransition>{children}</TabTransition>
}
