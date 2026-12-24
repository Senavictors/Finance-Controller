'use client'

import { useRef, useState } from 'react'
import { FileUp } from 'lucide-react'

import { Button, GlassCard } from '@/components/fc'
import { cn } from '@/lib/utils'

const ACCEPT = '.pdf,.ofx,.csv,application/pdf,text/csv'

/** Escolha do arquivo: botão (iPhone abre o app Arquivos) e, no desktop, arrastar e soltar. */
export function FileStep({ onSelect }: { onSelect: (file: File) => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  return (
    <GlassCard padding="none">
      <div
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          const file = event.dataTransfer.files[0]
          if (file) onSelect(file)
        }}
        className={cn(
          'rounded-fc-lg flex flex-col items-center gap-3 border border-dashed p-6 text-center',
          dragging ? 'border-fc-iris bg-fc-iris-soft' : 'border-fc-rim',
        )}
      >
        <FileUp aria-hidden="true" className="text-fc-iris size-8" />
        <Button size="lg" className="w-full" onClick={() => inputRef.current?.click()}>
          Escolher arquivo
        </Button>
        <p className="fc-text-sub text-fc-text-2">OFX, CSV ou PDF, até 4 MB.</p>
        <p className="fc-text-sub text-fc-text-3">
          Prefira OFX ou CSV. A leitura de PDF é experimental.
        </p>
        <p className="fc-text-sub text-fc-text-3 hidden lg:block">
          Você também pode arrastar o arquivo para cá.
        </p>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          aria-label="Arquivo do extrato ou da fatura"
          tabIndex={-1}
          className="sr-only"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            // Limpa o campo para o mesmo arquivo poder ser escolhido de novo.
            event.currentTarget.value = ''
            if (file) onSelect(file)
          }}
        />
      </div>
    </GlassCard>
  )
}
