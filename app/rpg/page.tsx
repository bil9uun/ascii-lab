import type { Metadata } from 'next'
import Link from 'next/link'
import AsciiRpg from './ascii-rpg'

export const metadata: Metadata = {
  title: 'ASCII ойн RPG',
}

export default function RpgPage() {
  return (
    <main className="relative h-dvh w-full overflow-hidden bg-[#05070d]">
      <AsciiRpg />
      <Link
        href="/"
        className="absolute left-4 top-4 font-mono text-xs text-zinc-500 hover:text-zinc-200"
      >
        ← ascii lab
      </Link>
      <p className="pointer-events-none absolute bottom-4 right-4 font-mono text-xs text-zinc-600">
        WASD — алхах · Mouse1 — довтлох · 1–0 — ур чадвар · Wheel — ойртуулах
      </p>
    </main>
  )
}
